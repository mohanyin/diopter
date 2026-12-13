import { describe, expect, it } from 'vitest';
import type { Channel, Lut } from '../../src/internal';
import { decodeByte, neutralOffset } from '../../src/maps/decode';
import {
  clampTable,
  coarseScale,
  computeMapSize,
  displacementTable,
  litPeakPx,
  maxSourceRadiusMm,
  rasterizeCoarse,
  rasterizeTransmission,
  TRANSMISSION_FLOOR,
  transmissionSize,
} from '../../src/maps/rasterize';
import { linearToSrgb } from '../../src/params/color';
import { coarseOffsets, DEFAULT_LENS, idealField, OUTSIDE, PX_PER_MM, syntheticLut } from './helpers';

const lut = syntheticLut();
const H = DEFAULT_LENS.heightMm;
const DPR = 2;
const SIZE = computeMapSize({
  radiusMm: lut.radiusMm,
  pxPerMm: PX_PER_MM,
  dpr: DPR,
  reachPx: 5,
  blurSigmaPx: 1,
});
const opts = { heightMm: H, dpr: DPR, mapSizePx: SIZE, pxPerMm: PX_PER_MM, rule: 'round' as const };
const coarse = rasterizeCoarse(lut, opts);
const RADIUS_PX = lut.radiusMm * PX_PER_MM * DPR; // 300 device px

const byteAt = (plane: { data: Uint8Array }, i: number, j: number) => plane.data[j * SIZE + i]!;
const pair = (c: Channel, m = coarse) => ({ x: m.x[c], y: m.y[c], margin: m.marginPx, scale: m.scale[c] });
const radiusOf = (i: number, j: number, size = SIZE) => Math.hypot(i + 0.5 - size / 2, j + 0.5 - size / 2);

describe('computeMapSize', () => {
  const radiusMm = 150 / PX_PER_MM; // a 300 CSS px lens
  it('adds K and ⌈3σ⌉ on each side of the disc, in device px', () => {
    expect(computeMapSize({ radiusMm, pxPerMm: PX_PER_MM, dpr: 2, reachPx: 5, blurSigmaPx: 1 })).toBe(616);
    expect(computeMapSize({ radiusMm, pxPerMm: PX_PER_MM, dpr: 2, reachPx: 9, blurSigmaPx: 1 })).toBe(624);
    expect(computeMapSize({ radiusMm, pxPerMm: PX_PER_MM, dpr: 2, reachPx: 5, blurSigmaPx: 0 })).toBe(610);
    expect(computeMapSize({ radiusMm, pxPerMm: PX_PER_MM, dpr: 1, reachPx: 5, blurSigmaPx: 1.2 })).toBe(318);
  });

  it('rounds up to an even size', () => {
    // 375 + 2·(5 + 3) = 391 → 392
    expect(computeMapSize({ radiusMm, pxPerMm: PX_PER_MM, dpr: 1.25, reachPx: 5, blurSigmaPx: 1 })).toBe(392);
  });
});

