// Test helpers for the map pipeline. Deliberately independent of src/maps (no shared code beyond types), so the
// tests check the library against a separate port of the precision exploration:
// - syntheticLut: a Lut with every field filled (src/optics is written elsewhere);
// - idealField: the float displacement field per map pixel, device px;
// - coarseOffsets / paletteShifts / fineShiftsOf: what the engine does with the maps (FACT-14 encoding: x pass,
//   y pass, palette fine pass; rasterize.ts and precision.ts headers);
// - bruteForceV1: V1's solveK (explorations/precision/src/maps.ts), unchanged in behaviour but for the palette;
// - simulate / score: verify-compose (explorations/precision/scripts/verify-compose.ts), for that chain.
import type { Bitmap, Lut, PerChannel } from '../../src/internal';
import type { Rule } from '../../src/maps/decode';

export const PX_PER_MM: number = 96 / 25.4;

export interface SyntheticLens {
  /** Lens diameter, CSS px. */
  diameterPx: number;
  /** Per-channel magnification of the thin-lens part: d(r) = −(1 − 1/m)·r. */
  m: PerChannel<number>;
  heightMm: number;
  /** Steep rim band: extra inward displacement −A·s² over the outer `rimFrac` of the radius, s ∈ [0, 1]. */
  rimFrac: number;
  rimMm: number;
  n?: number;
}

/**
 * 300 CSS px, m ≈ 2.5 with a little dispersion (blue displaced most), and a steep rim band: over the outer 6%
 * of the radius the radial magnification 1/(1 + d') climbs from 2.5× to ~6.8× (green). It doesn't fold.
 */
export const DEFAULT_LENS: SyntheticLens = {
  diameterPx: 300,
  m: [2.45, 2.5, 2.56],
  heightMm: 20,
  rimFrac: 0.06,
  rimMm: 0.3,
};

/** The same lens with a rim band strong enough to fold the image (1 + d' < 0), like a rounded edge. */
export const FOLDING_LENS: SyntheticLens = { ...DEFAULT_LENS, rimMm: 1.2 };

/**
 * A thin-lens-like Lut. The thin-lens part lives in `slope` (d = slope·h = −(1 − 1/m)·r), the rim band in
 * `offsetMm`, so both halves of d = offset + slope·h are exercised.
 */
export function syntheticLut(lens: SyntheticLens = DEFAULT_LENS): Lut {
  const n = lens.n ?? 1024;
  const radiusMm = lens.diameterPx / 2 / PX_PER_MM;
  const r0 = radiusMm * (1 - lens.rimFrac);
  const per = () =>
    [new Float32Array(n), new Float32Array(n), new Float32Array(n)] as PerChannel<Float32Array>;
  const offsetMm = per();
  const slope = per();
  const transmission = per();
  const pathMm = new Float32Array(n);
  const frontSlope = new Float32Array(n);
  const tir = new Uint8Array(n);
  const ringFlag = new Uint8Array(n);
  let maxAbsOffsetMm = 0;
  let maxAbsSlope = 0;
  for (let i = 0; i < n; i++) {
    const r = (i * radiusMm) / (n - 1);
    const s = r > r0 ? (r - r0) / (radiusMm - r0) : 0;
    const inTir = r > radiusMm * 0.985;
    for (const c of [0, 1, 2] as const) {
      const m = lens.m[c];
      slope[c][i] = (-(1 - 1 / m) * r) / lens.heightMm;
      offsetMm[c][i] = -lens.rimMm * s * s * (1 + 0.04 * (c - 1));
      transmission[c][i] = inTir ? 0 : 0.92 - 0.01 * c - 0.05 * s;
      maxAbsOffsetMm = Math.max(maxAbsOffsetMm, Math.abs(offsetMm[c][i]!));
      maxAbsSlope = Math.max(maxAbsSlope, Math.abs(slope[c][i]!));
    }
    pathMm[i] = 6 * (1 - (r / radiusMm) ** 2) + 1;
    frontSlope[i] = r / (radiusMm * 1.5);
    tir[i] = inTir ? 1 : 0;
  }
  return {
    n,
    radiusMm,
    offsetMm,
    slope,
    transmission,
    pathMm,
    frontSlope,
    tir,
    ringFlag,
    maxAbsOffsetMm,
    maxAbsSlope,
  };
}

export interface Field {
  size: number;
  /** Disc radius, device px. */
  radiusPx: number;
  /** Ideal displacement per map pixel, device px. */
  dx: Float64Array;
  dy: Float64Array;
}

/**
 * The ideal (float) displacement field over a `size`² map centred on the axis, device px. As in the library:
 * each LUT sample's |d| is clamped to `peakPx` (CSS px; the coarse map's peak) before interpolating, and outside
 * the disc the radial displacement is held at d(radius).
 */
