import { describe, expect, it } from 'vitest';
import type { ResolvedParams } from '../../src/internal';
import { srgbToLinear } from '../../src/params/color';
import { environments, materials, presets } from '../../src/params/presets';
import { centerThicknessMm, resolveParams, sagMm } from '../../src/params/resolve';
import type { ParamIssue, ParamsInput } from '../../src/types';

/** Resolves runtime input that the types would reject (URLs, JSON, JS callers). */
const resolveLoose = (input: unknown): { params: ResolvedParams; issues: ParamIssue[] } =>
  resolveParams(input as ParamsInput);

const paths = (issues: ParamIssue[]): string[] => issues.map((i) => i.path);
const ALL_LAYERS = { refraction: true, tint: true, shadow: true, reflections: true };

describe('defaults', () => {
  it('resolves an empty input to the reading glass, high quality, auto mode', () => {
    const { params, issues } = resolveParams({});
    expect(issues).toEqual([]);
    expect(params.geometry.diameterMm).toBe(63);
    expect(params.geometry.front.radiusMm).toBe(130);
    expect(params.material.ior).toBe(1.517);
    expect(params.rendering).toEqual({ quality: 'high', mode: 'auto', layers: ALL_LAYERS });
    expect(params.wear).toEqual({ scratches: 0, dust: 0 });
    expect(params.environment.lights).toHaveLength(environments.studio.lights.length);
  });

  it('tolerates a missing input object at runtime', () => {
    expect(resolveLoose(undefined).issues).toEqual([]);
  });

  it('does not mutate the built-in data', () => {
    const before = JSON.stringify({ presets, materials, environments });
    resolveParams({ geometry: { diameter: 1, front: { radius: 1 } }, material: { ior: 9 } });
    expect(JSON.stringify({ presets, materials, environments })).toBe(before);
  });
});

describe('names resolve first', () => {
  it('resolves preset, material and environment names', () => {
    const { params, issues } = resolveParams({
      preset: 'glass-marble',
      material: 'water',
      environment: 'ring-light',
    });
    expect(issues).toEqual([]);
    expect(params.geometry.diameterMm).toBe(25);
    expect(params.material.ior).toBe(1.333);
    expect(params.environment.lights).toHaveLength(1);
    expect(params.environment.lights[0]?.shape).toBe('ring');
    expect(params.environment.room.ceiling).toBe(environments['ring-light'].room.ceiling);
  });

  it('a material name replaces the whole material (the preset tint does not leak)', () => {
    const { params } = resolveParams({ preset: 'reading-glass', material: 'water' });
    expect(params.material.absorptionPerMm).toEqual([0, 0, 0]);
  });

  it('accepts a custom Preset object', () => {
    const { params, issues } = resolveParams({
      preset: { ...presets['water-droplet'], material: { ior: 1.4, abbe: 50 }, environment: 'desk-lamp' },
    });
    expect(issues).toEqual([]);
    expect(params.geometry.diameterMm).toBe(10);
    expect(params.material).toEqual({ ior: 1.4, abbe: 50, absorptionPerMm: [0, 0, 0] });
    expect(params.environment.lights[0]?.shape).toBe('bulb');
  });

  it('unknown names fall back with an issue', () => {
    const { params, issues } = resolveLoose({
      preset: 'magic-lens',
      material: 'unobtainium',
      environment: 'moon',
    });
    expect(paths(issues)).toEqual(['preset', 'material', 'environment']);
    expect(issues[0]?.message).toContain('magic-lens');
    expect(params.geometry.diameterMm).toBe(63);
    expect(params.material.ior).toBe(1.517);
    expect(params.environment.lights).toHaveLength(environments.studio.lights.length);
  });

  it('an unknown override name keeps the preset’s value', () => {
    const { params, issues } = resolveLoose({ preset: 'water-droplet', material: 'unobtainium' });
    expect(paths(issues)).toEqual(['material']);
    expect(params.material.ior).toBe(1.333);
  });

  it('ignores prototype keys as names', () => {
    const { issues } = resolveLoose({
      preset: 'toString',
      material: 'constructor',
      environment: '__proto__',
    });
    expect(paths(issues)).toEqual(['preset', 'material', 'environment']);
  });
});

