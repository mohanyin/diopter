/**
 * resolveParams (02-core §2.2): ParamsInput → ResolvedParams. Never throws.
 *
 * Every field is read from layers, highest priority first: the override, the preset, the default preset (or a
 * built-in default). The first valid value wins; each invalid one before it is reported.
 * 1. Names resolve first (preset, material, environment). A name replaces the whole group it names.
 * 2. Objects merge field by field (that's the layering). Union members (`edge`, a light) are read whole from one
 *    layer, and arrays (`lights`) replace.
 * 3. Lengths convert to mm.
 * 4. Numbers are clamped to their ranges, with an issue.
 *
 * Runtime input is untrusted: the types describe what's valid, not what arrives (URLs, JSON, JS callers).
 * `null` removes an optional value (`fresnel`, `absorption`, `centerThickness`); `undefined` means "not set".
 */
import type {
  ResolvedEdge,
  ResolvedGeometry,
  ResolvedLight,
  ResolvedParams,
  ResolvedSurface,
  Rgb,
} from '../internal';
import type { Length, LightShape, ParamIssue, ParamsInput, PresetName, Quality, Rendering } from '../types';
import { parseColor, srgbToLinear } from './color';
import { environments, materials, presets } from './presets';
import { toMm } from './units';

export const DEFAULT_PRESET: PresetName = 'reading-glass';
export const DEFAULT_QUALITY: Quality = 'high';
export const DEFAULT_MODE: Rendering['mode'] = 'auto';

type Rec = Record<string, unknown>;
/** Candidate values, highest priority first. */
type Layers = unknown[];
/** Returns undefined for anything invalid. */
type Read<T> = (v: unknown) => T | undefined;
/** What the centre thickness depends on. */
type Lens = Pick<ResolvedGeometry, 'diameterMm' | 'front' | 'back' | 'edgeThicknessMm'>;

const INF = Number.POSITIVE_INFINITY;

/** State of the current resolveParams call: the issues so far, and each group's layers [override, preset, default]. */
let issues: ParamIssue[] = [];
let root: Rec[] = [];

const issue = (path: string, message: string): number => issues.push({ path, message });
const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const get = (o: unknown, key: string): unknown => (isRecord(o) ? o[key] : undefined);
/** The layers of a nested field: `at(layers, 'front.radius')`. */
const at = (layers: Layers, path: string): Layers =>
  path.split('.').reduce((l, key) => l.map((o) => get(o, key)), layers);
/** A built-in name → its data (own keys only, so `"toString"` isn't a name). Anything else passes through. */
const expand = (table: object, v: unknown): unknown =>
  typeof v === 'string' && Object.hasOwn(table, v) ? (table as Rec)[v] : v;

function show(v: unknown): string {
  try {
    return typeof v === 'number' ? String(v) : String(JSON.stringify(v));
  } catch {
    return '?'; // BigInt, cycles
  }
}

const readNum: Read<number> = (v) => (Number.isFinite(v) ? (v as number) : undefined);
/** toMm passes numbers through and returns NaN for anything it can't parse. */
const readLen: Read<number> = (v) => readNum(toMm(v as Length));
const readRadius: Read<number> = (v) => (v === 'flat' || v === INF || v === -INF ? INF : readLen(v));
const readColor: Read<Rgb> = (v) => parseColor(v as string) ?? undefined;
const readRecord: Read<Rec> = (v) => (isRecord(v) ? v : undefined);
const oneOf =
  <T>(...values: T[]): Read<T> =>
  (v) =>
    values.includes(v as T) ? (v as T) : undefined;
/** For optional fields: `null` is valid and means "none". */
const orNull =
  <T>(read: Read<T>): Read<T | null> =>
  (v) =>
    v === null ? null : read(v);

