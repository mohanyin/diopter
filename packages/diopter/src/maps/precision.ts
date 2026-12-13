/**
 * 8-bit displacement precision (DEC-K, 02-core §4.4). Ported from the precision exploration's V1 scheme
 * (`explorations/precision/src/maps.ts`; findings in `.context/explorations/precision/REPORT.md`).
 *
 * feDisplacementMap samples nearest-neighbour at a whole device-pixel offset (decode.ts). A single 8-bit map
 * moves in steps of 2·peak·DPR/255 device px; above ~0.8 px the lens stair-steps.
 *
 * Every map carries its value in alpha, the one channel no browser colour-manages (FACT-14), so the coarse
 * displacement takes two passes (rasterize.ts): x, then y, composing to C(j) = j + (u + ox(m), oy(j) + u) with
 * m = j + (u, oy(j)) and u the neutral axis's offset (decode.ts `neutralOffset`).
 *
 * The fine pass fixes the rest exactly. It reads the coarse output at j = i + k (k whole device px), so the
 * composed sample is C(i + k). For each output pixel the solver picks k so that this equals the ideal nearest
 * pixel t(i) = i + round(D(i)), from a palette of shifts: the fine map's alpha is the index of k in the
 * candidate list, and a feComponentTransfer looks up k's mid-bucket bytes (`finePalette`). The fine map is only
 * valid for the exact coarse maps (bytes and scale) it was solved against, and only for one rule.
 *
 * Search order (early exit): candidates are visited by increasing |k|², ties in raster order (dy, then dx), and
 * the first exact hit wins. That visits k = 0, the whole |k|∞ = 1 ring, the whole |k|∞ = 2 ring, then grows as
 * a disc (ring 3's corners come after (±4, 0)). V1's brute force minimised error² · 1000 + |k|² over the window
 * in raster order with a strict `<`, i.e. "exact first, then smallest |k|², then first in raster order". Our
 * order reproduces that tie-break exactly, so the early exit picks the same k as brute force for every exact
 * pixel. Pixels with no exact hit fall back to the whole list with V1's cost, which also picks the same k.
 * A byte indexes at most 256 shifts: for K = 9 the list stops at |k|² ≤ 81 (253 shifts, the window's corners
 * dropped); for K ≤ 7 it is the whole window.
 */
import type { Bitmap, Channel, Lut } from '../internal';
import type { Quality } from '../types';
import { applyRule, decodeByte, encodeByte, neutralOffset, type Rule, ruleCentre } from './decode';
import { clampTable, displacementTable, fieldRow, makeGrid } from './rasterize';

/** Largest step (device px) a single plain map may have (DEC-K). */
export const TWO_PASS_THRESHOLD_PX = 0.8;

/** Size of one 8-bit step in device px for a map with this peak (CSS px): 2·peak·DPR/255. */
export function stepPx(peakPx: number, dpr: number): number {
  return (2 * peakPx * dpr) / 255;
}

/** Two passes when the largest step exceeds 0.8 device px, unless quality is 'low'. */
export function needsTwoPass(peaks: readonly number[], dpr: number, quality: Quality): boolean {
  if (quality === 'low') return false;
  let peak = 0;
  for (const p of peaks) peak = Math.max(peak, Math.abs(p));
  return stepPx(peak, dpr) > TWO_PASS_THRESHOLD_PX;
}

/** Search radius K, device px: 5, or 9 for trunc(d + ½) (K = 5 reached only 85.5% at DPR 1, 5× there). */
export function searchRadius(rule: Rule): number {
  return rule === 'trunchalf' ? 9 : 5;
}

/** The fine pass's `scale` (CSS px): just wide enough to hold every k ∈ [−K, K] mid-bucket, plus 0.6 px. */
export function fineScale(rule: Rule, dpr: number, reach: number = searchRadius(rule)): number {
  return Math.fround((2 * (Math.abs(ruleCentre(rule, -reach)) + 0.6)) / dpr);
}

