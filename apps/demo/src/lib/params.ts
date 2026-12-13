/**
 * The playground's parameter model (04-demo §4): a base preset plus sparse overrides.
 *
 * `effective()` mirrors core's merge rules (02-core §2.2) so the controls can show the value of every field:
 * names (material, environment) replace their whole group, objects merge field by field, union members (`edge`)
 * and arrays (`lights`) replace, and `null` removes an optional value. Core's `resolveParams` stays the authority
 * on validity; the demo only displays and edits inputs.
 *
 * `wear` is a params group like the others (it forks the preset to Custom). `rendering` is kept apart: its options,
 * the debug `layers` included, are viewing choices that don't change the lens's look as a preset.
 */
import {
  type Absorption,
  type RenderingInput as CoreRenderingInput,
  type Edge,
  type Environment,
  type EnvironmentInput,
  type EnvironmentName,
  environments,
  type GeometryOverrides,
  type Layers,
  type Length,
  type Light,
  type MaterialInput,
  type MaterialName,
  materials,
  type ParamsInput,
  type Placement,
  type Preset,
  type PresetName,
  presets,
  type Surface,
  type Wear,
} from '@mohanyin/diopter';

/** Everything that describes the look of a lens except the preset itself: what the playground stores. */
export interface Overrides {
  geometry?: GeometryOverrides | undefined;
  material?: MaterialInput | undefined;
  placement?: Partial<Placement> | undefined;
  environment?: EnvironmentInput | undefined;
  wear?: Partial<Wear> | undefined;
}

/** Rendering options as stored: only non-default values (`layers` holds only the layers turned off). */
export type RenderingInput = CoreRenderingInput;

/** Every layer on: core's default. */
export const ALL_LAYERS: Layers = { refraction: true, tint: true, shadow: true, reflections: true };
export const LAYER_KEYS: (keyof Layers)[] = Object.keys(ALL_LAYERS) as (keyof Layers)[];

/** The "reflections only" debug view: the glass turns black, so the reflection layer shows alone. */
export const REFLECTIONS_ONLY: Partial<Layers> = { refraction: false, shadow: false };
/** The refracted page alone (tinted), without the shadow or the reflection layer. */
export const REFRACTION_ONLY: Partial<Layers> = { shadow: false, reflections: false };

/** The layers as drawn: `layers` merged over all-on. */
export function fullLayers(layers: Partial<Layers> | undefined): Layers {
  const out = { ...ALL_LAYERS };
  for (const k of LAYER_KEYS) if (typeof layers?.[k] === 'boolean') out[k] = layers[k];
  return out;
}

