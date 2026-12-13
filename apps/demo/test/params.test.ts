import { type PresetName, presets, resolveParams } from '@mohanyin/diopter';
import { describe, expect, it } from 'vitest';
import {
  effective,
  expandPreset,
  fullLayers,
  isEmpty,
  leafPaths,
  type Overrides,
  PRESET_NAMES,
  prune,
  pruneRendering,
  setField,
  toMm,
  toParamsInput,
  toPreset,
} from '../src/lib/params';

const RG = presets['reading-glass'];

/** Override sets that exercise every merge rule: names, null removal, unions, arrays, partial rooms. */
const SAMPLES: [PresetName, Overrides][] = [
  ['reading-glass', {}],
  ['reading-glass', { placement: { height: 40 }, material: { abbe: 30 } }],
  ['reading-glass', { material: 'sf11', geometry: { diameter: 80, edge: { type: 'square' } } }],
  ['reading-glass', { material: { absorption: null }, environment: 'desk-lamp' }],
  ['reading-glass', { material: { absorption: { color: '#88ccaa', density: 1.5 } } }],
  ['fresnel-sheet', { geometry: { front: { fresnel: null } } }],
  ['fresnel-sheet', { geometry: { back: { radius: -200, fresnel: { pitch: 1 } } } }],
  ['glass-marble', { geometry: { centerThickness: 12 }, environment: { room: { ceiling: 2 } } }],
  [
    'jewelers-loupe',
    {
      environment: {
        lights: [
          { type: 'positional', x: '20%', y: 40, height: 300, size: 50, shape: 'bulb', intensity: 80 },
        ],
      },
    },
  ],
  ['liquid-glass', { geometry: { edge: { type: 'bevel', width: 3, angleDeg: 30 }, edgeThickness: '0.5in' } }],
  ['water-droplet', { placement: { height: '2mm' }, material: 'diamond' }],
  ['reading-glass', { wear: { scratches: 0.4 } }],
  ['glass-marble', { wear: { scratches: 0.2, dust: 0.7 }, placement: { height: 10 } }],
];

describe('effective()', () => {
  it('expands every preset to the same resolved params as its name', () => {
    for (const name of PRESET_NAMES) {
      const asObject = resolveParams({ preset: toPreset(expandPreset(name)) }).params;
      expect(asObject, name).toEqual(resolveParams({ preset: name }).params);
    }
  });

  it("mirrors core's merge rules: name + overrides resolves like the merged preset object", () => {
    for (const [base, o] of SAMPLES) {
      const merged = resolveParams({ preset: toPreset(effective(base, o)) });
      const direct = resolveParams({ preset: base, ...o });
      expect(merged.params, JSON.stringify(o)).toEqual(direct.params);
    }
  });

  it('includes the liquid-glass preset', () => {
    expect(PRESET_NAMES).toContain('liquid-glass');
    expect(effective('liquid-glass', {}).geometry.front.radius).toBe(
      presets['liquid-glass'].geometry.front.radius,
    );
  });
});

describe('setField()', () => {
  it("keeps overrides sparse: a preset's own value is not an override", () => {
    const o = setField('reading-glass', {}, 'placement.height', RG.placement.height);
    expect(o).toEqual({});
    expect(setField('reading-glass', {}, 'material', RG.material)).toEqual({});
  });

  it('sets, then resets a field', () => {
    const o = setField('reading-glass', {}, 'placement.height', 40);
    expect(o).toEqual({ placement: { height: 40 } });
    expect(setField('reading-glass', o, 'placement.height', undefined)).toEqual({});
  });

  it('expands a named group before editing one of its fields', () => {
    const named = setField('reading-glass', {}, 'material', 'sf11');
    expect(named).toEqual({ material: 'sf11' });
    const edited = setField('reading-glass', named, 'material.ior', 1.7);
    expect(effective('reading-glass', edited).material).toEqual({
      ior: 1.7,
      abbe: 25.8,
      absorption: { color: '#fefdf9', density: 1 },
    });
  });

  it('replaces union members whole', () => {
    const o = setField('reading-glass', {}, 'geometry.edge', { type: 'bevel', width: 2, angleDeg: 45 });
    expect(effective('reading-glass', o).geometry.edge).toEqual({ type: 'bevel', width: 2, angleDeg: 45 });
  });

  it('removes optional values with null, and drops the null when the preset has none', () => {
    expect(setField('reading-glass', {}, 'material.absorption', null)).toEqual({
      material: { absorption: null },
    });
    expect(setField('reading-glass', {}, 'geometry.front.fresnel', null)).toEqual({});
  });
});