/** A number is px; `"25%"` is a fraction of the viewport (parsed like `"25mm"`, then / 100). */
function readCoord(v: unknown): [number, boolean] | undefined {
  const px = readNum(v);
  if (px !== undefined) return [px, false];
  const percent = typeof v === 'string' && v.includes('%') ? readLen(v.replace('%', 'mm')) : undefined;
  return percent === undefined ? undefined : [percent / 100, true];
}

function clamp(path: string, v: number, min: number, max = INF): number {
  const out = v < min ? min : Math.min(v, max);
  if (out !== v) issue(path, `${show(v)} clamped to ${show(out)}`);
  return out;
}

/** The first defined layer that reads as valid (each invalid one before it is reported), clamped if `min` is set. */
function pick<T>(path: string, layers: Layers, read: Read<T>, min?: number, max?: number): T {
  let out: T | undefined;
  for (const v of layers) {
    if (v === undefined) continue;
    out = read(v);
    if (out !== undefined) break;
    issue(path, `invalid ${show(v)}`);
  }
  return (min === undefined ? out : clamp(path, out as number, min, max)) as T;
}

/** A field of the current input, by path: `field('material.ior', readNum, 1, 3)`. */
const field = <T>(path: string, read: Read<T>, min?: number, max?: number): T =>
  pick(path, at(root, path), read, min, max);

/** An override group must be an object (or absent). */
const group = (path: string, v: unknown): unknown => pick(path, [v], readRecord);

/** Layers of a group that can be a name. The preset's value must be valid; a name override replaces it. */
function named(path: string, table: object, base: unknown, fallback: unknown, over: unknown): Layers {
  const read: Read<unknown> = (v) =>
    (typeof v === 'string' ? Object.hasOwn(table, v) : isRecord(v)) ? v : undefined;
  base = pick(path, [base, fallback], read);
  if (typeof over === 'string') {
    base = pick(path, [over, base], read);
    over = undefined;
  }
  return [group(path, over), expand(table, base), expand(table, fallback)];
}

// ── Geometry ─────────────────────────────────────────────────────────────────

const curvature = (radiusMm: number): number => (Number.isFinite(radiusMm) ? 1 / radiusMm : 0);
/** c·r² / (1 + √(1 − c²r²)): equal to R − sign(R)·√(R² − r²), but stable as R → ∞. */
const sag = (c: number, r: number): number => (c * r * r) / (1 + Math.sqrt(Math.max(0, 1 - c * c * r * r)));
/** With Fresnel rings, the sag restarts at each ring boundary k·pitch (02-core §4.1). */
const ringSag = (c: number, pitchMm: number | null, r: number): number =>
  sag(c, r) - (pitchMm === null ? 0 : sag(c, Math.floor(r / pitchMm + 1e-9) * pitchMm));

/**
 * Sag of a spherical surface at radial distance r: R − sign(R)·√(R² − r²). Positive = convex seen from
 * outside the glass (the surface recedes from its vertex towards the rim). 0 for a flat surface.
 */
export function sagMm(radiusMm: number, r: number): number {
  return sag(curvature(radiusMm), r);
}

/** Centre thickness: edgeThickness + sagFront(D/2) + sagBack(D/2), with Fresnel surfaces collapsed into rings. */
export function centerThicknessMm(g: Lens): number {
  const a = g.diameterMm / 2;
  return (
    g.edgeThicknessMm +
    ringSag(curvature(g.front.radiusMm), g.front.fresnelPitchMm, a) +
    ringSag(curvature(g.back.radiusMm), g.back.fresnelPitchMm, a)
  );
}

/**
 * Scales both curvatures by one factor s ∈ [0, s_max] (s_max makes the more curved surface a hemisphere) so the
 * centre is `target` thick. The thickness is monotonic in s, so bisection finds it. An unreachable target gets the
 * closest end (s = 0 on a tie). Returns the thickness reached if it isn't the target.
 */
