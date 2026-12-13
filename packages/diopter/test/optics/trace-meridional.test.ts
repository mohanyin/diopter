import { describe, expect, it } from 'vitest';
import { traceMeridional } from '../../src/optics/trace-meridional';
import { makeParams } from './params';

describe('traceMeridional', () => {
  it('returns the lens outline and a fan of rays per channel down to the page', () => {
    const params = makeParams({ diameterMm: 63, front: 100, back: 100, edgeThicknessMm: 2, heightMm: 30 });
    const { profile, rays } = traceMeridional(params, { rays: 8 });
    expect(profile[0]).toMatchObject({ r: 0, zBack: 0 });
    expect(profile.at(-1)!.r).toBe(31.5);
    expect(profile.at(-1)!.zFront - profile.at(-1)!.zBack).toBeCloseTo(2, 9);
    for (let i = 1; i < profile.length; i++) expect(profile[i]!.r).toBeGreaterThan(profile[i - 1]!.r);

    expect(rays).toHaveLength(24);
    expect(rays.filter((r) => r.channel === 2)).toHaveLength(8);
    for (const ray of rays) {
      expect(ray.points.flat().every(Number.isFinite)).toBe(true);
      const [x] = ray.points[0]!;
      const end = ray.points.at(-1)!;
      expect(end[1]).toBe(-30);
      // A magnifier below its flip height pulls the page point toward the axis, on the same side.
      expect(Math.sign(end[0])).toBe(Math.sign(x));
      expect(Math.abs(end[0])).toBeLessThan(Math.abs(x));
    }
  });

  it('shows Fresnel risers as two points at the same radius, and handles the marble', () => {
    const fresnel = traceMeridional(
      makeParams({ diameterMm: 40, front: 60, back: Infinity, frontPitchMm: 2, edgeThicknessMm: 1 }),
      { rays: 5 },
    );
    const at4 = fresnel.profile.filter((p) => Math.abs(p.r - 4) < 1e-6);
    expect(at4).toHaveLength(2);
    expect(at4[1]!.zFront).toBeGreaterThan(at4[0]!.zFront);

    const marble = traceMeridional(makeParams({ diameterMm: 20, front: 10, back: 10, edgeThicknessMm: 0 }), {
      rays: 15,
    });
    for (const ray of marble.rays) expect(ray.points.flat().every(Number.isFinite)).toBe(true);
  });
});