/** Entries a palette (one byte of index) can hold. */
const PALETTE_SIZE = 256;

/**
 * The fine shifts in search order: [−K, K]² sorted by |k|², then dy, then dx (V1's tie-break), cut after the
 * last whole |k|² shell that fits in a byte. Index i of this list is palette entry i.
 */
export function fineShifts(K: number): { dx: Int8Array; dy: Int8Array } {
  const list: [number, number][] = [];
  for (let dy = -K; dy <= K; dy++) for (let dx = -K; dx <= K; dx++) list.push([dx, dy]);
  list.sort((a, b) => a[0] * a[0] + a[1] * a[1] - (b[0] * b[0] + b[1] * b[1]) || a[1] - b[1] || a[0] - b[0]);
  let n = Math.min(list.length, PALETTE_SIZE);
  const norm = (k: number) => list[k]![0] ** 2 + list[k]![1] ** 2;
  if (n < list.length) while (norm(n - 1) === norm(n)) n--;
  return {
    dx: Int8Array.from(list.slice(0, n), (k) => k[0]),
    dy: Int8Array.from(list.slice(0, n), (k) => k[1]),
  };
}

export interface FinePalette {
  /** The fine pass's `scale`, CSS px. */
  scale: number;
  /** Map byte for x and y per palette index (256 entries; unused ones hold k = 0). */
  x: Uint8Array;
  y: Uint8Array;
}

/** The palette the fine map's alpha indexes: each shift's mid-bucket bytes, checked to decode back to it. */
export function finePalette(rule: Rule, dpr: number, reach: number = searchRadius(rule)): FinePalette {
  const scale = fineScale(rule, dpr, reach);
  const code = (k: number): number => {
    const v = encodeByte(ruleCentre(rule, k) / dpr, scale);
    if (applyRule(rule, decodeByte(v, scale) * dpr) !== k)
      throw new Error(`fine code for k=${k} does not decode`);
    return v;
  };
  const { dx, dy } = fineShifts(reach);
  const x = new Uint8Array(PALETTE_SIZE).fill(code(0));
  const y = new Uint8Array(PALETTE_SIZE).fill(code(0));
  for (let i = 0; i < dx.length; i++) {
    x[i] = code(dx[i]!);
    y[i] = code(dy[i]!);
  }
  return { scale, x, y };
}

export interface FineSolverInput {
  lut: Lut;
  channel: Channel;
  heightMm: number;
  dpr: number;
  /** CSS px per mm (96/25.4). */
  pxPerMm: number;
  /** This channel's coarse maps, byte-identical to the ones in the filter (rasterize.ts `CoarseMaps`). */
  coarseX: Bitmap;
  coarseY: Bitmap;
  /** Rows the x map extends beyond the y map on each side (`CoarseMaps.marginPx`). */
  marginPx: number;
  /** The coarse passes' `scale` attribute, CSS px: `rasterizeCoarse(…).scale[channel]`. */
  coarseScale: number;
  rule: Rule;
  /** Search radius K, device px. Default `searchRadius(rule)`. */
  reach?: number;
}

export interface FineSolveStats {
  pixels: number;
  /** Pixels whose composed sample lands exactly on round(D). */
  exact: number;
  /** Pixels whose centre is inside the disc, and how many of those are exact. */
  discPixels: number;
  exactInDisc: number;
  /** Largest composed-sample error (device px) among pixels that missed; 0 when all are exact. */
  worstErrorPx: number;
  /** Exact pixels by |k|∞ of the chosen shift, index 0 … K. */
  byRing: number[];
  /** Candidate shifts evaluated (brute force: pixels · palette size). */
  candidates: number;
  /** Time spent inside `step`, ms, and the number of `step` calls that did work. */
  ms: number;
  slices: number;
}

export interface FineSolveResult {
  /** Fine map: alpha plane of palette indices (`fineShifts`), the size of the coarse y map. */
  map: Bitmap;
  /** The fine pass's `scale`, CSS px. */
  scale: number;
  stats: FineSolveStats;
}