function solveCenter(target: number, g: Lens): number | undefined {
  const { front, back, edgeThicknessMm } = g;
  const a = g.diameterMm / 2;
  const cF = curvature(front.radiusMm);
  const cB = curvature(back.radiusMm);
  const m = Math.max(Math.abs(cF), Math.abs(cB));
  const sMax = m && 1 / (a * m);
  const thickness = (s: number): number =>
    edgeThicknessMm + ringSag(s * cF, front.fresnelPitchMm, a) + ringSag(s * cB, back.fresnelPitchMm, a);
  const t0 = thickness(0);
  const t1 = thickness(sMax);
  const tolerance = 1e-9 * Math.max(1, target);
  const outOfRange = !m || target < Math.min(t0, t1) - tolerance || target > Math.max(t0, t1) + tolerance;
  let lo = 0;
  let hi = sMax;
  for (let i = 0; i < 200 && !outOfRange && hi - lo > 1e-15 * sMax; i++) {
    const mid = (lo + hi) / 2;
    if (thickness(mid) < target === t1 >= t0) lo = mid;
    else hi = mid;
  }
  const s = !outOfRange ? (lo + hi) / 2 : Math.abs(target - t0) <= Math.abs(target - t1) ? 0 : sMax;
  for (const f of [front, back]) {
    const c = curvature(f.radiusMm) * s;
    f.radiusMm = c ? Math.sign(c) * Math.max(Math.abs(1 / c), a) : INF;
  }
  // Fresnel rings can make the thickness jump with s, so the bracket may not hold a root.
  const got = thickness(s);
  if (outOfRange || Math.abs(got - target) > 1e-6 * Math.max(1, target)) return got;
}

function surface(key: string, a: number): ResolvedSurface {
  const path = `geometry.${key}.radius`;
  const r = field(path, readRadius);
  // No more curved than a hemisphere over the aperture.
  const abs = Math.max(Math.abs(r), a);
  if (abs > Math.abs(r))
    issue(path, `${show(r)} clamped to ${show(r < 0 ? -abs : abs)} (|radius| ≥ diameter/2)`);
  const fresnel = `geometry.${key}.fresnel`;
  const pitch = pick(
    `${fresnel}.pitch`,
    at(root, fresnel),
    orNull((v) => readLen(get(v, 'pitch'))),
  );
  return {
    radiusMm: r < 0 ? -abs : abs,
    fresnelPitchMm: pitch == null ? null : clamp(`${fresnel}.pitch`, pitch, 0.1),
  };
}

function geometry(): ResolvedGeometry {
  const outline = field('geometry.outline', oneOf('circle' as const));
  const diameterMm = field('geometry.diameter', readLen, 2, 1000);
  const a = diameterMm / 2;
  const front = surface('front', a);
  const back = surface('back', a);
  const edgePath = 'geometry.edgeThickness';
  const g = { outline, diameterMm, front, back, edgeThicknessMm: field(edgePath, readLen, 0) };

  const centerPath = 'geometry.centerThickness';
  const target = field(centerPath, orNull(readLen));
  if (target != null && target <= 0) issue(centerPath, `${show(target)} ignored`);
  else if (target != null) {
    const got = solveCenter(target, g);
    if (got !== undefined) issue(centerPath, `${show(target)} unreachable; got ${show(got)}`);
  }
  const center = centerThicknessMm(g);
  if (center <= 0) {
    g.edgeThicknessMm += 0.1 - center;
    issue(edgePath, `raised to ${show(g.edgeThicknessMm)} (centre > 0)`);
  }

  // The edge is a union: read whole from one layer, then clamped.
  const e = g.edgeThicknessMm;
  const quarter = a / 2;
  const edge = field('geometry.edge', (v): ResolvedEdge | undefined => {
    const type = get(v, 'type');
    const radius = readLen(get(v, 'radius'));
    const width = readLen(get(v, 'width'));
    const angleDeg = readNum(get(v, 'angleDeg'));
    if (type === 'square') return { type };
    if (type === 'round' && radius !== undefined) {
      const max = e > 0 ? Math.min(e / 2, quarter) : quarter;
      return { type, radiusMm: clamp('geometry.edge.radius', radius, 0, max) };
    }
    if (type === 'bevel' && width !== undefined && angleDeg !== undefined) {
      return {
        type,
        widthMm: clamp('geometry.edge.width', width, 0, quarter),
        angleDeg: clamp('geometry.edge.angleDeg', angleDeg, 0, 90),
      };
    }
  });
  return { ...g, edge };
}

