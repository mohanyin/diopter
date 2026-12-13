import { describe, expect, it } from 'vitest';
import type { Lut } from '../../src/internal';
import { buildLut } from '../../src/optics/lut';
import { channelIors } from '../../src/optics/material';
import { computeParaxial } from '../../src/optics/paraxial';
import { buildProfile } from '../../src/optics/surface';
import { traceRay } from '../../src/optics/trace';
import { lutDisplacement, makeParams, sampleRadius } from './params';

const READING_GLASS = { diameterMm: 63, front: 100, back: 100, edgeThicknessMm: 2 };

function allFinite(lut: Lut): boolean {
  const arrays = [...lut.offsetMm, ...lut.slope, ...lut.transmission, lut.pathMm, lut.frontSlope];
  return arrays.every((a) => a.every(Number.isFinite));
}

describe('buildLut', () => {
  it('fills every field with n samples over [0, R]', () => {
    const lut = buildLut(makeParams(READING_GLASS), 300);
    expect(lut.n).toBe(300);
    expect(lut.radiusMm).toBe(31.5);
    for (const a of [...lut.offsetMm, ...lut.slope, ...lut.transmission, lut.pathMm, lut.frontSlope]) {
      expect(a).toBeInstanceOf(Float32Array);
      expect(a.length).toBe(300);
    }
    expect(lut.tir.length).toBe(300);
    expect(lut.ringFlag.length).toBe(300);
    expect(allFinite(lut)).toBe(true);
    const offsets = lut.offsetMm.flatMap((a) => [...a].map(Math.abs));
    expect(lut.maxAbsOffsetMm).toBe(Math.max(...offsets));
    expect(lut.maxAbsSlope).toBe(Math.max(...lut.slope.flatMap((a) => [...a].map(Math.abs))));
    // Blue bends most (FACT-5).
    expect(Math.abs(lut.slope[2][200]!)).toBeGreaterThan(Math.abs(lut.slope[1][200]!));
    expect(Math.abs(lut.slope[1][200]!)).toBeGreaterThan(Math.abs(lut.slope[0][200]!));
  });

  it('d is exactly affine in height (FACT-6)', () => {
    const a = buildLut(makeParams({ ...READING_GLASS, heightMm: 10 }), 128);
    const b = buildLut(makeParams({ ...READING_GLASS, heightMm: 80 }), 128);
    expect(b.offsetMm).toEqual(a.offsetMm);
    expect(b.slope).toEqual(a.slope);

    // Propagate the traced exit rays to the page plane (z = −h) independently and compare.
    const profile = buildProfile(makeParams(READING_GLASS).geometry);
    const iors = channelIors(makeParams(READING_GLASS).material);
    for (const h of [0, 10, 80]) {
      for (const c of [0, 1, 2] as const) {
        for (let i = 0; i < a.n; i += 9) {
          const r = sampleRadius(a, i);
          const ray = traceRay(profile, r, iors[c]);
          expect(ray.status).toBe('ok');
          const t = (ray.exitZ + h) / -ray.dirZ;
          const pageR = ray.exitR + t * ray.dirR;
          expect(r + lutDisplacement(a, c, i, h)).toBeCloseTo(pageR, 4);
        }
      }
    }
  });

  it('flat slab: no displacement, magnification 1', () => {
    const lut = buildLut(
      makeParams({ diameterMm: 40, front: Infinity, back: Infinity, edgeThicknessMm: 5 }),
      256,
    );
    for (const c of [0, 1, 2] as const) {
      for (let i = 0; i < lut.n; i++) expect(Math.abs(lutDisplacement(lut, c, i, 25))).toBeLessThan(1e-9);
    }
    expect(lut.tir.every((v) => v === 0)).toBe(true);
  });

  it('transmission at normal incidence is two Fresnel interfaces × Beer–Lambert', () => {
    const alpha = [0.01, 0.02, 0.05] as [number, number, number];
    const params = makeParams({ ...READING_GLASS, ior: 1.785, abbe: 25.8, absorptionPerMm: alpha });
    const lut = buildLut(params, 64);
    const t = buildProfile(params.geometry).centerThicknessMm;
    const iors = channelIors(params.material);
    for (const c of [0, 1, 2] as const) {
      const n = iors[c];
      const r0 = ((n - 1) / (n + 1)) ** 2;
      expect(lut.transmission[c][0]).toBeCloseTo(Math.exp(-alpha[c] * t) * (1 - r0) ** 2, 6);
    }
    expect(lut.pathMm[0]).toBeCloseTo(t, 5);
    // Clear BK7: ~8% loss (DEC-I).
    expect(buildLut(makeParams(READING_GLASS), 8).transmission[1][0]).toBeCloseTo(0.9174, 3);
  });

  it('round edge: a steep rim band with large |slope| and TIR in high-index glass', () => {
    const rho = 3;
    const params = makeParams({
      diameterMm: 60,
      front: 120,
      back: 120,
      edgeThicknessMm: 6,
      edge: { type: 'round', radiusMm: rho },
      ior: 1.785,
      abbe: 25.8,
    });
    const lut = buildLut(params);
    expect(allFinite(lut)).toBe(true);
    const rt = (30 - rho) / (1 - rho / 120); // where the fillet starts
    const inner = (i: number) => sampleRadius(lut, i) < rt;
    const max = (pred: (i: number) => boolean, f: (i: number) => number) => {
      let m = 0;
      for (let i = 0; i < lut.n; i++) if (pred(i)) m = Math.max(m, Math.abs(f(i)));
      return m;
    };
    const outer = (i: number) => !inner(i);
    expect(max(inner, (i) => lut.frontSlope[i]!)).toBeLessThan(0.3);
    expect(max(outer, (i) => lut.frontSlope[i]!)).toBeGreaterThan(100);
    const innerSlope = max(inner, (i) => lut.slope[1][i]!);
    expect(max(outer, (i) => lut.slope[1][i]!)).toBeGreaterThan(3 * innerSlope);

    let tirInner = 0;
    let tirOuter = 0;
    for (let i = 0; i < lut.n; i++) {
      if (lut.tir[i]) {
        if (inner(i)) tirInner++;
        else tirOuter++;
        expect(lut.transmission[1][i]).toBe(0);
      }
    }
    expect(tirInner).toBe(0);
    expect(tirOuter).toBeGreaterThan(10);
  });

  it('Fresnel rings: flags at multiples of the pitch; the parent slope and refraction', () => {
    const c = 1 / 60;
    const spec = { diameterMm: 40, front: 60, back: Infinity, edgeThicknessMm: 1 };
    const lut = buildLut(makeParams({ ...spec, frontPitchMm: 1 }));
    const parent = buildLut(makeParams(spec));
    const flagged = [...lut.ringFlag.keys()].filter((i) => lut.ringFlag[i] === 1);
    expect(flagged).toEqual(Array.from({ length: 19 }, (_, k) => Math.round(((k + 1) / 20) * (lut.n - 1))));
    for (let i = 0; i < lut.n; i++) {
      const r = sampleRadius(lut, i);
      expect(lut.frontSlope[i]).toBeCloseTo(-(c * r) / Math.sqrt(1 - c * c * r * r), 5);
    }
    // Flat back: the exit direction depends only on the normals, so the ring lens bends rays exactly like its
    // parent; only the offsets differ (it's much thinner).
    for (const ch of [0, 1, 2] as const) {
      for (let i = 0; i < lut.n; i++) expect(lut.slope[ch][i]).toBeCloseTo(parent.slope[ch][i]!, 5);
    }
    expect(lut.pathMm[0]).toBeLessThan(0.4 * parent.pathMm[0]!);
    expect(computeParaxial(makeParams({ ...spec, frontPitchMm: 1 })).eflMm).toBeCloseTo(
      computeParaxial(makeParams(spec)).eflMm,
      9,
    );
  });

  it('Fresnel rings on the back face are flagged too', () => {
    const lut = buildLut(
      makeParams({ diameterMm: 40, front: Infinity, back: 50, backPitchMm: 2.5, edgeThicknessMm: 1 }),
    );
    expect(lut.ringFlag.reduce((s, v) => s + v, 0)).toBe(7);
    expect(allFinite(lut)).toBe(true);
  });

  it('back reflection: ≈ T·R·T at normal incidence, escaping upward', () => {
    const lut = buildLut(makeParams(READING_GLASS), 64);
    const n = 1.5168;
    const r0 = ((n - 1) / (n + 1)) ** 2;
    expect(lut.backWeight[0]).toBeCloseTo((1 - r0) * r0 * (1 - r0), 6);
    expect(lut.backDirR[0]).toBeCloseTo(0, 9);
    expect(lut.backPathMm[0]).toBeCloseTo(2 * lut.pathMm[0]!, 4);
  });

  it('builds 1024 samples × 3 channels quickly', () => {
    const params = makeParams({ ...READING_GLASS, edge: { type: 'round', radiusMm: 4 }, edgeThicknessMm: 8 });
    for (let k = 0; k < 3; k++) buildLut(params);
    const times: number[] = [];
    for (let k = 0; k < 9; k++) {
      const t0 = performance.now();
      buildLut(params, 1024);
      times.push(performance.now() - t0);
    }
    times.sort((x, y) => x - y);
    const median = times[4]!;
    console.log(`buildLut 1024×3: median ${median.toFixed(2)} ms (min ${times[0]!.toFixed(2)} ms)`);
    expect(median).toBeLessThan(50);
  });
});