describe('rasterizeCoarse', () => {
  it('produces an X and a Y alpha plane per channel; X is taller by the margin on each side', () => {
    for (const c of [0, 1, 2] as Channel[]) {
      expect([coarse.y[c].width, coarse.y[c].height, coarse.y[c].data.length]).toEqual([
        SIZE,
        SIZE,
        SIZE * SIZE,
      ]);
      expect([coarse.x[c].width, coarse.x[c].height]).toEqual([SIZE, SIZE]);
    }
    expect(coarse.marginPx).toBe(0);
    const tall = rasterizeCoarse(lut, { ...opts, marginPx: 12 });
    expect(tall.marginPx).toBe(12);
    for (const c of [0, 1, 2] as Channel[]) {
      expect([tall.x[c].width, tall.x[c].height, tall.x[c].data.length]).toEqual([
        SIZE,
        SIZE + 24,
        SIZE * (SIZE + 24),
      ]);
      // Same Y map, and the same X map in the rows the y pass can land on (this lens pulls inwards).
      expect(Buffer.from(tall.y[c].data).equals(Buffer.from(coarse.y[c].data))).toBe(true);
      const inner = tall.x[c].data.subarray(12 * SIZE, (12 + SIZE) * SIZE);
      expect(Buffer.from(inner).equals(Buffer.from(coarse.x[c].data))).toBe(true);
    }
  });

  it('scale = 2·peak, float32-exact, sized from lit samples only (|d| ≤ peak ≤ 1.6% above the lit max)', () => {
    for (const c of [0, 1, 2] as Channel[]) {
      const table = displacementTable(lut, c, H, PX_PER_MM);
      const lit = litPeakPx(table, lut.transmission[c]);
      let raw = 0;
      for (const v of table) raw = Math.max(raw, Math.abs(v));
      expect(raw).toBeGreaterThan(lit); // the synthetic rim band peaks inside the dark TIR band
      expect(coarse.scale[c]).toBe(2 * coarse.peakPx[c]);
      expect(Math.fround(coarse.scale[c])).toBe(coarse.scale[c]);
      expect(coarse.peakPx[c]).toBeGreaterThanOrEqual(lit * (1 - 1e-7));
      expect(coarse.peakPx[c]).toBeLessThan(lit * 1.016);
    }
    expect(coarse.peakPx[2]).toBeGreaterThan(coarse.peakPx[0]); // blue displaced most (FACT-5)
  });

  it('Y holds Dy − u and X, where the y pass lands, holds Dx − u: each within half a step inside 0.9 R', () => {
    for (const c of [0, 1, 2] as Channel[]) {
      const field = idealField(lut, c, H, DPR, SIZE, coarse.peakPx[c]);
      const s = coarse.scale[c];
      const u = neutralOffset('round', s, DPR);
      expect(u).toBe(1); // scale·DPR > 255 here, so this exercises the neutral axis's offset
      const tol = s / 510 + 1e-9;
      let worst = 0;
      for (let j = 0; j < SIZE; j++) {
        for (let i = 0; i < SIZE; i++) {
          if (radiusOf(i, j) > 0.9 * RADIUS_PX) continue;
          const p = j * SIZE + i;
          const vy = byteAt(coarse.y[c], i, j);
          worst = Math.max(worst, Math.abs(decodeByte(vy, s) - (field.dy[p]! - u) / DPR));
          const m = j + Math.floor(decodeByte(vy, s) * DPR + 0.5); // the row the y pass lands on
          const vx = byteAt(coarse.x[c], i + u, m);
          worst = Math.max(worst, Math.abs(decodeByte(vx, s) - (field.dx[p]! - u) / DPR));
        }
      }
      expect(worst).toBeLessThanOrEqual(tol);
    }
  });

  it('the two passes compose to the ideal field (clamped, held outside the disc) within a step', () => {
    for (const c of [0, 1, 2] as Channel[]) {
      const field = idealField(lut, c, H, DPR, SIZE, coarse.peakPx[c]);
      const { ox, oy } = coarseOffsets(pair(c), DPR, 'round');
      const step = (coarse.scale[c] * DPR) / 255;
      let worst = 0;
      for (let p = 0; p < SIZE * SIZE; p++) {
        // The neutral axis's offset (u = 1 here) moves the y pass's sample one column right, past the X map
        // in the last column only: K px and more beyond the rim, where nothing visible reads.
        if (p % SIZE === SIZE - 1) {
          expect(ox[p]).toBe(OUTSIDE);
          continue;
        }
        worst = Math.max(worst, Math.abs(ox[p]! - field.dx[p]!), Math.abs(oy[p]! - field.dy[p]!));
      }
      // Half a step from the byte, half a pixel from the rule, and the rim band's spread across merged rows.
      expect(worst).toBeLessThan(step + 1);
    }
  });

  it('is oriented like feDisplacementMap: a magnifier pulls towards the axis on both axes', () => {
    const mid = SIZE / 2;
    expect(byteAt(coarse.x[1], mid + 100, mid)).toBeLessThan(128); // +x samples left of itself
    expect(byteAt(coarse.x[1], mid - 101, mid)).toBeGreaterThan(128);
    expect(byteAt(coarse.y[1], mid, mid + 100)).toBeLessThan(128); // below the axis → samples upwards
    expect(byteAt(coarse.y[1], mid, mid - 101)).toBeGreaterThan(128);
  });

  it('holds the (clamped) rim displacement outside the disc', () => {
    const mid = SIZE / 2;
    const below = byteAt(coarse.y[1], mid, SIZE - 2); // ~6 px beyond the rim on +y
    const rim = byteAt(coarse.y[1], mid, mid + Math.floor(RADIUS_PX) - 1);
    expect(Math.abs(below - rim)).toBeLessThanOrEqual(1);
    expect(decodeByte(below, coarse.scale[1])).toBeCloseTo(-coarse.peakPx[1], 0);
  });

  it('interpolates the LUT linearly in r (a 3-sample LUT)', () => {
    const n = 3;
    const f = (vals: number[]) => Float32Array.from(vals);
    const tiny: Lut = {
      n,
      radiusMm: 10,
      offsetMm: [f([0, -1, -4]), f([0, -1, -4]), f([0, -1, -4])],
      slope: [f([0, 0, 0]), f([0, 0, 0]), f([0, 0, 0])],
      transmission: [f([1, 1, 1]), f([1, 1, 1]), f([1, 1, 1])],
      pathMm: f([1, 1, 1]),
      frontSlope: f([0, 0, 0]),
      tir: new Uint8Array(n),
      ringFlag: new Uint8Array(n),
      maxAbsOffsetMm: 4,
      maxAbsSlope: 0,
    };
    const size = 80; // 10 mm radius at pxPerMm 3.78 and DPR 1 ≈ 37.8 px
    const out = rasterizeCoarse(tiny, {
      heightMm: 0,
      dpr: 1,
      mapSizePx: size,
      pxPerMm: PX_PER_MM,
      rule: 'round',
    });
    const s = out.scale[0];
    expect(neutralOffset('round', s, 1)).toBe(0);
    const radiusPx = 10 * PX_PER_MM;
    for (const j of [45, 50, 55, 60, 65, 70]) {
      const y = j + 0.5 - size / 2; // down the column just right of the axis
      const x = 0.5;
      const r = Math.hypot(x, y);
      const t = (r / radiusPx) * 2; // fractional LUT index
      const dMm = t <= 1 ? -t : -1 - 3 * (t - 1);
      const expected = (dMm * PX_PER_MM * y) / r;
      const got = decodeByte(out.y[0].data[j * size + size / 2]!, s);
      expect(Math.abs(got - expected)).toBeLessThanOrEqual(s / 510 + 1e-9);
    }
  });

  it('scales with DPR: same CSS-px peak, twice the pixels', () => {
    const size1 = computeMapSize({
      radiusMm: lut.radiusMm,
      pxPerMm: PX_PER_MM,
      dpr: 1,
      reachPx: 5,
      blurSigmaPx: 1,
    });
    const c1 = rasterizeCoarse(lut, { ...opts, dpr: 1, mapSizePx: size1 });
    for (const c of [0, 1, 2] as Channel[]) {
      expect(Math.abs(c1.peakPx[c] / coarse.peakPx[c] - 1)).toBeLessThan(0.016);
    }
    expect(SIZE - 16).toBe(2 * (size1 - 16));
  });
});

