import { describe, expect, it } from 'vitest';
import type { ResolvedParams } from '../../src/internal';
import { environments, materials, presets } from '../../src/params/presets';
import { centerThicknessMm, resolveParams } from '../../src/params/resolve';
import type { PresetName } from '../../src/types';

const presetNames = Object.keys(presets) as PresetName[];

/**
 * Thin-lens estimate (lensmaker, no thickness term), object distance measured from the lens's mid-plane.
 * A sanity check on the preset numbers only; the real tracer and the ABCD matrix live in src/optics.
 */
function thinLens(p: ResolvedParams): { f: number; m: number } {
  const c = (r: number): number => (Number.isFinite(r) ? 1 / r : 0);
  const { geometry: g } = p;
  const f = 1 / ((p.material.ior - 1) * (c(g.front.radiusMm) + c(g.back.radiusMm)));
  const u = p.placement.heightMm + centerThicknessMm(g) / 2;
  return { f, m: f / (f - u) };
}

describe('presets', () => {
  it.each(presetNames)('%s resolves with zero issues', (name) => {
    expect(resolveParams({ preset: name }).issues).toEqual([]);
  });

  it.each(presetNames)('%s survives a JSON round trip unchanged (CORE-M7)', (name) => {
    const preset = JSON.parse(JSON.stringify(presets[name]));
    expect(resolveParams({ preset })).toEqual(resolveParams({ preset: name }));
  });

  it('every material resolves with zero issues', () => {
    for (const name of Object.keys(materials) as (keyof typeof materials)[]) {
      expect(resolveParams({ material: name }).issues).toEqual([]);
    }
  });

  it('every environment uses directional lights only (DEC-H) and resolves cleanly', () => {
    for (const [name, env] of Object.entries(environments)) {
      expect(env.lights.every((l) => l.type === 'directional')).toBe(true);
      expect(resolveParams({ environment: name as keyof typeof environments }).issues).toEqual([]);
    }
  });

  it('every built-in light is top-down: 80° or more above the horizon', () => {
    for (const [name, env] of Object.entries(environments)) {
      for (const l of env.lights) {
        if (l.type === 'directional') expect(l.elevationDeg, name).toBeGreaterThanOrEqual(80);
      }
    }
  });

  it('bright built-in lights stay clear of the zenith, so flat faces (liquid glass) stay unhazed', () => {
    for (const [name, env] of Object.entries(environments)) {
      for (const l of env.lights) {
        if (l.type !== 'directional' || l.intensity <= 2) continue;
        // A ring's hole may sit overhead: its inner edge (0.8 of its radius) must clear the zenith.
        if (l.shape === 'ring') expect(0.8 * (l.sizeDeg / 2), name).toBeGreaterThan(90 - l.elevationDeg);
        else expect(l.elevationDeg + 0.6 * l.sizeDeg, name).toBeLessThan(90);
      }
    }
  });

  it('materials match the requirements table', () => {
    expect(materials.bk7).toMatchObject({ ior: 1.517, abbe: 64.2 });
    expect(materials.polycarbonate).toMatchObject({ ior: 1.585, abbe: 30 });
    expect(materials.sf11).toMatchObject({ ior: 1.785, abbe: 25.8 });
    expect(materials.achromat.abbe).toBeGreaterThanOrEqual(90);
  });

  it('absorption is faint: ≥ 85% of white survives 10 mm of any built-in material', () => {
    for (const name of Object.keys(materials) as (keyof typeof materials)[]) {
      const { absorptionPerMm } = resolveParams({ material: name }).params.material;
      for (const a of absorptionPerMm) expect(Math.exp(-a * 10)).toBeGreaterThan(0.85);
    }
  });

  it('the marble is a full sphere with a square edge', () => {
    const { geometry } = resolveParams({ preset: 'glass-marble' }).params;
    expect(geometry.front.radiusMm).toBe(geometry.diameterMm / 2);
    expect(geometry.back.radiusMm).toBe(geometry.diameterMm / 2);
    expect(geometry.edgeThicknessMm).toBe(0);
    expect(geometry.edge).toEqual({ type: 'square' });
    expect(centerThicknessMm(geometry)).toBeCloseTo(geometry.diameterMm, 9);
  });

  it('the droplet is plano-convex and rests on the page', () => {
    const { geometry, placement } = resolveParams({ preset: 'water-droplet' }).params;
    expect(geometry.back.radiusMm).toBe(Number.POSITIVE_INFINITY);
    expect(placement.heightMm).toBe(0);
  });

  it('the Fresnel sheet is thin with 0.5 mm rings on the front', () => {
    const { geometry } = resolveParams({ preset: 'fresnel-sheet' }).params;
    expect(geometry.front.fresnelPitchMm).toBe(0.5);
    expect(geometry.back.fresnelPitchMm).toBeNull();
    expect(centerThicknessMm(geometry)).toBeLessThan(3);
  });
});

describe('thin-lens magnification at each preset’s default height', () => {
  const m = (name: PresetName): number => thinLens(resolveParams({ preset: name }).params).m;

  it('reading glass: 1.8–3.5×', () => {
    expect(m('reading-glass')).toBeGreaterThan(1.8);
    expect(m('reading-glass')).toBeLessThan(3.5);
  });

  it('jeweler’s loupe: > 4×', () => {
    expect(m('jewelers-loupe')).toBeGreaterThan(4);
  });

  it('plastic magnifier: 1.8–4×', () => {
    expect(m('plastic-magnifier')).toBeGreaterThan(1.8);
    expect(m('plastic-magnifier')).toBeLessThan(4);
  });

  it('Fresnel sheet: 1.5–3×', () => {
    expect(m('fresnel-sheet')).toBeGreaterThan(1.5);
    expect(m('fresnel-sheet')).toBeLessThan(3);
  });

  it('water droplet: 1.05–1.6×', () => {
    expect(m('water-droplet')).toBeGreaterThan(1.05);
    expect(m('water-droplet')).toBeLessThan(1.6);
  });

  it('glass marble: inverted', () => {
    expect(m('glass-marble')).toBeLessThan(0);
    // Also under thick-lens optics: a ball lens has f = nD / 4(n − 1) with both principal planes at its centre,
    // so it flips once the page is more than f − D/2 below the lowest point.
    const { geometry, material, placement } = resolveParams({ preset: 'glass-marble' }).params;
    const f = (material.ior * geometry.diameterMm) / (4 * (material.ior - 1));
    expect(placement.heightMm).toBeGreaterThan(f - geometry.diameterMm / 2);
  });
});