describe('objects merge field by field', () => {
  it('a nested surface override keeps the other fields', () => {
    const { params, issues } = resolveParams({
      preset: 'fresnel-sheet',
      geometry: { front: { radius: 80 } },
    });
    expect(issues).toEqual([]);
    expect(params.geometry.front).toEqual({ radiusMm: 80, fresnelPitchMm: 0.5 });
    expect(params.geometry.back.radiusMm).toBe(Number.POSITIVE_INFINITY);

    const pitch = resolveParams({
      preset: 'fresnel-sheet',
      geometry: { front: { fresnel: { pitch: '1mm' } } },
    });
    expect(pitch.params.geometry.front).toEqual({ radiusMm: 120, fresnelPitchMm: 1 });
  });

  it('null removes an optional object at runtime', () => {
    const { params, issues } = resolveLoose({
      preset: 'fresnel-sheet',
      geometry: { front: { fresnel: null } },
    });
    expect(issues).toEqual([]);
    expect(params.geometry.front.fresnelPitchMm).toBeNull();
    expect(resolveLoose({ material: { absorption: null } }).params.material.absorptionPerMm).toEqual([
      0, 0, 0,
    ]);
  });

  it('a material object merges over the preset material', () => {
    const base = resolveParams({}).params.material;
    const { params } = resolveParams({ material: { ior: 1.6 } });
    expect(params.material).toEqual({ ...base, ior: 1.6 });
  });

  it('absorption merges field by field', () => {
    const base = resolveParams({}).params.material.absorptionPerMm;
    const { params } = resolveLoose({ material: { absorption: { density: 2 } } });
    params.material.absorptionPerMm.forEach((a, i) => {
      expect(a).toBeCloseTo(2 * (base[i] ?? Number.NaN), 12);
    });
  });

  it('the room merges field by field', () => {
    const { params } = resolveParams({ environment: { room: { ceiling: 1 } } });
    expect(params.environment.room).toEqual({ ...environments.studio.room, ceiling: 1 });
    expect(params.environment.lights).toHaveLength(environments.studio.lights.length);
  });

  it('placement and rendering merge', () => {
    const { params } = resolveParams({
      preset: 'glass-marble',
      placement: { height: '1in' },
      rendering: { quality: 'low' },
    });
    expect(params.placement.heightMm).toBeCloseTo(25.4, 12);
    expect(params.rendering).toEqual({ quality: 'low', mode: 'auto', layers: ALL_LAYERS });
  });

  it('layers merge field by field; non-booleans are reported and stay on', () => {
    const { params, issues } = resolveLoose({ rendering: { layers: { shadow: false, tint: 'no' } } });
    expect(params.rendering.layers).toEqual({ ...ALL_LAYERS, shadow: false });
    expect(paths(issues)).toEqual(['rendering.layers.tint']);
    expect(resolveLoose({ rendering: { layers: 1 } }).issues.map((i) => i.path)).toEqual([
      'rendering.layers',
    ]);
  });

  it('wear merges over the preset’s, falls back to pristine (not the default preset’s), and clamps to 0…1', () => {
    const worn = { ...presets['glass-marble'], wear: { scratches: 0.4, dust: 0.2 } };
    expect(resolveParams({ preset: worn, wear: { dust: 0.5 } }).params.wear).toEqual({
      scratches: 0.4,
      dust: 0.5,
    });
    expect(resolveParams({ preset: presets['glass-marble'] }).params.wear).toEqual({ scratches: 0, dust: 0 });
    const { params, issues } = resolveLoose({ wear: { scratches: 2, dust: 'lots' } });
    expect(params.wear).toEqual({ scratches: 1, dust: 0 });
    expect(paths(issues)).toEqual(['wear.scratches', 'wear.dust']);
  });
});

describe('unions and arrays replace', () => {
  it('an edge override replaces the edge whole', () => {
    const { params, issues } = resolveParams({
      geometry: { edge: { type: 'bevel', width: 2, angleDeg: 45 } },
    });
    expect(issues).toEqual([]);
    expect(params.geometry.edge).toEqual({ type: 'bevel', widthMm: 2, angleDeg: 45 });

    const square = resolveParams({ geometry: { edge: { type: 'square' } } });
    expect(square.params.geometry.edge).toEqual({ type: 'square' });
  });

  it('a half-specified edge is rejected whole, not merged', () => {
    const { params, issues } = resolveLoose({ geometry: { edge: { radius: 1 } } });
    expect(paths(issues)).toEqual(['geometry.edge']);
    expect(params.geometry.edge).toEqual({ type: 'round', radiusMm: 3 });
  });

  it('lights replace the preset’s lights', () => {
    const { params, issues } = resolveParams({
      environment: {
        lights: [
          { type: 'directional', azimuthDeg: 90, elevationDeg: 45, sizeDeg: 5, shape: 'bulb', intensity: 2 },
        ],
      },
    });
    expect(issues).toEqual([]);
    expect(params.environment.lights).toHaveLength(1);
    expect(params.environment.lights[0]).toMatchObject({
      shape: 'bulb',
      azimuthDeg: 90,
      radiance: [2, 2, 2],
    });
    expect(params.environment.room).toEqual(environments.studio.room);

    expect(resolveParams({ environment: { lights: [] } }).params.environment.lights).toEqual([]);
  });
});