export function idealField(
  lut: Lut,
  c: 0 | 1 | 2,
  heightMm: number,
  dpr: number,
  size: number,
  peakPx: number = Number.POSITIVE_INFINITY,
): Field {
  const radiusPx = lut.radiusMm * PX_PER_MM * dpr;
  const dx = new Float64Array(size * size);
  const dy = new Float64Array(size * size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = i + 0.5 - size / 2;
      const y = j + 0.5 - size / 2;
      const r = Math.hypot(x, y);
      if (r === 0) continue;
      const t = (Math.min(r, radiusPx) / radiusPx) * (lut.n - 1);
      const k = Math.min(Math.floor(t), lut.n - 2);
      const f = t - k;
      const at = (q: number) => {
        const d = (lut.offsetMm[c][q]! + lut.slope[c][q]! * heightMm) * PX_PER_MM;
        return Math.max(-peakPx, Math.min(peakPx, d));
      };
      const dDev = (at(k) * (1 - f) + at(k + 1) * f) * dpr;
      dx[j * size + i] = (dDev * x) / r;
      dy[j * size + i] = (dDev * y) / r;
    }
  }
  return { size, radiusPx, dx, dy };
}

// ── Port of the exploration's rule maths (explorations/precision/src/maps.ts) ──

export function rule(r: Rule, d: number): number {
  if (r === 'round') return Math.floor(d + 0.5);
  if (r === 'trunc') return Math.trunc(d);
  return Math.trunc(d + 0.5);
}

function centre(r: Rule, k: number): number {
  if (r === 'round') return k;
  if (r === 'trunc') return k === 0 ? 0 : k + 0.5 * Math.sign(k);
  return k > 0 ? k : k === 0 ? -0.5 : k - 1;
}

const dec = (v: number, scaleCss: number) => scaleCss * (v / 255 - 0.5);
const enc = (dCss: number, scaleCss: number) => {
  const v = Math.round(255 * (dCss / scaleCss + 0.5));
  return v < 0 ? 0 : Math.min(v, 255);
};

/** Marks a pixel whose sample lies outside the previous pass's output. */
export const OUTSIDE = -0x40000000;

/** The coarse maps of one channel as the filter gets them (rasterize.ts `CoarseMaps`). */
export interface CoarsePair {
  /** Alpha planes: X is N wide and N + 2·margin tall, Y is N². */
  x: Bitmap;
  y: Bitmap;
  margin: number;
  scale: number;
}

/**
 * Whole-pixel offset C(j) − j of the x pass followed by the y pass, per output pixel. Each pass's other axis
 * reads the constant 128/255. The y pass at j reads the x pass at m = j + (u, oy(j)); outside the X map that is
 * OUTSIDE (the x pass has no output there).
 */
export function coarseOffsets(c: CoarsePair, dpr: number, r: Rule): { ox: Int32Array; oy: Int32Array } {
  const N = c.y.width;
  const H = c.x.height;
  const u = rule(r, dec(128, c.scale) * dpr);
  const ox = new Int32Array(N * N);
  const oy = new Int32Array(N * N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const p = j * N + i;
      const dy = rule(r, dec(c.y.data[p]!, c.scale) * dpr);
      const mx = i + u;
      const my = j + dy + c.margin;
      if (mx < 0 || mx >= N || my < 0 || my >= H) {
        ox[p] = OUTSIDE;
        oy[p] = OUTSIDE;
        continue;
      }
      ox[p] = u + rule(r, dec(c.x.data[my * N + mx]!, c.scale) * dpr);
      oy[p] = dy + u;
    }
  }
  return { ox, oy };
}

/**
 * The palette's shifts in order: [−K, K]² by |k|², then dy, then dx, keeping whole |k|² shells while they fit
 * in 256 entries (all of the window for K ≤ 7, |k|² ≤ 81 for K = 9).
 */
export function paletteShifts(K: number): [number, number][] {
  const all: [number, number][] = [];
  for (let dy = -K; dy <= K; dy++) for (let dx = -K; dx <= K; dx++) all.push([dx + 0, dy + 0]); // no −0
  const n2 = (k: [number, number]) => k[0] * k[0] + k[1] * k[1];
  all.sort((a, b) => n2(a) - n2(b) || a[1] - b[1] || a[0] - b[0]);
  if (all.length <= 256) return all;
  const cut = n2(all[256]!);
  return all.filter((k) => n2(k) < cut);
}

/** Decodes a fine map (alpha = palette index) through its palette bytes to the shift k at every pixel. */
export function fineShiftsOf(
  map: Bitmap,
  palette: { x: Uint8Array; y: Uint8Array; scale: number },
  dpr: number,
  r: Rule,
): { kx: Int32Array; ky: Int32Array } {
  const n = map.width * map.height;
  const kx = new Int32Array(n);
  const ky = new Int32Array(n);
  for (let p = 0; p < n; p++) {
    kx[p] = rule(r, dec(palette.x[map.data[p]!]!, palette.scale) * dpr);
    ky[p] = rule(r, dec(palette.y[map.data[p]!]!, palette.scale) * dpr);
  }
  return { kx, ky };
}