describe('coarseScale', () => {
  it('keeps every decodable value clear of rounding boundaries (multiples of ½ device px)', () => {
    for (const dpr of [1, 1.5, 2, 3]) {
      for (const peak of [0.2, 7, 50.123, 101, 255 / 2, 300]) {
        const s = coarseScale(peak, dpr);
        expect(s).toBeGreaterThanOrEqual(Math.fround(2 * Math.max(peak, 0.5)) * (1 - 1e-7));
        expect(s).toBeLessThan(2 * Math.max(peak, 0.5) * 1.016);
        const eps = 1e-4 + 1e-6 * s * dpr;
        for (let v = 0; v < 256; v++) {
          const h = 2 * decodeByte(v, s) * dpr;
          expect(Math.abs(h - Math.round(h))).toBeGreaterThanOrEqual(2 * eps);
        }
      }
    }
  });

  it('avoids the exact-boundary trap of "nice" scales', () => {
    // peak 127.5 at DPR 1 → scale 255 → every byte decodes to v − 127.5, exactly on a round() boundary.
    expect(coarseScale(127.5, 1)).not.toBe(255);
  });
});

describe('table helpers', () => {
  it('litPeakPx ignores samples below the transmission floor; clampTable clamps in place', () => {
    const t = Float64Array.from([1, -5, 3, -40]);
    const tr = Float32Array.from([1, 0.5, TRANSMISSION_FLOOR, TRANSMISSION_FLOOR / 2]);
    expect(litPeakPx(t, tr)).toBe(5);
    expect([...clampTable(t, 4)]).toEqual([1, -4, 3, -4]);
  });

  it('maxSourceRadiusMm = max |r + d| over lit samples', () => {
    let expected = 0;
    for (let c = 0; c < 3; c++) {
      for (let i = 0; i < lut.n; i++) {
        if (lut.transmission[c as Channel][i]! < TRANSMISSION_FLOOR) continue;
        const r = (i * lut.radiusMm) / (lut.n - 1);
        const d = lut.offsetMm[c as Channel][i]! + lut.slope[c as Channel][i]! * H;
        expected = Math.max(expected, Math.abs(r + d));
      }
    }
    expect(maxSourceRadiusMm(lut, H)).toBeCloseTo(expected, 9);
    expect(maxSourceRadiusMm(lut, H)).toBeLessThan(lut.radiusMm / 2); // a 2.5× magnifier
  });
});