describe('lights', () => {
  it('directional: colour × intensity → linear radiance, positional fields zero', () => {
    const { params } = resolveParams({
      environment: {
        lights: [
          {
            type: 'directional',
            azimuthDeg: -40,
            elevationDeg: 60,
            sizeDeg: 10,
            shape: 'softbox',
            intensity: 4,
            color: '#808080',
          },
        ],
      },
    });
    const g = srgbToLinear(128 / 255) * 4;
    expect(params.environment.lights[0]).toEqual({
      type: 'directional',
      shape: 'softbox',
      radiance: [g, g, g],
      azimuthDeg: 320,
      elevationDeg: 60,
      sizeDeg: 10,
      x: 0,
      y: 0,
      relativeX: false,
      relativeY: false,
      heightMm: 0,
      sizeMm: 0,
    });
  });

  it('positional: percentages become fractions, lengths become mm, directional fields zero', () => {
    const { params, issues } = resolveParams({
      environment: {
        lights: [
          {
            type: 'positional',
            x: '25%',
            y: 300,
            height: '1in',
            size: 40,
            shape: 'ring',
            intensity: 10,
            color: '#fff',
          },
        ],
      },
    });
    expect(issues).toEqual([]);
    expect(params.environment.lights[0]).toEqual({
      type: 'positional',
      shape: 'ring',
      radiance: [10, 10, 10],
      azimuthDeg: 0,
      elevationDeg: 0,
      sizeDeg: 0,
      x: 0.25,
      y: 300,
      relativeX: true,
      relativeY: false,
      heightMm: 25.4,
      sizeMm: 40,
    });
  });

  it('reports bad lights: unknown type dropped, bad colour → white, negative intensity → 0', () => {
    const { params, issues } = resolveLoose({
      environment: {
        lights: [
          { type: 'laser' },
          {
            type: 'directional',
            azimuthDeg: 0,
            elevationDeg: 120,
            sizeDeg: 5,
            shape: 'blob',
            intensity: -1,
            color: 'teal',
          },
          { type: 'positional', x: 'left', y: '10%', height: 100, size: 10, shape: 'bulb', intensity: 1 },
        ],
      },
    });
    expect(paths(issues)).toEqual([
      'environment.lights[0]',
      'environment.lights[1].shape',
      'environment.lights[1].intensity',
      'environment.lights[1].color',
      'environment.lights[1].elevationDeg',
      'environment.lights[2].x',
    ]);
    expect(params.environment.lights).toHaveLength(2);
    expect(params.environment.lights[0]).toMatchObject({
      shape: 'softbox',
      radiance: [0, 0, 0],
      elevationDeg: 90,
    });
    expect(params.environment.lights[1]).toMatchObject({ x: 0.5, relativeX: true, y: 0.1, relativeY: true });
  });
  it('rejects a percentage that overflows to Infinity', () => {
    const { params, issues } = resolveLoose({
      environment: {
        lights: [
          { type: 'positional', x: '1e999%', y: 0, height: 100, size: 10, shape: 'bulb', intensity: 1 },
        ],
      },
    });
    expect(paths(issues)).toEqual(['environment.lights[0].x']);
    expect(params.environment.lights[0]).toMatchObject({ x: 0.5, relativeX: true });
  });
});

