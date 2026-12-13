import { presets, resolveParams } from '@mohanyin/diopter';
import { describe, expect, it } from 'vitest';
import { toParamsInput } from '../src/lib/params';
import { decodeState, encodeState, fromBase64Url, type Shared, toBase64Url } from '../src/lib/url';

const link = (preset: string, payload: unknown) =>
  `?preset=${preset}&s=${toBase64Url(JSON.stringify(payload))}`;

const STATES: Shared[] = [
  { preset: 'reading-glass', overrides: {}, rendering: {}, tab: 'text' },
  { preset: 'liquid-glass', overrides: {}, rendering: {}, tab: 'photo' },
  {
    preset: 'reading-glass',
    overrides: { placement: { height: 40 }, material: { abbe: 30 } },
    rendering: { quality: 'medium' },
    tab: 'grid',
  },
  {
    preset: 'fresnel-sheet',
    overrides: {
      material: 'sf11',
      geometry: {
        edge: { type: 'bevel', width: 2, angleDeg: 40 },
        front: { fresnel: null },
        diameter: '3in',
      },
      environment: {
        lights: [
          { type: 'directional', azimuthDeg: 10, elevationDeg: 70, sizeDeg: 5, shape: 'bulb', intensity: 50 },
          {
            type: 'positional',
            x: '25%',
            y: 120,
            height: 400,
            size: 80,
            shape: 'ring',
            intensity: 9,
            color: '#ffeedd',
          },
        ],
        room: { ceiling: 1.2 },
      },
    },
    rendering: { mode: 'scope' },
    tab: 'dark',
  },
  {
    preset: 'glass-marble',
    overrides: { wear: { scratches: 0.35, dust: 0.1 } },
    rendering: { layers: { refraction: false, shadow: false } },
    tab: 'text',
  },
];

describe('base64url', () => {
  it('round-trips UTF-8 without padding or +/', () => {
    const s = JSON.stringify({ text: 'Ελληνικά 日本語 ✓', n: [1, 2, 3] });
    const b = toBase64Url(s);
    expect(b).not.toMatch(/[+/=]/);
    expect(fromBase64Url(b)).toBe(s);
  });
});

describe('encodeState / decodeState', () => {
  it('leaves the URL bare when everything is default', () => {
    expect(encodeState(STATES[0]!)).toBe('');
    expect(decodeState('').state).toEqual(STATES[0]);
  });

  it('round-trips states and their resolved params', () => {
    for (const s of STATES) {
      const { state, notices } = decodeState(encodeState(s));
      expect(notices).toEqual([]);
      expect(state).toEqual(s);
      expect(resolveParams(toParamsInput(state.preset, state.overrides, state.rendering)).params).toEqual(
        resolveParams(toParamsInput(s.preset, s.overrides, s.rendering)).params,
      );
    }
  });

  it('encodes only overrides and rendering, so links are short', () => {
    expect(encodeState(STATES[2]!).length).toBeLessThan(160);
  });

  it('falls back to the default preset for an unknown name', () => {
    const { state, notices } = decodeState('?preset=magic-lens');
    expect(state.preset).toBe('reading-glass');
    expect(notices).toEqual(['preset: unknown preset ignored']);
  });

  it('survives garbage', () => {
    for (const s of ['%%%', '!!!!', toBase64Url('not json'), toBase64Url('[1,2]'), toBase64Url('null')]) {
      const { state, notices } = decodeState(`?preset=glass-marble&s=${encodeURIComponent(s)}`);
      expect(state.preset).toBe('glass-marble');
      expect(state.overrides).toEqual({});
      expect(notices.length).toBeGreaterThan(0);
    }
  });

  it('drops unknown fields and wrong types, and lists them', () => {
    const { state, notices } = decodeState(
      link('reading-glass', {
        o: {
          geometry: { diameter: 'huge', edge: { type: 'round' }, wobble: 3 },
          material: { ior: '1.6', abbe: 40 },
          placement: { height: '2 furlongs' },
          environment: {
            lights: [{ type: 'laser' }, { type: 'directional', azimuthDeg: 'north', intensity: 3 }],
          },
          extra: true,
        },
        r: { quality: 'ultra', mode: 'scope' },
      }),
    );
    expect(state.overrides).toEqual({
      material: { abbe: 40 },
      environment: { lights: [{ type: 'directional', intensity: 3 }] },
    });
    expect(state.rendering).toEqual({ mode: 'scope' });
    for (const path of [
      'geometry.diameter',
      'geometry.edge',
      'geometry.wobble',
      'material.ior',
      'placement.height',
      'environment.lights[0]',
      'environment.lights[1].azimuthDeg',
      'extra',
      'rendering.quality',
    ]) {
      expect(
        notices.some((n) => n.startsWith(`${path}:`)),
        path,
      ).toBe(true);
    }
  });

  it('accepts only numbers for wear and only booleans for layers', () => {
    const { state, notices } = decodeState(
      link('reading-glass', {
        o: { wear: { scratches: '0.5', dust: 0.2, rust: 1 } },
        r: { layers: { refraction: 'off', tint: false, shadow: 0, reflections: true, glow: false } },
      }),
    );
    expect(state.overrides).toEqual({ wear: { dust: 0.2 } });
    // `reflections: true` is the default, so it's pruned; only the layer turned off is kept.
    expect(state.rendering).toEqual({ layers: { tint: false } });
    for (const path of [
      'wear.scratches',
      'wear.rust',
      'rendering.layers.refraction',
      'rendering.layers.shadow',
      'rendering.layers.glow',
    ]) {
      expect(
        notices.some((n) => n.startsWith(`${path}:`)),
        path,
      ).toBe(true);
    }
  });

  it('drops a layers value that is not an object', () => {
    const { state, notices } = decodeState(link('reading-glass', { r: { layers: false } }));
    expect(state.rendering).toEqual({});
    expect(notices.some((n) => n.startsWith('rendering.layers:'))).toBe(true);
  });

  it('reports wear the lens will clamp', () => {
    const { state, notices } = decodeState(link('reading-glass', { o: { wear: { dust: 3 } } }));
    expect(state.overrides).toEqual({ wear: { dust: 3 } });
    expect(notices.some((n) => n.startsWith('wear.dust:'))).toBe(true);
  });

  it('reports values the lens will clamp', () => {
    const { state, notices } = decodeState(link('reading-glass', { o: { material: { ior: 9 } } }));
    expect(state.overrides).toEqual({ material: { ior: 9 } });
    expect(notices).toContain('material.ior: 9 clamped to 3');
  });

  it('ignores prototype keys', () => {
    const raw = '{"o":{"__proto__":{"polluted":1},"geometry":{"__proto__":{"polluted":1},"diameter":50}}}';
    const { state } = decodeState(`?preset=reading-glass&s=${toBase64Url(raw)}`);
    expect(state.overrides).toEqual({ geometry: { diameter: 50 } });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('prunes overrides equal to the preset', () => {
    const { state } = decodeState(
      link('reading-glass', {
        o: {
          placement: { height: presets['reading-glass'].placement.height },
          material: presets['reading-glass'].material,
          wear: { dust: 0 },
        },
      }),
    );
    expect(state.overrides).toEqual({});
  });

  it('rejects oversized payloads', () => {
    const { state, notices } = decodeState(`?s=${'A'.repeat(9000)}`);
    expect(state.overrides).toEqual({});
    expect(notices).toHaveLength(1);
  });

  it('reads the tab', () => {
    expect(decodeState('?tab=video').state.tab).toBe('video');
    expect(decodeState('?tab=nope').state.tab).toBe('text');
  });
});