// ── Material and environment ─────────────────────────────────────────────────

/** The absorption colour is what white light becomes after 10 mm: α = −ln(T) / 10 mm, × density. */
function absorption(): Rgb {
  const path = 'material.absorption';
  const [over, base] = at(root, path);
  if (over === null) return [0, 0, 0];
  const layers = [group(path, over), base === null ? base : group(path, base)];
  const color = pick(`${path}.color`, at(layers, 'color'), orNull(readColor));
  if (!color) return [0, 0, 0];
  const density = pick(`${path}.density`, [...at(layers, 'density'), 1], readNum, 0);
  // T ≥ 1e-4 keeps α finite for black.
  return color.map((c) => Math.max(0, -Math.log(Math.max(1e-4, srgbToLinear(c))) / 10) * density) as Rgb;
}

/** Returns [] for a light that is dropped (for flatMap). */
function light(raw: unknown, i: number): ResolvedLight | [] {
  const path = `environment.lights[${i}]`;
  const type = get(raw, 'type');
  if (type !== 'directional' && type !== 'positional') {
    issue(path, `invalid ${show(raw)}`);
    return [];
  }
  const f = <T>(key: string, fallback: unknown, read: Read<T>, min?: number, max?: number): T =>
    pick(`${path}.${key}`, [get(raw, key), fallback], read, min, max);
  const dir = type === 'directional';
  const shape = f('shape', 'softbox', oneOf<LightShape>('softbox', 'window', 'ring', 'bulb'));
  const intensity = f('intensity', 1, readNum, 0);
  // Colour × intensity → linear radiance.
  const radiance = f('color', '#fff', readColor).map((c) => srgbToLinear(c) * intensity) as Rgb;
  const [x, relativeX] = dir ? ([0, false] as const) : f('x', '50%', readCoord);
  const [y, relativeY] = dir ? ([0, false] as const) : f('y', '50%', readCoord);
  return {
    type,
    shape,
    radiance,
    azimuthDeg: dir ? ((f('azimuthDeg', 0, readNum) % 360) + 360) % 360 : 0,
    elevationDeg: dir ? f('elevationDeg', 90, readNum, 0, 90) : 0,
    sizeDeg: dir ? f('sizeDeg', 10, readNum, 0, 180) : 0,
    x,
    y,
    relativeX,
    relativeY,
    heightMm: dir ? 0 : f('height', 500, readLen, 0),
    sizeMm: dir ? 0 : f('size', 100, readLen, 0),
  };
}

// ── Public ───────────────────────────────────────────────────────────────────