describe('absorption', () => {
  it('T = exp(−α·10 mm) equals the colour’s linear value', () => {
    const { params } = resolveParams({ material: { absorption: { color: 'rgb(200 220 240)', density: 1 } } });
    const alpha = params.material.absorptionPerMm;
    [200, 220, 240].forEach((c, i) => {
      expect(Math.exp(-(alpha[i] ?? Number.NaN) * 10)).toBeCloseTo(srgbToLinear(c / 255), 12);
    });
  });

  it('density multiplies α; density 0 and white are clear', () => {
    const one = resolveParams({ material: { absorption: { color: '#c0d0e0', density: 1 } } }).params;
    const three = resolveParams({ material: { absorption: { color: '#c0d0e0', density: 3 } } }).params;
    three.material.absorptionPerMm.forEach((a, i) => {
      expect(a).toBeCloseTo(3 * (one.material.absorptionPerMm[i] ?? Number.NaN), 12);
    });
    expect(
      resolveParams({ material: { absorption: { color: '#c0d0e0', density: 0 } } }).params.material
        .absorptionPerMm,
    ).toEqual([0, 0, 0]);
    expect(
      resolveParams({ material: { absorption: { color: '#fff', density: 5 } } }).params.material
        .absorptionPerMm,
    ).toEqual([0, 0, 0]);
  });

  it('black stays finite', () => {
    const { params } = resolveParams({ material: { absorption: { color: '#000', density: 1 } } });
    for (const a of params.material.absorptionPerMm) {
      expect(Number.isFinite(a)).toBe(true);
      expect(a).toBeGreaterThan(0.5);
    }
  });

  it('an unparseable colour is reported and leaves the glass clear', () => {
    const { params, issues } = resolveParams({ material: { absorption: { color: 'greenish', density: 1 } } });
    // The override is rejected, so the preset's (BK7) colour is used.
    expect(paths(issues)).toEqual(['material.absorption.color']);
    expect(params.material.absorptionPerMm).toEqual(resolveParams({}).params.material.absorptionPerMm);

    const clear = resolveParams({ material: 'water' });
    const bad = resolveParams({
      preset: {
        ...presets['water-droplet'],
        material: { ior: 1.3, abbe: 50, absorption: { color: '??', density: 1 } },
      },
    });
    expect(paths(bad.issues)).toEqual(['material.absorption.color']);
    expect(bad.params.material.absorptionPerMm).toEqual(clear.params.material.absorptionPerMm);
  });
});

