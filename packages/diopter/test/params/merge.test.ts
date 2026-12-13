import { describe, expect, it } from 'vitest';
import { environments, materials } from '../../src/params/presets';
import { mergeInput, paramsEqual, resolveParams } from '../../src/params/resolve';
import type { Light, ParamsInput } from '../../src/types';

const bulb: Light = {
  type: 'directional',
  azimuthDeg: 0,
  elevationDeg: 80,
  sizeDeg: 2,
  shape: 'bulb',
  intensity: 50,
};

describe('mergeInput', () => {
  it('merges groups field by field and keeps unrelated fields', () => {
    const merged = mergeInput(
      { preset: 'reading-glass', geometry: { diameter: 70, edgeThickness: 4 }, placement: { height: 30 } },
      { geometry: { diameter: 80 }, rendering: { quality: 'low' } },
    );
    expect(merged).toEqual({
      preset: 'reading-glass',
      geometry: { diameter: 80, edgeThickness: 4 },
      placement: { height: 30 },
      rendering: { quality: 'low' },
    });
  });

  it('merges rendering layers and wear field by field', () => {
    const merged = mergeInput(
      { rendering: { quality: 'low', layers: { shadow: false } }, wear: { dust: 0.3 } },
      { rendering: { layers: { tint: false } }, wear: { scratches: 0.1 } },
    );
    expect(merged).toEqual({
      rendering: { quality: 'low', layers: { shadow: false, tint: false } },
      wear: { dust: 0.3, scratches: 0.1 },
    });
  });

  it('replaces the edge whole', () => {
    const merged = mergeInput(
      { geometry: { edge: { type: 'bevel', width: 2, angleDeg: 45 } } },
      { geometry: { edge: { type: 'round', radius: 1 } } },
    );
    expect(merged.geometry?.edge).toEqual({ type: 'round', radius: 1 });
  });

  it('merges surfaces field by field', () => {
    const merged = mergeInput(
      { geometry: { front: { radius: 50, fresnel: { pitch: 1 } } } },
      { geometry: { front: { radius: 60 } } },
    );
    expect(merged.geometry?.front).toEqual({ radius: 60, fresnel: { pitch: 1 } });
  });

  it('replaces lights and merges the room', () => {
    const merged = mergeInput(
      { environment: { lights: [bulb, bulb], room: { ceiling: 1, walls: 0.5 } } },
      { environment: { lights: [bulb], room: { walls: 0.1 } } },
    );
    expect(merged.environment).toEqual({ lights: [bulb], room: { ceiling: 1, walls: 0.1 } });
  });

  it('a name replaces an object, and an object patch applies on top of a name', () => {
    expect(mergeInput({ material: { ior: 1.6 } }, { material: 'water' }).material).toBe('water');
    expect(mergeInput({ material: 'sf11' }, { material: { ior: 1.9 } }).material).toEqual({
      ...materials.sf11,
      ior: 1.9,
    });

    const env = mergeInput(
      { environment: 'window' },
      { environment: { room: { ceiling: 0.2 } } },
    ).environment;
    expect(env).toEqual({ ...environments.window, room: { ...environments.window.room, ceiling: 0.2 } });
  });

  it('merges absorption field by field', () => {
    const merged = mergeInput(
      { material: { absorption: { color: '#eef', density: 1 } } },
      { material: { absorption: { color: '#eef', density: 2 }, abbe: 40 } },
    );
    expect(merged.material).toEqual({ absorption: { color: '#eef', density: 2 }, abbe: 40 });
  });

  it('a new preset keeps the stored overrides', () => {
    const merged = mergeInput(
      { preset: 'reading-glass', placement: { height: 20 } },
      { preset: 'glass-marble' },
    );
    expect(merged).toEqual({ preset: 'glass-marble', placement: { height: 20 } });
  });

  it('undefined in a patch means "not specified"', () => {
    const patch = { placement: { height: undefined }, material: undefined } as unknown as ParamsInput;
    const merged = mergeInput({ placement: { height: 20 }, material: 'water' }, patch);
    expect(merged).toEqual({ placement: { height: 20 }, material: 'water' });
  });

  it('does not mutate its arguments', () => {
    const base: ParamsInput = { geometry: { front: { radius: 50 } }, environment: { room: { ceiling: 1 } } };
    const patch: ParamsInput = { geometry: { front: { radius: 60 } }, environment: { room: { walls: 0 } } };
    const snapshot = JSON.stringify([base, patch]);
    mergeInput(base, patch);
    expect(JSON.stringify([base, patch])).toBe(snapshot);
  });

  it('resolving a merge equals resolving the combined input', () => {
    const base: ParamsInput = {
      preset: 'plastic-magnifier',
      material: 'bk7',
      geometry: { front: { radius: 90 } },
    };
    const patch: ParamsInput = { material: { abbe: 20 }, geometry: { back: { radius: 70 } } };
    const combined: ParamsInput = {
      preset: 'plastic-magnifier',
      material: { ...materials.bk7, abbe: 20 },
      geometry: { front: { radius: 90 }, back: { radius: 70 } },
    };
    expect(resolveParams(mergeInput(base, patch))).toEqual(resolveParams(combined));
  });
});

describe('paramsEqual', () => {
  it('is true for the same input resolved twice and for a deep clone', () => {
    const a = resolveParams({ preset: 'fresnel-sheet' }).params;
    const b = resolveParams({ preset: 'fresnel-sheet' }).params;
    expect(paramsEqual(a, b)).toBe(true);
    expect(paramsEqual(a, structuredClone(a))).toBe(true);
  });

  it('is true when only the input changed, not the result', () => {
    const a = resolveParams({ placement: { height: 25.4 } }).params;
    const b = resolveParams({ placement: { height: '1in' } }).params;
    expect(paramsEqual(a, b)).toBe(true);
  });

  it('detects changes at any depth', () => {
    const a = resolveParams({}).params;
    expect(paramsEqual(a, resolveParams({ placement: { height: 50 } }).params)).toBe(false);
    expect(paramsEqual(a, resolveParams({ geometry: { edge: { type: 'square' } } }).params)).toBe(false);
    expect(paramsEqual(a, resolveParams({ environment: { lights: [bulb] } }).params)).toBe(false);
    expect(paramsEqual(a, resolveParams({ environment: { room: { floor: 0.9 } } }).params)).toBe(false);
    expect(paramsEqual(a, resolveParams({ rendering: { mode: 'scope' } }).params)).toBe(false);

    const extraLight = structuredClone(a);
    extraLight.environment.lights.push(structuredClone(a.environment.lights[0]!));
    expect(paramsEqual(a, extraLight)).toBe(false);
  });
});
