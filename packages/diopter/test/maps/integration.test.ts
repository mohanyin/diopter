// Integration: the real optics LUT (src/optics/lut.ts) through rasterize → fine solve → PNG, checked with the
// CPU engine simulation. Unit tests use the synthetic LUT in ./helpers.
import { describe, expect, it } from 'vitest';
import type { Channel } from '../../src/internal';
import type { Rule } from '../../src/maps/decode';
import { encodeAlphaPng, encodePng } from '../../src/maps/png';
import { finePalette, searchRadius, solveFine, stepPx } from '../../src/maps/precision';
import {
  computeMapSize,
  displacementTable,
  maxSourceRadiusMm,
  rasterizeCoarse,
  rasterizeTransmission,
} from '../../src/maps/rasterize';
import { buildLut } from '../../src/optics/lut';
import { makeParams } from '../optics/params';
import { decodePng } from '../util/png-decode';
import { fineShiftsOf, idealField, PX_PER_MM, score, simulate } from './helpers';

const RULES: Rule[] = ['round', 'trunc', 'trunchalf'];

function run(params: ReturnType<typeof makeParams>, rule: Rule, dpr: number, c: Channel) {
  const lut = buildLut(params);
  const heightMm = params.placement.heightMm;
  const size = computeMapSize({
    radiusMm: lut.radiusMm,
    pxPerMm: PX_PER_MM,
    dpr,
    reachPx: searchRadius(rule),
    blurSigmaPx: 1,
  });
  // The lens box's source margin, as magnifier.ts sizes it (capped at R; no peak cap here).
  const marginMm = Math.min(Math.max(0, maxSourceRadiusMm(lut, heightMm) - lut.radiusMm), lut.radiusMm);
  const marginPx = Math.max(
    0,
    Math.ceil(marginMm * PX_PER_MM * dpr - (size - 2 * lut.radiusMm * PX_PER_MM * dpr) / 2),
  );
  const coarse = rasterizeCoarse(lut, { heightMm, dpr, mapSizePx: size, pxPerMm: PX_PER_MM, rule, marginPx });
  const fine = solveFine({
    lut,
    channel: c,
    heightMm,
    dpr,
    pxPerMm: PX_PER_MM,
    coarseX: coarse.x[c],
    coarseY: coarse.y[c],
    marginPx: coarse.marginPx,
    coarseScale: coarse.scale[c],
    rule,
  });
  const field = idealField(lut, c, heightMm, dpr, size, coarse.peakPx[c]);
  const k = fineShiftsOf(fine.map, finePalette(rule, dpr, searchRadius(rule)), dpr, rule);
  const pair = { x: coarse.x[c], y: coarse.y[c], margin: coarse.marginPx, scale: coarse.scale[c] };
  const sim = simulate(pair, k, dpr, rule);
  return { lut, size, coarse, fine, field, sim };
}

describe('real optics LUT', () => {
  const reading = makeParams({ diameterMm: 63, front: 100, back: 100, edgeThicknessMm: 2, heightMm: 30 });

  it('reading glass at DPR 3: two-pass, exact over the disc and blur band for every rule', () => {
    for (const rule of RULES) {
      const { coarse, field, sim } = run(reading, rule, 3, 2);
      expect(stepPx(coarse.peakPx[2], 3)).toBeGreaterThan(0.8);
      const s = score(field, sim, field.radiusPx + 3);
      expect(s.exact, rule).toBe(s.pixels);
    }
  });

  it('maps survive a PNG round trip byte-exactly', () => {
    const lut = buildLut(reading);
    const size = computeMapSize({
      radiusMm: lut.radiusMm,
      pxPerMm: PX_PER_MM,
      dpr: 2,
      reachPx: 5,
      blurSigmaPx: 1,
    });
    const coarse = rasterizeCoarse(lut, {
      heightMm: 30,
      dpr: 2,
      mapSizePx: size,
      pxPerMm: PX_PER_MM,
      rule: 'round',
    });
    const t = rasterizeTransmission(lut, { dpr: 2, pxPerMm: PX_PER_MM });
    const back = decodePng(encodePng(t));
    expect(Buffer.from(back.data).equals(Buffer.from(t.data))).toBe(true);
    for (const plane of [...coarse.x, ...coarse.y]) {
      const img = decodePng(encodeAlphaPng(plane));
      expect(Buffer.from(img.data.filter((_, k) => k % 4 === 3)).equals(Buffer.from(plane.data))).toBe(true);
    }
  });

  it('source radius: a magnifier samples inside its own disc', () => {
    const lut = buildLut(reading);
    const r = maxSourceRadiusMm(lut, 30);
    expect(r).toBeGreaterThan(0);
    expect(r).toBeLessThan(lut.radiusMm);
  });

  it('round edge: the peak comes from lit samples; exact inside 0.9 R, misses only in the folding rim', () => {
    const roundEdge = makeParams({
      diameterMm: 60,
      front: 120,
      back: 120,
      edgeThicknessMm: 6,
      edge: { type: 'round', radiusMm: 3 },
      ior: 1.785,
      abbe: 25.8,
      heightMm: 30,
    });
    const { lut, coarse, field, sim } = run(roundEdge, 'round', 2, 1);
    // Every sample with T ≥ 2% fits under the peak; dark samples may exceed it.
    const table = displacementTable(lut, 1, 30, PX_PER_MM);
    for (let i = 0; i < lut.n; i++) {
      if (lut.transmission[1][i]! >= 0.02) expect(Math.abs(table[i]!)).toBeLessThanOrEqual(coarse.peakPx[1]);
    }
    // The fillet starts at r ≈ 0.92 R; the field steepens into a fold just beyond it.
    const inner = score(field, sim, 0.9 * field.radiusPx);
    const all = score(field, sim, field.radiusPx);
    expect(inner.exact).toBe(inner.pixels);
    expect(all.exactPct).toBeGreaterThan(85);
    console.log(
      `[real] round edge, DPR 2: peak ${coarse.peakPx[1].toFixed(0)} CSS px, step ${stepPx(coarse.peakPx[1], 2).toFixed(1)} dev px; ` +
        `exact ${inner.exactPct.toFixed(1)}% inside 0.9 R, ${all.exactPct.toFixed(1)}% over the disc; margin ${coarse.marginPx} dev px; ` +
        `source radius ${maxSourceRadiusMm(lut, 30).toFixed(0)} mm for a ${lut.radiusMm} mm lens`,
    );
  });
});