describe('wear', () => {
  it('defaults to pristine and merges field by field', () => {
    expect(expandPreset('reading-glass').wear).toEqual({ scratches: 0, dust: 0 });
    expect(effective('reading-glass', { wear: { dust: 0.5 } }).wear).toEqual({ scratches: 0, dust: 0.5 });
  });

  it('is an override like any other (forks the preset) and prunes back to nothing', () => {
    const o = setField('reading-glass', {}, 'wear.scratches', 0.3);
    expect(o).toEqual({ wear: { scratches: 0.3 } });
    expect(setField('reading-glass', o, 'wear.scratches', 0)).toEqual({});
    expect(leafPaths({ wear: { scratches: 0.3, dust: 0.1 } }).sort()).toEqual([
      'wear.dust',
      'wear.scratches',
    ]);
  });

  it('reaches the lens params', () => {
    const { params } = resolveParams(toParamsInput('reading-glass', { wear: { dust: 0.25 } }, {}));
    expect(params.wear).toEqual({ scratches: 0, dust: 0.25 });
  });
});

describe('rendering options', () => {
  it('keeps only non-default values, and only the layers turned off', () => {
    expect(pruneRendering({ quality: 'high', mode: 'auto', layers: { refraction: true } })).toEqual({});
    expect(pruneRendering({ layers: { refraction: false, tint: true } })).toEqual({
      layers: { refraction: false },
    });
  });

  it('merges layers over all-on', () => {
    expect(fullLayers({ shadow: false })).toEqual({
      refraction: true,
      tint: true,
      shadow: false,
      reflections: true,
    });
  });

  it('passes the layers to the lens without forking the preset', () => {
    const input = toParamsInput('reading-glass', {}, { layers: { refraction: false } });
    expect(input).toEqual({ preset: 'reading-glass', rendering: { layers: { refraction: false } } });
    expect(resolveParams(input).params.rendering.layers).toEqual({
      refraction: false,
      tint: true,
      shadow: true,
      reflections: true,
    });
  });
});

describe('prune() and leafPaths()', () => {
  it('treats unions, arrays and names as leaves', () => {
    const o: Overrides = {
      geometry: { edge: { type: 'square' }, front: { radius: 50 } },
      material: 'sf11',
      environment: { lights: [], room: { walls: 1 } },
    };
    expect(leafPaths(o).sort()).toEqual(
      [
        'environment.lights',
        'environment.room.walls',
        'geometry.edge',
        'geometry.front.radius',
        'material',
      ].sort(),
    );
  });

  it('drops leaves equal to the preset and empty groups', () => {
    const o = prune('reading-glass', {
      geometry: { diameter: RG.geometry.diameter, front: { radius: RG.geometry.front.radius } },
      placement: { height: RG.placement.height },
      wear: { scratches: 0 },
    });
    expect(isEmpty(o)).toBe(true);
  });
});

describe('toMm()', () => {
  it('converts CSS absolute lengths', () => {
    expect(toMm(12)).toBe(12);
    expect(toMm('1in')).toBeCloseTo(25.4);
    expect(toMm('96px')).toBeCloseTo(25.4);
    expect(toMm('3cm')).toBeCloseTo(30);
    expect(toMm('72pt')).toBeCloseTo(25.4);
    expect(toMm('4Q')).toBeCloseTo(1);
    expect(toMm('3 furlongs')).toBeNaN();
  });
});