/** Only the layers that differ from the default (off), or undefined when every layer is on. */
export function sparseLayers(layers: Partial<Layers> | undefined): Partial<Layers> | undefined {
  const out: Partial<Layers> = {};
  for (const k of LAYER_KEYS) if (layers?.[k] === false) out[k] = false;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Drops default rendering options (quality 'high', mode 'auto', layers on). */
export function pruneRendering(r: RenderingInput): RenderingInput {
  const out: RenderingInput = {};
  if (r.quality !== undefined && r.quality !== 'high') out.quality = r.quality;
  if (r.mode !== undefined && r.mode !== 'auto') out.mode = r.mode;
  const layers = sparseLayers(r.layers);
  if (layers) out.layers = layers;
  return out;
}

export interface FullSurface {
  radius: Length | 'flat';
  fresnel: { pitch: Length } | null;
}

export interface FullMaterial {
  ior: number;
  abbe: number;
  absorption: Absorption | null;
}

/** A lens with every group expanded to data: names resolved, optional values explicit (`null` = none). */
export interface FullLens {
  geometry: {
    outline: 'circle';
    diameter: Length;
    front: FullSurface;
    back: FullSurface;
    edgeThickness: Length;
    centerThickness: Length | null;
    edge: Edge;
  };
  material: FullMaterial;
  placement: Placement;
  environment: Environment;
  wear: Wear;
}

/** Core's default: pristine glass. */
export const NO_WEAR: Wear = { scratches: 0, dust: 0 };

export const PRESET_NAMES: PresetName[] = Object.keys(presets) as PresetName[];
export const MATERIAL_NAMES: MaterialName[] = Object.keys(materials) as MaterialName[];
export const ENVIRONMENT_NAMES: EnvironmentName[] = Object.keys(environments) as EnvironmentName[];

export const isPresetName = (v: unknown): v is PresetName =>
  typeof v === 'string' && Object.hasOwn(presets, v);
export const isMaterialName = (v: unknown): v is MaterialName =>
  typeof v === 'string' && Object.hasOwn(materials, v);
export const isEnvironmentName = (v: unknown): v is EnvironmentName =>
  typeof v === 'string' && Object.hasOwn(environments, v);

export function presetLabel(name: PresetName): string {
  return presets[name].label ?? name;
}

const clone = <T>(v: T): T => structuredClone(v);
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function fullSurface(s: Surface): FullSurface {
  return { radius: s.radius, fresnel: s.fresnel ? { ...s.fresnel } : null };
}

export function expandMaterial(m: Preset['material']): FullMaterial {
  const data = typeof m === 'string' ? materials[m] : m;
  return {
    ior: data.ior,
    abbe: data.abbe,
    absorption: data.absorption ? { ...data.absorption } : null,
  };
}

export function expandEnvironment(e: Preset['environment']): Environment {
  return clone(typeof e === 'string' ? environments[e] : e);
}

/** A built-in preset as a FullLens. */
export function expandPreset(name: PresetName): FullLens {
  const p = presets[name];
  const g = p.geometry;
  return {
    geometry: {
      outline: g.outline,
      diameter: g.diameter,
      front: fullSurface(g.front),
      back: fullSurface(g.back),
      edgeThickness: g.edgeThickness,
      centerThickness: g.centerThickness ?? null,
      edge: clone(g.edge),
    },
    material: expandMaterial(p.material),
    placement: { ...p.placement },
    environment: expandEnvironment(p.environment),
    wear: { ...NO_WEAR, ...definedOnly(p.wear ?? {}) },
  };
}

const pick = <T>(over: T | undefined, base: T): T => (over === undefined ? base : over);

function mergeSurface(base: FullSurface, over: Partial<Surface> | undefined): FullSurface {
  if (!over) return base;
  return {
    radius: pick(over.radius, base.radius),
    fresnel: over.fresnel === undefined ? base.fresnel : over.fresnel === null ? null : { ...over.fresnel },
  };
}

/** Core's rule: `null` removes; an object merges field by field over the base's tint. */
function mergeAbsorption(
  base: Absorption | null,
  over: Partial<Absorption> | null | undefined,
): Absorption | null {
  if (over === undefined) return base;
  if (over === null) return null;
  const color = over.color ?? base?.color;
  if (color === undefined) return null;
  return { color, density: over.density ?? base?.density ?? 1 };
}

/** The lens the playground shows: `base` with `o` merged over it. */
export function effective(base: PresetName, o: Overrides): FullLens {
  const b = expandPreset(base);
  const g = o.geometry ?? {};
  const m = o.material;
  const e = o.environment;
  return {
    geometry: {
      outline: pick(g.outline, b.geometry.outline),
      diameter: pick(g.diameter, b.geometry.diameter),
      front: mergeSurface(b.geometry.front, g.front),
      back: mergeSurface(b.geometry.back, g.back),
      edgeThickness: pick(g.edgeThickness, b.geometry.edgeThickness),
      centerThickness: pick(g.centerThickness, b.geometry.centerThickness),
      edge: g.edge ? clone(g.edge) : b.geometry.edge,
    },
    material:
      typeof m === 'string'
        ? expandMaterial(m)
        : m
          ? {
              ior: pick(m.ior, b.material.ior),
              abbe: pick(m.abbe, b.material.abbe),
              absorption: mergeAbsorption(b.material.absorption, m.absorption),
            }
          : b.material,
    placement: { height: pick(o.placement?.height, b.placement.height) },
    environment:
      typeof e === 'string'
        ? expandEnvironment(e)
        : e
          ? {
              lights: e.lights ? clone(e.lights) : b.environment.lights,
              room: { ...b.environment.room, ...definedOnly(e.room ?? {}) },
            }
          : b.environment,
    wear: { ...b.wear, ...definedOnly(o.wear ?? {}) },
  };
}

function definedOnly<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/** The full lens as a custom Preset object (for JSON export and consistency tests). */
export function toPreset(lens: FullLens, label?: string): Preset {
  const g = lens.geometry;
  const surface = (s: FullSurface): Surface =>
    s.fresnel ? { radius: s.radius, fresnel: s.fresnel } : { radius: s.radius };
  const geometry: Preset['geometry'] = {
    outline: g.outline,
    diameter: g.diameter,
    front: surface(g.front),
    back: surface(g.back),
    edgeThickness: g.edgeThickness,
    edge: g.edge,
  };
  if (g.centerThickness !== null) geometry.centerThickness = g.centerThickness;
  const material: Preset['material'] = { ior: lens.material.ior, abbe: lens.material.abbe };
  if (lens.material.absorption) material.absorption = lens.material.absorption;
  const preset: Preset = { geometry, material, placement: lens.placement, environment: lens.environment };
  if (lens.wear.scratches !== 0 || lens.wear.dust !== 0) preset.wear = { ...lens.wear };
  if (label !== undefined) preset.label = label;
  return preset;
}

/** The params the lens receives: the preset name, the sparse overrides and non-default rendering options. */
export function toParamsInput(base: PresetName, o: Overrides, rendering: RenderingInput): ParamsInput {
  const input: ParamsInput = { preset: base, ...clone(o) };
  const r = pruneRendering(rendering);
  if (Object.keys(r).length > 0) input.rendering = clone(r);
  return input;
}

// ── Paths ────────────────────────────────────────────────────────────────────

/** Paths whose value is replaced whole, never merged (union members, arrays, optional objects). */
const UNITS = new Set([
  'geometry.edge',
  'geometry.front.fresnel',
  'geometry.back.fresnel',
  'material.absorption',
  'environment.lights',
]);

export function getAt(root: unknown, path: string): unknown {
  let v: unknown = root;
  for (const key of path.split('.')) {
    if (!isRecord(v)) return undefined;
    v = v[key];
  }
  return v;
}

/** Whether `path` itself (not an ancestor name like `material: 'sf11'`) is set in the overrides. */
export function isOverridden(o: Overrides, path: string): boolean {
  return getAt(o, path) !== undefined;
}

/** Every override leaf, treating UNITS and name strings as leaves. */
export function leafPaths(o: Overrides): string[] {
  const out: string[] = [];
  const walk = (v: unknown, path: string) => {
    if (path && (UNITS.has(path) || !isRecord(v))) {
      if (v !== undefined) out.push(path);
      return;
    }
    if (!isRecord(v)) return;
    for (const [k, child] of Object.entries(v)) walk(child, path ? `${path}.${k}` : k);
  };
  walk(o, '');
  return out;
}

/** Deletes `path` and any objects it leaves empty. Mutates. */
function deleteAt(root: Record<string, unknown>, path: string): void {
  const keys = path.split('.');
  const stack: Record<string, unknown>[] = [root];
  for (const key of keys.slice(0, -1)) {
    const next = stack[stack.length - 1]![key];
    if (!isRecord(next)) return;
    stack.push(next);
  }
  delete stack[stack.length - 1]![keys[keys.length - 1]!];
  for (let i = stack.length - 1; i > 0; i--) {
    if (Object.keys(stack[i]!).length > 0) break;
    delete stack[i - 1]![keys[i - 1]!];
  }
}

/** Sets `path`, creating objects on the way. Mutates. */
function setAtMut(root: Record<string, unknown>, path: string, value: unknown): void {
  const keys = path.split('.');
  let v = root;
  for (const key of keys.slice(0, -1)) {
    if (!isRecord(v[key])) v[key] = {};
    v = v[key] as Record<string, unknown>;
  }
  v[keys[keys.length - 1]!] = value;
}

/** JSON with sorted keys, for structural comparison of plain data. */
export function stableJson(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    isRecord(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, x[k]]),
        )
      : x,
  );
}