describe('clamping', () => {
  type Case = [
    name: string,
    input: unknown,
    path: string,
    read: (p: ResolvedParams) => unknown,
    expected: unknown,
  ];
  const cases: Case[] = [
    ['ior low', { material: { ior: 0.5 } }, 'material.ior', (p) => p.material.ior, 1],
    ['ior high', { material: { ior: 4 } }, 'material.ior', (p) => p.material.ior, 3],
    ['abbe low', { material: { abbe: 1 } }, 'material.abbe', (p) => p.material.abbe, 5],
    ['abbe high', { material: { abbe: 1e4 } }, 'material.abbe', (p) => p.material.abbe, 200],
    [
      'diameter low',
      { geometry: { diameter: 1, edge: { type: 'square' } } },
      'geometry.diameter',
      (p) => p.geometry.diameterMm,
      2,
    ],
    [
      'diameter, unknown unit',
      { geometry: { diameter: '2m' } },
      'geometry.diameter',
      (p) => p.geometry.diameterMm,
      63,
    ],
    [
      'diameter high',
      { geometry: { diameter: 5000, front: { radius: 'flat' }, back: { radius: 'flat' } } },
      'geometry.diameter',
      (p) => p.geometry.diameterMm,
      1000,
    ],
    [
      'front radius',
      { geometry: { diameter: 70, front: { radius: 20 } } },
      'geometry.front.radius',
      (p) => p.geometry.front.radiusMm,
      35,
    ],
    [
      'back radius (concave)',
      { geometry: { back: { radius: -10 }, edgeThickness: 40 } },
      'geometry.back.radius',
      (p) => p.geometry.back.radiusMm,
      -31.5,
    ],
    [
      'radius 0',
      { geometry: { front: { radius: 0 } } },
      'geometry.front.radius',
      (p) => p.geometry.front.radiusMm,
      31.5,
    ],
    [
      'edge thickness',
      { geometry: { edgeThickness: -1, edge: { type: 'square' } } },
      'geometry.edgeThickness',
      (p) => p.geometry.edgeThicknessMm,
      0,
    ],
    ['height', { placement: { height: -5 } }, 'placement.height', (p) => p.placement.heightMm, 0],
    [
      'round edge > edge/2',
      { geometry: { edge: { type: 'round', radius: 5 } } },
      'geometry.edge.radius',
      (p) => p.geometry.edge,
      { type: 'round', radiusMm: 3 },
    ],
    [
      'round edge > D/4',
      { geometry: { diameter: 20, edgeThickness: 20, edge: { type: 'round', radius: 8 } } },
      'geometry.edge.radius',
      (p) => p.geometry.edge,
      { type: 'round', radiusMm: 5 },
    ],
    [
      'round edge < 0',
      { geometry: { edge: { type: 'round', radius: -1 } } },
      'geometry.edge.radius',
      (p) => p.geometry.edge,
      { type: 'round', radiusMm: 0 },
    ],
    [
      'bevel width',
      { geometry: { edge: { type: 'bevel', width: 20, angleDeg: 45 } } },
      'geometry.edge.width',
      (p) => p.geometry.edge,
      { type: 'bevel', widthMm: 15.75, angleDeg: 45 },
    ],
    [
      'fresnel pitch',
      { geometry: { front: { fresnel: { pitch: 0.01 } } } },
      'geometry.front.fresnel.pitch',
      (p) => p.geometry.front.fresnelPitchMm,
      0.1,
    ],
    ['quality', { rendering: { quality: 'ultra' } }, 'rendering.quality', (p) => p.rendering.quality, 'high'],
    ['mode', { rendering: { mode: 'webgl' } }, 'rendering.mode', (p) => p.rendering.mode, 'auto'],
    [
      'invalid length',
      { preset: 'glass-marble', placement: { height: '3 furlongs' } },
      'placement.height',
      (p) => p.placement.heightMm,
      15,
    ],
    ['invalid number', { material: { ior: 'high' } }, 'material.ior', (p) => p.material.ior, 1.517],
    [
      'absorption density',
      { material: { absorption: { color: '#eee', density: -1 } } },
      'material.absorption.density',
      (p) => p.material.absorptionPerMm,
      [0, 0, 0],
    ],
    [
      'room',
      { environment: { room: { walls: -1 } } },
      'environment.room.walls',
      (p) => p.environment.room.walls,
      0,
    ],
  ];

  it.each(cases)('%s', (_name, input, path, read, expected) => {
    const { params, issues } = resolveLoose(input);
    expect(paths(issues)).toEqual([path]);
    expect(read(params)).toEqual(expected);
  });

  it('reports the clamped value and the rule (the plan’s radius example)', () => {
    const { issues } = resolveParams({ geometry: { diameter: 70, front: { radius: 20 } } });
    expect(issues[0]).toEqual({
      path: 'geometry.front.radius',
      message: '20 clamped to 35 (|radius| ≥ diameter/2)',
    });
    const concave = resolveParams({ geometry: { back: { radius: -10 }, edgeThickness: 40 } });
    expect(concave.issues[0]?.message).toContain('clamped to -31.5');
    expect(resolveParams({ material: { ior: 4 } }).issues[0]?.message).toContain('clamped to 3');
  });

  it('accepts a radius of exactly D/2 (a hemisphere) without an issue', () => {
    expect(resolveParams({ preset: 'glass-marble' }).issues).toEqual([]);
  });

  it('raises the edge when the centre would be ≤ 0 thick', () => {
    const { params, issues } = resolveParams({
      geometry: { front: { radius: -50 }, back: { radius: -50 }, edgeThickness: 1, edge: { type: 'square' } },
    });
    expect(paths(issues)).toEqual(['geometry.edgeThickness']);
    expect(centerThicknessMm(params.geometry)).toBeCloseTo(0.1, 9);
    expect(params.geometry.edgeThicknessMm).toBeGreaterThan(1);
  });

  it('caps a round edge at D/4 when the edge has no thickness', () => {
    const { params, issues } = resolveParams({
      preset: 'glass-marble',
      geometry: { edge: { type: 'round', radius: 10 } },
    });
    expect(paths(issues)).toEqual(['geometry.edge.radius']);
    expect(params.geometry.edge).toEqual({ type: 'round', radiusMm: 6.25 });
  });

  it('reports non-object groups', () => {
    const { params, issues } = resolveLoose({ geometry: 5, placement: 'high', rendering: [] });
    expect(paths(issues)).toEqual(['geometry', 'placement', 'rendering']);
    expect(params.geometry.diameterMm).toBe(63);
  });
});