export interface FineSolver {
  /**
   * Solves rows until `budgetMs` has passed (always at least one row), then returns. True once done.
   * To cancel, stop calling it; nothing else holds on to the solver.
   */
  step(budgetMs: number): boolean;
  /** The fine map and its scale. Throws until `step` has returned true. */
  result(): FineSolveResult;
}

/** Marks a pixel whose coarse sample lies outside the x pass's output: no shift may land there. */
const NOWHERE = -32768;

/** Creates a time-sliceable fine-map solver for one channel. Allocates; does no solving until `step`. */
export function createFineSolver(input: FineSolverInput): FineSolver {
  const { coarseX, coarseY, rule, dpr } = input;
  const N = coarseY.width;
  const E = input.marginPx;
  const H = N + 2 * E; // x map height
  if (
    coarseY.height !== N ||
    coarseY.data.length < N * N ||
    coarseX.width !== N ||
    coarseX.height !== H ||
    coarseX.data.length < N * H
  ) {
    throw new RangeError(
      `createFineSolver: coarse maps must be alpha planes N×N and N×(N + 2·margin), got ` +
        `${coarseY.width}×${coarseY.height} and ${coarseX.width}×${coarseX.height} (margin ${E})`,
    );
  }
  const K = input.reach ?? searchRadius(rule);
  if (!(Number.isInteger(K) && K >= 0 && K <= 20)) throw new RangeError(`createFineSolver: bad reach ${K}`);

  // 1. Decode the coarse maps exactly as the engine will (one table per byte value; rows decoded lazily):
  //    C(j) − j = (u + ox(m), oy(j) + u), m = j + (u, oy(j)) (header).
  const decode = new Int16Array(256);
  for (let v = 0; v < 256; v++) decode[v] = applyRule(rule, decodeByte(v, input.coarseScale) * dpr);
  const u = neutralOffset(rule, input.coarseScale, dpr);
  const ox = new Int16Array(N * N);
  const oy = new Int16Array(N * N);
  let decodedRows = 0;
  const xs = coarseX.data;
  const ys = coarseY.data;

  // 3. The palette: shifts in search order, and their codes (checked to decode back to k).
  const { scale } = finePalette(rule, dpr, K);
  const { dx: cdx, dy: cdy } = fineShifts(K);
  const nc = cdx.length;
  const coff = new Int32Array(nc);
  const cn2 = new Int16Array(nc);
  const cring = new Uint8Array(nc);
  for (let c = 0; c < nc; c++) {
    coff[c] = cdy[c]! * N + cdx[c]!;
    cn2[c] = cdx[c]! * cdx[c]! + cdy[c]! * cdy[c]!;
    cring[c] = Math.max(Math.abs(cdx[c]!), Math.abs(cdy[c]!));
  }
  // The same clamped field the coarse maps encode (|d| ≤ peak = coarseScale/2; see rasterize.ts).
  const table = clampTable(
    displacementTable(input.lut, input.channel, input.heightMm, input.pxPerMm),
    input.coarseScale / 2,
  );
  const grid = makeGrid(input.lut, { dpr, mapSizePx: N, pxPerMm: input.pxPerMm });
  const rowDx = new Float64Array(N);
  const rowDy = new Float64Array(N);
  const out = new Uint8Array(N * N);
  const r2disc = grid.radiusPx * grid.radiusPx;

  const stats: FineSolveStats = {
    pixels: N * N,
    exact: 0,
    discPixels: 0,
    exactInDisc: 0,
    worstErrorPx: 0,
    byRing: new Array<number>(K + 1).fill(0),
    candidates: 0,
    ms: 0,
    slices: 0,
  };
  let row = 0;
  let done = N === 0;

  const solveRow = (j: number): void => {
    for (const end = Math.min(N, j + K + 1); decodedRows < end; decodedRows++) {
      for (let i = 0, p = decodedRows * N; i < N; i++, p++) {
        const dy = decode[ys[p]!]!;
        const mRow = decodedRows + dy + E;
        const mCol = i + u;
        if (mRow < 0 || mRow >= H || mCol >= N) {
          ox[p] = NOWHERE;
          oy[p] = NOWHERE;
        } else {
          ox[p] = u + decode[xs[mRow * N + mCol]!]!;
          oy[p] = dy + u;
        }
      }
    }
    fieldRow(table, grid, j, rowDx, rowDy);
    const interiorRow = j >= K && j < N - K;
    const yc = j + 0.5 - grid.centre;
    let tried = 0;
    for (let i = 0; i < N; i++) {
      const p = j * N + i;
      // 2. Target: the ideal nearest pixel, as an offset from i.
      const tx = Math.floor(rowDx[i]! * dpr + 0.5);
      const ty = Math.floor(rowDy[i]! * dpr + 0.5);
      let hit = -1;
      if (interiorRow && i >= K && i < N - K) {
        for (let c = 0; c < nc; c++) {
          const q = p + coff[c]!;
          if (cdx[c]! + ox[q]! === tx && cdy[c]! + oy[q]! === ty) {
            hit = c;
            break;
          }
        }
        tried += hit < 0 ? nc : hit + 1;
      } else {
        for (let c = 0; c < nc; c++) {
          const qx = i + cdx[c]!;
          const qy = j + cdy[c]!;
          if (qx < 0 || qy < 0 || qx >= N || qy >= N) continue;
          tried++;
          const q = qy * N + qx;
          if (cdx[c]! + ox[q]! === tx && cdy[c]! + oy[q]! === ty) {
            hit = c;
            break;
          }
        }
      }
      const xc = i + 0.5 - grid.centre;
      const inDisc = xc * xc + yc * yc <= r2disc;
      if (inDisc) stats.discPixels++;
      let pick = 0;
      if (hit >= 0) {
        pick = hit;
        stats.exact++;
        stats.byRing[cring[hit]!]!++;
        if (inDisc) stats.exactInDisc++;
      } else {
        // No exact hit anywhere in the palette: V1's cost, same tie-break (see header).
        let best = Number.POSITIVE_INFINITY;
        let bestErr = 0;
        for (let c = 0; c < nc; c++) {
          const qx = i + cdx[c]!;
          const qy = j + cdy[c]!;
          if (qx < 0 || qy < 0 || qx >= N || qy >= N) continue;
          const q = qy * N + qx;
          if (ox[q] === NOWHERE) continue;
          const ex = cdx[c]! + ox[q]! - tx;
          const ey = cdy[c]! + oy[q]! - ty;
          const err2 = ex * ex + ey * ey;
          const cost = err2 * 1000 + cn2[c]!;
          if (cost < best) {
            best = cost;
            bestErr = err2;
            pick = c;
          }
        }
        if (best < Number.POSITIVE_INFINITY)
          stats.worstErrorPx = Math.max(stats.worstErrorPx, Math.sqrt(bestErr));
      }
      out[p] = pick;
    }
    stats.candidates += tried;
  };

  return {
    step(budgetMs: number): boolean {
      if (done) return true;
      const t0 = performance.now();
      do solveRow(row++);
      while (row < N && performance.now() - t0 < budgetMs);
      stats.ms += performance.now() - t0;
      stats.slices++;
      done = row >= N;
      return done;
    },
    result(): FineSolveResult {
      if (!done) throw new Error('fine solver: result() called before step() returned true');
      return { map: { width: N, height: N, data: out }, scale, stats };
    },
  };
}

/** Runs a fine solve to completion (tests, benchmarks, workers). */
export function solveFine(input: FineSolverInput): FineSolveResult {
  const solver = createFineSolver(input);
  while (!solver.step(Number.POSITIVE_INFINITY));
  return solver.result();
}
