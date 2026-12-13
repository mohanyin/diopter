import { describe, expect, it } from 'vitest';
import { buildLut } from '../../src/optics/lut';
import { computeParaxial, deriveOptics } from '../../src/optics/paraxial';
import { lutCenterMagnification, makeParams } from './params';

const LENSES = {
  'thin biconvex': { diameterMm: 40, front: 200, back: 200, edgeThicknessMm: 0.5 },
  'thick plano-convex': { diameterMm: 30, front: 20, back: Number.POSITIVE_INFINITY, edgeThicknessMm: 1 },
  'thick plano-convex, flat side up': {
    diameterMm: 30,
    front: Number.POSITIVE_INFINITY,
    back: 20,
    edgeThicknessMm: 1,
  },
  meniscus: { diameterMm: 30, front: 30, back: -60, edgeThicknessMm: 2 },
  'round-edged SF11': {
    diameterMm: 60,
    front: 120,
    back: 120,
    edgeThicknessMm: 6,
    edge: { type: 'round', radiusMm: 3 },
    ior: 1.785,
    abbe: 25.8,
  },
} as const;

describe('ABCD vs the traced LUT', () => {
  for (const [name, spec] of Object.entries(LENSES)) {
    it(`${name}: centre magnification agrees within 0.1%`, () => {
      const paraxial = computeParaxial(makeParams(spec));
      const lut = buildLut(makeParams(spec));
      // Below and beyond the flip height (inverted), away from the singularity at the focal point.
      for (const h of [0, 0.3 * paraxial.flipHeightMm, 2 * paraxial.flipHeightMm]) {
        const m = deriveOptics(makeParams({ ...spec, heightMm: h }), paraxial).magnification;
        expect(Math.abs(lutCenterMagnification(lut, h) / m - 1)).toBeLessThan(1e-3);
      }
    });
  }
  // h = 0 above puts the page at the lowest point, which is the rim for the meniscus, so agreement there
  // also checks that δ is measured from the lowest point rather than the back vertex.
});

describe('deriveOptics', () => {
  it('thin lens: m ≈ f/(f − h) with the lensmaker focal length', () => {
    const n = 1.5168;
    const R = 500;
    const f = R / (2 * (n - 1));
    for (const h of [20, 100, 300]) {
      const params = makeParams({
        diameterMm: 20,
        front: R,
        back: R,
        edgeThicknessMm: 0.1,
        ior: n,
        heightMm: h,
      });
      const paraxial = computeParaxial(params);
      const optics = deriveOptics(params, paraxial);
      const thin = f / (f - h);
      // The thick-lens correction (≈ t·P1/2n) is ~1e-4 here.
      expect(paraxial.eflMm / f).toBeCloseTo(1, 3);
      expect(Math.abs(optics.magnification / thin - 1)).toBeLessThan(2e-3);
      expect(Math.abs(lutCenterMagnification(buildLut(params, 256), h) / thin - 1)).toBeLessThan(2e-3);
      expect(optics.diopters).toBeCloseTo(1000 / paraxial.eflMm, 12);
    }
  });

  it('sphere: EFL = nR/(2(n−1)) from the centre, flips at EFL − R, no NaNs', () => {
    const n = 1.5168;
    const R = 10;
    const spec = { diameterMm: 2 * R, front: R, back: R, edgeThicknessMm: 0, ior: n };
    const paraxial = computeParaxial(makeParams(spec));
    const efl = (n * R) / (2 * (n - 1));
    expect(paraxial.eflMm).toBeCloseTo(efl, 9);
    expect(paraxial.deltaMm).toBeCloseTo(R, 9);
    expect(paraxial.flipHeightMm).toBeCloseTo(efl - R, 9);
    expect(paraxial.flipHeightMm).toBeLessThan(0.5 * efl);

    const near = makeParams({ ...spec, heightMm: 0.5 * paraxial.flipHeightMm });
    const far = makeParams({ ...spec, heightMm: 3 * paraxial.flipHeightMm });
    expect(deriveOptics(near, paraxial).inverted).toBe(false);
    const farOptics = deriveOptics(far, paraxial);
    expect(farOptics.inverted).toBe(true);

    const lut = buildLut(far);
    for (const a of [...lut.offsetMm, ...lut.slope, ...lut.transmission, lut.pathMm, lut.frontSlope]) {
      expect(a.every(Number.isFinite)).toBe(true);
    }
    // The source point near the axis is on the far side of it.
    expect(lutCenterMagnification(lut, far.placement.heightMm)).toBeLessThan(0);
    expect(lutCenterMagnification(lut, far.placement.heightMm) / farOptics.magnification).toBeCloseTo(1, 4);
    // Rays at the rim enter at grazing incidence: nothing gets through, and they're flagged.
    expect(lut.transmission[1][lut.n - 1]).toBe(0);
    expect(lut.tir[lut.n - 1]).toBe(1);
  });

  it('flat slab: zero power, magnification 1, neutral caustic', () => {
    const params = makeParams({
      diameterMm: 40,
      front: Infinity,
      back: Infinity,
      edgeThicknessMm: 5,
      heightMm: 12,
    });
    const paraxial = computeParaxial(params);
    const optics = deriveOptics(params, paraxial);
    expect(paraxial.eflMm).toBe(Number.POSITIVE_INFINITY);
    expect(optics).toMatchObject({
      magnification: 1,
      inverted: false,
      diopters: 0,
      causticGain: 1,
      causticRadiusMm: 20,
    });
    expect(optics.flipHeightMm).toBe(Number.POSITIVE_INFINITY);
    expect(optics.centerThicknessMm).toBe(5);
  });

  it('caustic: radius R·|1 − h_pp/f| (≥ 0.26 mm), gain 1/(1 − h_pp/f)² clamped to 50', () => {
    const spec = { diameterMm: 63, front: 100, back: 100, edgeThicknessMm: 2 };
    const paraxial = computeParaxial(makeParams(spec));
    const f = paraxial.eflMm;
    const at = (hpp: number) =>
      deriveOptics(makeParams({ ...spec, heightMm: hpp - paraxial.deltaMm }), paraxial);
    const half = at(0.5 * f);
    expect(half.causticRadiusMm).toBeCloseTo(31.5 * 0.5, 9);
    expect(half.causticGain).toBeCloseTo(4, 9);
    expect(half.magnification).toBeCloseTo(2, 9);
    const focus = at(f);
    expect(focus.causticRadiusMm).toBe(0.26);
    expect(focus.causticGain).toBe(50);
  });
});