/** Resolves params (02-core §2.2). Never throws: invalid values are clamped or replaced and reported in `issues`. */
export function resolveParams(input: ParamsInput): { params: ResolvedParams; issues: ParamIssue[] } {
  const outer = [issues, root] as const;
  const list: ParamIssue[] = [];
  issues = list;
  root = [{}, {}, {}];
  const raw: unknown = input;
  const [, preset, def] = named('preset', presets, get(raw, 'preset'), DEFAULT_PRESET, undefined);
  /**
   * Sets a group's layers: the override (an object), the preset's value and the default preset's. With `table`,
   * the preset's value must be valid and either can be a name from it (geometry passes `{}`: objects only).
   */
  const put = (key: string, table?: object): void => {
    const over = get(raw, key);
    const base = get(preset, key) ?? null;
    const fallback = get(def, key);
    const layers = table ? named(key, table, base, fallback, over) : [group(key, over), base, fallback];
    root.forEach((r, i) => {
      r[key] = layers[i];
    });
  };

  put('geometry', {});
  const geo = geometry();
  put('material', materials);
  const material = {
    ior: field('material.ior', readNum, 1, 3),
    abbe: field('material.abbe', readNum, 5, 200),
    absorptionPerMm: absorption(),
  };
  put('placement');
  const heightMm = field('placement.height', readLen, 0);
  put('environment', environments);
  const lights = field('environment.lights', (v) => (Array.isArray(v) ? v : undefined)).flatMap(light);
  const room = at(root, 'environment.room');
  room[0] = group('environment.room', room[0]);
  const roomField = (key: string, min = 0, max = INF): number =>
    pick(`environment.room.${key}`, at(room, key), readNum, min, max);
  const environment = {
    lights,
    room: {
      ceiling: roomField('ceiling'),
      walls: roomField('walls'),
      floor: roomField('floor'),
      horizonDeg: roomField('horizonDeg', -90, 90),
    },
  };
  // Wear isn't required in a preset, so it falls back to pristine rather than to the default preset's.
  const wearOver = group('wear', get(raw, 'wear'));
  const wearBase = pick('wear', [get(preset, 'wear')], readRecord);
  const wearField = (key: 'scratches' | 'dust'): number =>
    pick(`wear.${key}`, [get(wearOver, key), get(wearBase, key), 0], readNum, 0, 1);
  const rendering = group('rendering', get(raw, 'rendering'));
  const layers = group('rendering.layers', get(rendering, 'layers'));
  const layer = (key: string): boolean =>
    pick(`rendering.layers.${key}`, [get(layers, key), true], oneOf(true, false));

  const params: ResolvedParams = {
    geometry: geo,
    material,
    placement: { heightMm },
    environment,
    wear: { scratches: wearField('scratches'), dust: wearField('dust') },
    rendering: {
      quality: pick(
        'rendering.quality',
        [get(rendering, 'quality'), DEFAULT_QUALITY],
        oneOf<Quality>('low', 'medium', 'high'),
      ),
      mode: pick(
        'rendering.mode',
        [get(rendering, 'mode'), DEFAULT_MODE],
        oneOf<Rendering['mode']>('auto', 'backdrop', 'scope', 'mirror'),
      ),
      layers: {
        refraction: layer('refraction'),
        tint: layer('tint'),
        shadow: layer('shadow'),
        reflections: layer('reflections'),
      },
    },
  };
  [issues, root] = outer;
  return { params, issues: list };
}

/**
 * Structural equality of two resolved param sets (used to skip no-op updates). JSON is exact here: every number
 * in ResolvedParams is finite except a flat surface's radius, which is always +Infinity, and key order is fixed.
 */
export const paramsEqual = (a: ResolvedParams, b: ResolvedParams): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

function merge(prev: unknown, next: unknown, depth: number, key: string): unknown {
  const p = expand(key === 'material' ? materials : key === 'environment' ? environments : {}, prev);
  if (!isRecord(next) || !isRecord(p) || depth > 2 || /^(preset|edge|lights)$/.test(key)) return next;
  const out: Rec = { ...p };
  for (const [k, v] of Object.entries(next)) if (v !== undefined) out[k] = merge(out[k], v, depth + 1, k);
  return out;
}

/**
 * Merges a patch over stored input with resolve's rules (used by `setParams`): groups, surfaces, `absorption`
 * and `room` merge field by field; `preset`, `edge`, `lights` and plain values replace; an object patch over a
 * material or environment name applies on top of the named data. `undefined` means "not specified".
 * Neither argument is mutated.
 */
export function mergeInput(base: ParamsInput, patch: ParamsInput): ParamsInput {
  return merge(base, patch, 0, '') as ParamsInput;
}
