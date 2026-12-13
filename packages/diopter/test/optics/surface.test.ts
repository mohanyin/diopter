import { describe, expect, it } from 'vitest';
import { buildProfile, sag, surfaceSlope, surfaceZ } from '../../src/optics/surface';
import { makeParams } from './params';

const geometry = (spec: Parameters<typeof makeParams>[0]) => makeParams(spec).geometry;

describe('buildProfile', () => {
  it('biconvex: centre thickness = edge + both sags, lowest point at the back vertex', () => {
    const p = buildProfile(geometry({ diameterMm: 63, front: 100, back: 150, edgeThicknessMm: 2 }));
    expect(p.centerThicknessMm).toBeCloseTo(2 + sag(31.5, 1 / 100) + sag(31.5, 1 / 150), 12);
    expect(p.lowestRMm).toBe(0);
    expect(surfaceZ(p.back, 0)).toBeCloseTo(0, 12);
    expect(surfaceZ(p.front, 31.5) - surfaceZ(p.back, 31.5)).toBeCloseTo(2, 12);
    expect(p.topZMm).toBeCloseTo(p.centerThicknessMm, 12);
  });

  it('meniscus: the lowest point is the rim', () => {
    const p = buildProfile(geometry({ diameterMm: 30, front: 30, back: -60, edgeThicknessMm: 2 }));
    expect(p.lowestRMm).toBe(15);
    expect(surfaceZ(p.back, 15)).toBeCloseTo(0, 12);
    expect(surfaceZ(p.back, 0)).toBeCloseTo(sag(15, 1 / 60), 12);
    expect(p.centerThicknessMm).toBeCloseTo(2 + sag(15, 1 / 30) - sag(15, 1 / 60), 12);
  });

  it('sphere: front = back = D/2 with zero edge thickness is a circle', () => {
    const p = buildProfile(geometry({ diameterMm: 20, front: 10, back: 10, edgeThicknessMm: 0 }));
    expect(p.centerThicknessMm).toBeCloseTo(20, 12);
    for (const r of [0, 3, 7, 9.9, 10]) {
      const h = Math.sqrt(100 - r * r);
      expect(surfaceZ(p.front, r)).toBeCloseTo(10 + h, 9);
      expect(surfaceZ(p.back, r)).toBeCloseTo(10 - h, 9);
    }
    expect(p.rim.z1 - p.rim.z0).toBeCloseTo(0, 12);
  });

  it('clamps |radius| to at least D/2', () => {
    const p = buildProfile(
      geometry({ diameterMm: 40, front: 5, back: Number.POSITIVE_INFINITY, edgeThicknessMm: 1 }),
    );
    expect(p.front.curvature).toBeCloseTo(1 / 20, 15);
    expect(Number.isFinite(p.centerThicknessMm)).toBe(true);
  });

  it('round edge: the fillet is tangent to the face and meets the rim wall vertically', () => {
    const rho = 3;
    const p = buildProfile(
      geometry({
        diameterMm: 60,
        front: 120,
        back: 90,
        edgeThicknessMm: 6,
        edge: { type: 'round', radiusMm: rho },
      }),
    );
    expect(p.edgeSizeMm).toBe(rho);
    for (const [s, c] of [
      [p.front, 1 / 120],
      [p.back, 1 / 90],
    ] as const) {
      const rt = (30 - rho) / (1 - rho * c);
      const e = 1e-7;
      expect(surfaceZ(s, rt + e)).toBeCloseTo(surfaceZ(s, rt - e), 6);
      expect(surfaceSlope(s, rt + e)).toBeCloseTo(surfaceSlope(s, rt - e), 5);
      expect(Math.abs(surfaceSlope(s, 30))).toBeGreaterThan(1e6);
    }
    expect(surfaceZ(p.front, 30)).toBeCloseTo(p.rim.z1, 9);
    expect(surfaceZ(p.back, 30)).toBeCloseTo(p.rim.z0, 9);
    expect(p.rim.z1).toBeGreaterThan(p.rim.z0);
  });

  it('round edge: the radius shrinks until both fillets fit (flat faces: ρ ≤ edge/2)', () => {
    const p = buildProfile(
      geometry({
        diameterMm: 40,
        front: Infinity,
        back: Infinity,
        edgeThicknessMm: 4,
        edge: { type: 'round', radiusMm: 10 },
      }),
    );
    expect(p.edgeSizeMm).toBeCloseTo(2, 9);
    expect(p.rim.z1 - p.rim.z0).toBeCloseTo(0, 9);
  });

  it('bevel: a chamfer at angleDeg below the lens plane on the front edge', () => {
    const p = buildProfile(
      geometry({
        diameterMm: 50,
        front: 80,
        back: 80,
        edgeThicknessMm: 3,
        edge: { type: 'bevel', widthMm: 2, angleDeg: 30 },
      }),
    );
    expect(surfaceSlope(p.front, 24.5)).toBeCloseTo(-Math.tan(Math.PI / 6), 12);
    expect(surfaceZ(p.front, 25)).toBeCloseTo(p.rim.z1, 12);
    // Wall = edge thickness + the face's rise from the rim to the chamfer start − the chamfer's drop.
    expect(p.rim.z1 - p.rim.z0).toBeCloseTo(
      3 + (sag(25, 1 / 80) - sag(23, 1 / 80)) - 2 * Math.tan(Math.PI / 6),
      9,
    );
  });

  it('Fresnel rings: the sag restarts at every ring and keeps the parent slope', () => {
    const c = 1 / 60;
    const p = buildProfile(
      geometry({ diameterMm: 40, front: 60, back: Infinity, frontPitchMm: 1, edgeThicknessMm: 1 }),
    );
    expect(p.front.rings).toEqual(Array.from({ length: 19 }, (_, k) => k + 1));
    // Each ring starts at the same height (the rim ring is the parent through the rim point).
    const top = surfaceZ(p.front, 19);
    for (let k = 0; k < 20; k++) expect(surfaceZ(p.front, k)).toBeCloseTo(top, 12);
    for (const r of [0.3, 4.5, 12.25, 19.9]) {
      const k = Math.floor(r);
      expect(surfaceZ(p.front, r)).toBeCloseTo(top - (sag(r, c) - sag(k, c)), 12);
      expect(surfaceSlope(p.front, r)).toBeCloseTo(-(c * r) / Math.sqrt(1 - c * c * r * r), 12);
    }
    expect(p.centerThicknessMm).toBeCloseTo(1 + sag(20, c) - sag(19, c), 12);
  });
});