/** Drops every override leaf that doesn't change the effective lens, so overrides stay sparse. */
export function prune(base: PresetName, o: Overrides): Overrides {
  const out = clone(o) as Record<string, unknown>;
  for (const path of leafPaths(o).reverse()) {
    const without = clone(out);
    deleteAt(without, path);
    if (stableJson(effective(base, without as Overrides)) === stableJson(effective(base, out as Overrides))) {
      deleteAt(out, path);
    }
  }
  return out as Overrides;
}

/**
 * Sets one field (`value === undefined` resets it to the preset) and returns new, pruned overrides.
 * Editing a field inside a group that is overridden by name (`material: 'sf11'`) first expands the name to data,
 * so the other fields keep the named material's values.
 */
export function setField(base: PresetName, o: Overrides, path: string, value: unknown): Overrides {
  const out = clone(o) as Record<string, unknown>;
  const [group, ...rest] = path.split('.');
  if (rest.length > 0 && typeof out[group!] === 'string') {
    const lens = effective(base, o);
    if (group === 'material') out.material = clone(lens.material);
    if (group === 'environment') out.environment = clone(lens.environment);
  }
  if (value === undefined) deleteAt(out, path);
  else setAtMut(out, path, clone(value));
  return prune(base, out as Overrides);
}

export function isEmpty(o: object): boolean {
  return Object.keys(o).length === 0;
}

// ── Lengths ──────────────────────────────────────────────────────────────────

const MM_PER: Record<string, number> = {
  mm: 1,
  cm: 10,
  in: 25.4,
  px: 25.4 / 96,
  pt: 25.4 / 72,
  pc: 25.4 / 6,
  Q: 0.25,
};
const LENGTH_RE = /^(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(px|mm|cm|in|pt|pc|Q)$/;

export function isLength(v: unknown): v is Length {
  return (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && LENGTH_RE.test(v));
}

/** A Length in mm (NaN if it isn't one). */
export function toMm(v: unknown): number {
  if (typeof v === 'number') return v;
  const m = typeof v === 'string' ? LENGTH_RE.exec(v) : null;
  return m ? Number(m[1]) * MM_PER[m[2]!]! : Number.NaN;
}

export type DisplayUnit = 'mm' | 'in' | 'px';

export function mmTo(unit: DisplayUnit, mm: number): number {
  return mm / MM_PER[unit]!;
}

export function mmFrom(unit: DisplayUnit, v: number): number {
  return v * MM_PER[unit]!;
}

// ── Lights ───────────────────────────────────────────────────────────────────

export const NEW_DIRECTIONAL: Light = {
  type: 'directional',
  azimuthDeg: 315,
  elevationDeg: 82, // top-down, like the built-in environments
  sizeDeg: 20,
  shape: 'softbox',
  intensity: 20,
  color: '#ffffff',
};

export const NEW_POSITIONAL: Light = {
  type: 'positional',
  x: '30%',
  y: '20%',
  height: 300,
  size: 60,
  shape: 'bulb',
  intensity: 40,
  color: '#fff4e0',
};
