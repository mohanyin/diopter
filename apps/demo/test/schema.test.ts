import { describe, expect, it } from 'vitest';
import { expandPreset, getAt, PRESET_NAMES, toMm } from '../src/lib/params';
import {
  fromSlider,
  GROUPS,
  LAYER_FIELDS,
  type NumberSpec,
  PANEL_PATHS,
  PARAM_PATHS,
  roundTo,
  SLIDER_STEPS,
  schema,
  toSlider,
} from '../src/schema';

describe('schema', () => {
  it('covers every parameter path exactly once, by a schema control or a panel', () => {
    const paths = schema.map((f) => f.path);
    const panels = Object.keys(PANEL_PATHS);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths.filter((p) => panels.includes(p))).toEqual([]);
    expect([...paths, ...panels].sort()).toEqual(Object.keys(PARAM_PATHS).sort());
  });

  it('edits rendering.layers in the Layers panel, with a toggle per core layer', () => {
    expect(PANEL_PATHS['rendering.layers']).toBeDefined();
    expect(Object.keys(LAYER_FIELDS).sort()).toEqual(['reflections', 'refraction', 'shadow', 'tint']);
  });

  it('gives surface wear its own group, as 0…1 sliders', () => {
    for (const [path, label] of [
      ['wear.scratches', 'Scratches'],
      ['wear.dust', 'Dust'],
    ] as const) {
      const f = schema.find((x) => x.path === path);
      expect(f, path).toMatchObject({ group: 'Surface wear', kind: 'number', min: 0, max: 1, label });
    }
  });

  it('orders the groups placement first, surface wear after material', () => {
    expect(GROUPS).toEqual(['Placement', 'Material', 'Surface wear', 'Geometry', 'Environment', 'Rendering']);
  });

  it('starts every slider inside its range for every preset', () => {
    for (const name of PRESET_NAMES) {
      const lens = expandPreset(name);
      for (const f of schema) {
        if (f.kind !== 'number' && f.kind !== 'length') continue;
        const v = toMm(getAt(lens, f.path));
        expect(v, `${name} ${f.path}`).toBeGreaterThanOrEqual(f.min);
        expect(v, `${name} ${f.path}`).toBeLessThanOrEqual(f.max);
      }
    }
  });

  it("recognises every preset's union values", () => {
    for (const name of PRESET_NAMES) {
      const lens = expandPreset(name);
      for (const f of schema) {
        if (f.kind !== 'union') continue;
        const id = f.match(getAt(lens, f.path));
        expect(
          f.options.some((o) => o.value === id),
          `${name} ${f.path} → ${id}`,
        ).toBe(true);
      }
    }
  });
});

describe('slider scales', () => {
  const specs: NumberSpec[] = [
    { min: 0, max: 300, step: 0.1, scale: 'log', knee: 2 },
    { min: 4, max: 200, step: 0.1, scale: 'log' },
    { min: 1, max: 2.6, step: 0.001, scale: 'linear' },
    { min: -90, max: 90, step: 1, scale: 'linear' },
  ];

  it('maps the ends of the track to the ends of the range', () => {
    for (const s of specs) {
      expect(fromSlider(0, s)).toBe(s.min);
      expect(fromSlider(SLIDER_STEPS, s)).toBe(s.max);
      expect(toSlider(s.min, s)).toBe(0);
      expect(toSlider(s.max, s)).toBe(SLIDER_STEPS);
    }
  });

  it('round-trips values through slider positions', () => {
    for (const s of specs) {
      for (let pos = 0; pos <= SLIDER_STEPS; pos += 37) {
        const v = fromSlider(pos, s);
        expect(
          Math.abs(fromSlider(toSlider(v, s), s) - v),
          `${JSON.stringify(s)} @ ${pos}`,
        ).toBeLessThanOrEqual(s.step * 1.5);
      }
    }
  });

  it('rounds to the step without float noise', () => {
    expect(roundTo(0.1 + 0.2, 0.01)).toBe(0.3);
    expect(roundTo(1.23456, 0.001)).toBe(1.235);
    expect(roundTo(17.4, 1)).toBe(17);
  });
});