describe('centerThickness', () => {
  const ct = (p: ResolvedParams): number => centerThicknessMm(p.geometry);

  it('scales both curvatures by one factor to hit the target', () => {
    const base = resolveParams({ preset: 'jewelers-loupe', geometry: { back: { radius: 60 } } }).params;
    const { params, issues } = resolveParams({
      preset: 'jewelers-loupe',
      geometry: { back: { radius: 60 }, centerThickness: 4 },
    });
    expect(issues).toEqual([]);
    expect(ct(params)).toBeCloseTo(4, 9);
    // Same factor on both: the ratio of curvatures is preserved.
    const ratio = (p: ResolvedParams): number => p.geometry.back.radiusMm / p.geometry.front.radiusMm;
    expect(ratio(params)).toBeCloseTo(ratio(base), 9);
    expect(params.geometry.front.radiusMm).toBeGreaterThan(base.geometry.front.radiusMm);
    expect(params.geometry.edgeThicknessMm).toBe(base.geometry.edgeThicknessMm);
  });

  it('accepts CSS lengths and thicker targets', () => {
    const { params, issues } = resolveParams({ geometry: { centerThickness: '0.75in' } });
    expect(issues).toEqual([]);
    expect(ct(params)).toBeCloseTo(19.05, 9);
    expect(params.geometry.front.radiusMm).toBeLessThan(130);
  });

  it('works for a plano-convex lens and keeps the flat side flat', () => {
    const { params, issues } = resolveParams({ preset: 'water-droplet', geometry: { centerThickness: 2 } });
    expect(issues).toEqual([]);
    expect(ct(params)).toBeCloseTo(2, 9);
    expect(params.geometry.back.radiusMm).toBe(Number.POSITIVE_INFINITY);
    expect(params.geometry.front.radiusMm).toBeCloseTo((25 + 4) / 4, 9); // R = (a² + t²) / 2t
  });

  it('reports a target thinner than the edge and flattens the surfaces (closest reachable)', () => {
    const { params, issues } = resolveParams({ geometry: { centerThickness: 3 } });
    expect(paths(issues)).toEqual(['geometry.centerThickness']);
    expect(issues[0]?.message).toContain('unreachable');
    expect(ct(params)).toBeCloseTo(6, 9);
    expect(params.geometry.front.radiusMm).toBe(Number.POSITIVE_INFINITY);
  });

  it('reports a target beyond a hemisphere and stops there', () => {
    const { params, issues } = resolveParams({ geometry: { centerThickness: 200 } });
    expect(paths(issues)).toEqual(['geometry.centerThickness']);
    expect(params.geometry.front.radiusMm).toBeCloseTo(31.5, 9);
    expect(ct(params)).toBeCloseTo(6 + 31.5 * 2, 6);
  });

  it('reports flat surfaces and non-positive targets', () => {
    const flat = resolveParams({
      geometry: { front: { radius: 'flat' }, back: { radius: 'flat' }, centerThickness: 8 },
    });
    expect(paths(flat.issues)).toEqual(['geometry.centerThickness']);
    expect(ct(flat.params)).toBe(6);

    const zero = resolveParams({ geometry: { centerThickness: 0 } });
    expect(paths(zero.issues)).toEqual(['geometry.centerThickness']);
    expect(zero.params.geometry.front.radiusMm).toBe(130);
  });

  it('can be removed with null at runtime', () => {
    const preset = {
      ...presets['reading-glass'],
      geometry: { ...presets['reading-glass'].geometry, centerThickness: 10 },
    };
    expect(ct(resolveParams({ preset }).params)).toBeCloseTo(10, 9);
    expect(resolveLoose({ preset, geometry: { centerThickness: null } }).params.geometry.front.radiusMm).toBe(
      130,
    );
  });
});

describe('sagMm', () => {
  it('follows R − sign(R)·√(R² − r²) and is 0 when flat', () => {
    expect(sagMm(100, 31.5)).toBeCloseTo(100 - Math.sqrt(100 ** 2 - 31.5 ** 2), 12);
    expect(sagMm(-100, 31.5)).toBeCloseTo(-(100 - Math.sqrt(100 ** 2 - 31.5 ** 2)), 12);
    expect(sagMm(12.5, 12.5)).toBeCloseTo(12.5, 12);
    expect(sagMm(Number.POSITIVE_INFINITY, 10)).toBe(0);
  });

  it('collapses Fresnel rings: the centre thickness ignores the parent sag', () => {
    const { params } = resolveParams({ preset: 'fresnel-sheet' });
    expect(centerThicknessMm(params.geometry)).toBeCloseTo(1.5, 9);
  });
});