describe('rasterizeTransmission', () => {
  const t = rasterizeTransmission(lut, { dpr: DPR, pxPerMm: PX_PER_MM });
  const TS = transmissionSize(lut.radiusMm, PX_PER_MM, DPR);
  const at = (i: number, j: number, k: number) => t.data[(j * TS + i) * 4 + k]!;
  const enc = (v: number) => Math.round(255 * linearToSrgb(v));

  it('covers the disc plus a pixel each side, even, whatever the height or blur', () => {
    expect(TS).toBe(602); // 2·300 + 2
    expect([t.width, t.height]).toEqual([TS, TS]);
    expect(transmissionSize(10, PX_PER_MM, 1.5)).toBe(116); // ⌈113.4⌉ + 2 = 116
  });

  it('is an RGB map of per-channel T (sRGB-encoded), white outside the disc, with the lens mask in alpha', () => {
    const mid = TS / 2;
    const centre = [0, 1, 2].map((k) => at(mid, mid, k));
    expect(centre).toEqual([0, 1, 2].map((c) => enc(lut.transmission[c as Channel][0]!)));
    let partial = 0;
    for (let j = 0; j < TS; j++) {
      for (let i = 0; i < TS; i++) {
        const rad = radiusOf(i, j, TS);
        const mask = at(i, j, 3);
        if (rad <= RADIUS_PX - 0.5) expect(mask).toBe(255);
        else if (rad >= RADIUS_PX + 0.5) {
          expect(mask).toBe(0);
          expect([0, 1, 2].map((k) => at(i, j, k))).toEqual([255, 255, 255]);
        } else {
          partial++;
          expect(mask).toBe(Math.round(255 * (RADIUS_PX + 0.5 - rad)));
        }
      }
    }
    expect(partial).toBeGreaterThan(2 * Math.PI * RADIUS_PX * 0.9); // a one-pixel anti-aliased ring
  });

  it('is mirror-symmetric in both axes', () => {
    for (let j = 0; j < TS; j += 7) {
      for (let i = 0; i < TS; i += 5) {
        for (let k = 0; k < 4; k++) {
          expect(at(i, j, k)).toBe(at(TS - 1 - i, j, k));
          expect(at(i, j, k)).toBe(at(i, TS - 1 - j, k));
        }
      }
    }
  });

  it('encodes T so that multiplying sRGB colours by it ≈ multiplying light by T', () => {
    for (const T of [0.92, 0.6, 0.3]) {
      for (const x of [1, 0.5, 0.2]) {
        const want = linearToSrgb(T * x);
        const got = linearToSrgb(T) * linearToSrgb(x);
        expect(Math.abs(got - want) * 255).toBeLessThan(3);
      }
    }
  });

  it('is smooth across sharp LUT features and keeps the inside value at the rim', () => {
    // Along +x: T drops from ~0.87 to 0 at r = 0.985 R (the synthetic TIR band); the box filter leaves at most
    // one intermediate pixel there, and partially covered rim pixels stay dark rather than turning white.
    const mid = TS / 2;
    const row: number[] = [];
    for (let i = mid; i < TS; i++) row.push(at(i, mid, 1));
    const edge = Math.floor(0.985 * RADIUS_PX);
    const around = row.slice(edge - 3, edge + 4);
    expect(around[0]).toBeGreaterThan(200);
    expect(around[6]).toBe(0);
    expect(around.filter((v) => v > 0 && v < 200).length).toBeLessThanOrEqual(1);
    const rimPixel = row[Math.floor(RADIUS_PX)]!; // centre at R + 0.5: coverage ~0 → white; one inside → dark
    expect(row[Math.floor(RADIUS_PX) - 1]).toBe(0);
    expect([0, 255]).toContain(rimPixel);
  });
});