/**
 * V1's brute-force solve (solveK), behaviour unchanged: every k of the palette in raster order, cost
 * error²·1000 + |k|², strict `<`. Candidates whose coarse sample is OUTSIDE are skipped.
 */
export function bruteForceV1(
  field: Field,
  coarse: { ox: Int32Array; oy: Int32Array },
  K: number,
): { kx: Int8Array; ky: Int8Array; candidates: number } {
  const N = field.size;
  const { ox, oy } = coarse;
  const W = 2 * K + 1;
  const allowed = new Uint8Array(W * W);
  for (const [dx, dy] of paletteShifts(K)) allowed[(dy + K) * W + dx + K] = 1;
  const kx = new Int8Array(N * N);
  const ky = new Int8Array(N * N);
  let candidates = 0;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const p = j * N + i;
      const tx = Math.floor(field.dx[p]! + 0.5);
      const ty = Math.floor(field.dy[p]! + 0.5);
      let best = Number.POSITIVE_INFINITY;
      let bx = 0;
      let by = 0;
      for (let dy = -K; dy <= K; dy++) {
        for (let dx = -K; dx <= K; dx++) {
          if (!allowed[(dy + K) * W + dx + K]) continue;
          const qx = i + dx;
          const qy = j + dy;
          if (qx < 0 || qy < 0 || qx >= N || qy >= N) continue;
          candidates++;
          const q = qy * N + qx;
          if (ox[q] === OUTSIDE) continue;
          const ex = dx + ox[q]! - tx;
          const ey = dy + oy[q]! - ty;
          const cost = (ex * ex + ey * ey) * 1000 + dx * dx + dy * dy;
          if (cost < best) {
            best = cost;
            bx = dx;
            by = dy;
          }
        }
      }
      kx[p] = bx;
      ky[p] = by;
    }
  }
  return { kx, ky, candidates };
}

/** V1's fine code for shift k: mid-bucket, in a scale just wide enough for ±K plus 0.6 px. */
export function v1FineCode(r: Rule, K: number, dpr: number): { scale: number; code: (k: number) => number } {
  const scale = (2 * (Math.abs(centre(r, -K)) + 0.6)) / dpr;
  return { scale, code: (k) => enc(centre(r, k) / dpr, scale) };
}

/**
 * CPU model of the engine (verify-compose) for the coarse pair and an optional fine pass given as shifts: each
 * pass reads its input nearest-neighbour at i + offset. The page (the x pass's input) is unbounded; the x pass's
 * output covers the X map, the y pass's the map. Returns the page pixel every output pixel ends up showing.
 */
export function simulate(
  coarse: CoarsePair,
  fine: { kx: ArrayLike<number>; ky: ArrayLike<number> } | null,
  dpr: number,
  r: Rule,
): { sx: Int32Array; sy: Int32Array } {
  const N = coarse.y.width;
  const { ox, oy } = coarseOffsets(coarse, dpr, r);
  const sx = new Int32Array(N * N);
  const sy = new Int32Array(N * N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const p = j * N + i;
      let q = p;
      let qi = i;
      let qj = j;
      if (fine) {
        qi = i + fine.kx[p]!;
        qj = j + fine.ky[p]!;
        q = qj * N + qi;
        if (qi < 0 || qj < 0 || qi >= N || qj >= N || ox[q] === OUTSIDE) {
          sx[p] = OUTSIDE;
          sy[p] = OUTSIDE;
          continue;
        }
      } else if (ox[q] === OUTSIDE) {
        sx[p] = OUTSIDE;
        sy[p] = OUTSIDE;
        continue;
      }
      sx[p] = qi + ox[q]!;
      sy[p] = qj + oy[q]!;
    }
  }
  return { sx, sy };
}

export interface Score {
  pixels: number;
  exact: number;
  exactPct: number;
  /** Per 1000 px along rows in the right half: how often the source x moves backwards (the wobble). */
  backstepsPer1k: number;
}

/** Share of pixels within `radiusPx` of the axis whose sample is the ideal nearest pixel i + round(D(i)). */
export function score(field: Field, s: { sx: Int32Array; sy: Int32Array }, radiusPx: number): Score {
  const N = field.size;
  let pixels = 0;
  let exact = 0;
  let back = 0;
  let rowPix = 0;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = i + 0.5 - N / 2;
      const y = j + 0.5 - N / 2;
      if (x * x + y * y > radiusPx * radiusPx) continue;
      const p = j * N + i;
      pixels++;
      if (s.sx[p] === i + Math.floor(field.dx[p]! + 0.5) && s.sy[p] === j + Math.floor(field.dy[p]! + 0.5))
        exact++;
      if (x > 0 && i > 0) {
        rowPix++;
        if (s.sx[p]! < s.sx[p - 1]!) back++;
      }
    }
  }
  return {
    pixels,
    exact,
    exactPct: (100 * exact) / pixels,
    backstepsPer1k: rowPix ? (1000 * back) / rowPix : 0,
  };
}
