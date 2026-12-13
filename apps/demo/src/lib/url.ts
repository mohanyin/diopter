/**
 * Share-by-URL (04-demo §5): `/?preset=reading-glass&s=<base64url(JSON)>&tab=photo`.
 *
 * Only the overrides and non-default rendering options are encoded, so links stay short and keep working when a
 * preset's values change. Decoding treats the URL as untrusted: it rebuilds the overrides from a whitelist of
 * known fields (wrong types are dropped and listed), then core's `resolveParams` reports range problems, which the
 * lens clamps. The debug layer toggles (`rendering.layers`) travel too, so a "reflections only" view can be shared.
 */
import { type Light, type PresetName, resolveParams } from '@mohanyin/diopter';
import {
  isEnvironmentName,
  isLength,
  isMaterialName,
  isPresetName,
  LAYER_KEYS,
  type Overrides,
  prune,
  pruneRendering,
  type RenderingInput,
  toParamsInput,
} from './params';

export const TABS = ['text', 'photo', 'grid', 'video', 'dark', 'mixed'] as const;
export type TabId = (typeof TABS)[number];
export const DEFAULT_PRESET: PresetName = 'reading-glass';
export const DEFAULT_TAB: TabId = 'text';
/** Longer `s` values are ignored (a sane bound for a hand-made link; real ones are a few hundred bytes). */
const MAX_PAYLOAD = 8000;
const MAX_LIGHTS = 8;

export interface Shared {
  preset: PresetName;
  overrides: Overrides;
  rendering: RenderingInput;
  tab: TabId;
}

interface Payload {
  o?: Overrides;
  r?: RenderingInput;
}

export function toBase64Url(text: string): string {
  let bin = '';
  for (const byte of new TextEncoder().encode(text)) bin += String.fromCharCode(byte);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(s: string): string {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

/** The query string (with `?`, or '' when everything is default) for a playground state. */
export function encodeState(s: Shared): string {
  const params = new URLSearchParams();
  params.set('preset', s.preset);
  const payload: Payload = {};
  if (Object.keys(s.overrides).length > 0) payload.o = s.overrides;
  if (Object.keys(s.rendering).length > 0) payload.r = s.rendering;
  if (payload.o || payload.r) params.set('s', toBase64Url(JSON.stringify(payload)));
  if (s.tab !== DEFAULT_TAB) params.set('tab', s.tab);
  return s.preset === DEFAULT_PRESET && !params.has('s') && !params.has('tab') ? '' : `?${params}`;
}

export interface Decoded {
  state: Shared;
  /** Human-readable problems: dropped fields and values the lens clamps. */
  notices: string[];
}

// ── Sanitizing ───────────────────────────────────────────────────────────────

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isColor = (v: unknown): v is string => typeof v === 'string' && v.length <= 40;
const oneOf =
  (...values: string[]) =>
  (v: unknown): boolean =>
    typeof v === 'string' && values.includes(v);
const orNull =
  (check: (v: unknown) => boolean) =>
  (v: unknown): boolean =>
    v === null || check(v);
const isRadius = (v: unknown): boolean => v === 'flat' || isLength(v);
const isCoord = (v: unknown): boolean => isNum(v) || (typeof v === 'string' && /^-?\d+(\.\d+)?%$/.test(v));

/** Copies the fields of `raw` that pass their check into a fresh object; reports the rest. */
class Sanitizer {
  readonly notices: string[] = [];

  drop(path: string, why = 'invalid value ignored'): void {
    this.notices.push(`${path}: ${why}`);
  }

  /** `checks` maps each allowed key to a validator, or to a nested sanitizer for objects. */
  fields(
    raw: unknown,
    path: string,
    checks: Record<string, (v: unknown, path: string) => unknown>,
  ): Rec | undefined {
    if (raw === undefined) return undefined;
    if (!isRecord(raw)) {
      this.drop(path);
      return undefined;
    }
    const out: Rec = {};
    for (const [key, v] of Object.entries(raw)) {
      const sub = `${path}.${key}`;
      const check = Object.hasOwn(checks, key) ? checks[key] : undefined;
      if (!check) {
        this.drop(sub, 'unknown field ignored');
        continue;
      }
      const value = check(v, sub);
      if (value !== undefined) out[key] = value;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }

  /** A leaf validator as a field check. */
  leaf(test: (v: unknown) => boolean): (v: unknown, path: string) => unknown {
    return (v, path) => {
      if (test(v)) return v;
      this.drop(path);
      return undefined;
    };
  }
}

function sanitizeSurface(s: Sanitizer, raw: unknown, path: string): unknown {
  return s.fields(raw, path, {
    radius: s.leaf(isRadius),
    fresnel: (v, p) => (v === null ? null : s.fields(v, p, { pitch: s.leaf(isLength) })),
  });
}

function sanitizeEdge(s: Sanitizer, raw: unknown, path: string): unknown {
  const type = isRecord(raw) ? raw.type : undefined;
  const checks: Record<string, Record<string, (v: unknown, p: string) => unknown>> = {
    round: { type: s.leaf(oneOf('round')), radius: s.leaf(isLength) },
    bevel: { type: s.leaf(oneOf('bevel')), width: s.leaf(isLength), angleDeg: s.leaf(isNum) },
    square: { type: s.leaf(oneOf('square')) },
  };
  const spec = typeof type === 'string' && Object.hasOwn(checks, type) ? checks[type] : undefined;
  if (!spec) {
    s.drop(path);
    return undefined;
  }
  const out = s.fields(raw, path, spec);
  // A union member is read whole: incomplete means invalid.
  if (!out || Object.keys(out).length !== Object.keys(spec).length) {
    s.drop(path, 'incomplete edge ignored');
    return undefined;
  }
  return out;
}

function sanitizeLight(s: Sanitizer, raw: unknown, path: string): Light | undefined {
  const type = isRecord(raw) ? raw.type : undefined;
  const common = {
    shape: s.leaf(oneOf('softbox', 'window', 'ring', 'bulb')),
    intensity: s.leaf(isNum),
    color: s.leaf(isColor),
  };
  if (type === 'directional') {
    return s.fields(raw, path, {
      type: s.leaf(oneOf('directional')),
      azimuthDeg: s.leaf(isNum),
      elevationDeg: s.leaf(isNum),
      sizeDeg: s.leaf(isNum),
      ...common,
    }) as Light | undefined;
  }
  if (type === 'positional') {
    return s.fields(raw, path, {
      type: s.leaf(oneOf('positional')),
      x: s.leaf(isCoord),
      y: s.leaf(isCoord),
      height: s.leaf(isLength),
      size: s.leaf(isLength),
      ...common,
    }) as Light | undefined;
  }
  s.drop(path);
  return undefined;
}

/** Rebuilds overrides from untrusted data, keeping only known fields of the right type. */
export function sanitizeOverrides(raw: unknown, notices: string[] = []): Overrides {
  const s = new Sanitizer();
  const out =
    s.fields(raw, 'overrides', {
      geometry: (v, p) =>
        s.fields(v, p, {
          outline: s.leaf(oneOf('circle')),
          diameter: s.leaf(isLength),
          edgeThickness: s.leaf(isLength),
          centerThickness: s.leaf(orNull(isLength)),
          front: (x, q) => sanitizeSurface(s, x, q),
          back: (x, q) => sanitizeSurface(s, x, q),
          edge: (x, q) => sanitizeEdge(s, x, q),
        }),
      material: (v, p) =>
        typeof v === 'string'
          ? s.leaf(isMaterialName)(v, p)
          : s.fields(v, p, {
              ior: s.leaf(isNum),
              abbe: s.leaf(isNum),
              absorption: (x, q) =>
                x === null ? null : s.fields(x, q, { color: s.leaf(isColor), density: s.leaf(isNum) }),
            }),
      placement: (v, p) => s.fields(v, p, { height: s.leaf(isLength) }),
      environment: (v, p) =>
        typeof v === 'string'
          ? s.leaf(isEnvironmentName)(v, p)
          : s.fields(v, p, {
              lights: (x, q) => {
                if (!Array.isArray(x)) {
                  s.drop(q);
                  return undefined;
                }
                if (x.length > MAX_LIGHTS) s.drop(q, `only the first ${MAX_LIGHTS} lights kept`);
                return x
                  .slice(0, MAX_LIGHTS)
                  .map((l, i) => sanitizeLight(s, l, `${q}[${i}]`))
                  .filter((l) => l !== undefined);
              },
              room: (x, q) =>
                s.fields(x, q, {
                  ceiling: s.leaf(isNum),
                  walls: s.leaf(isNum),
                  floor: s.leaf(isNum),
                  horizonDeg: s.leaf(isNum),
                }),
            }),
      wear: (v, p) => s.fields(v, p, { scratches: s.leaf(isNum), dust: s.leaf(isNum) }),
    }) ?? {};
  notices.push(...s.notices.map((n) => n.replace(/^overrides\./, '')));
  return out as Overrides;
}

export function sanitizeRendering(raw: unknown, notices: string[] = []): RenderingInput {
  const s = new Sanitizer();
  const out =
    s.fields(raw, 'rendering', {
      quality: s.leaf(oneOf('low', 'medium', 'high')),
      mode: s.leaf(oneOf('auto', 'backdrop', 'scope', 'mirror')),
      layers: (v, p) => s.fields(v, p, Object.fromEntries(LAYER_KEYS.map((k) => [k, s.leaf(isBool)]))),
    }) ?? {};
  notices.push(...s.notices);
  return pruneRendering(out as RenderingInput);
}

/** Parses a query string (`location.search`). Never throws. */
export function decodeState(search: string): Decoded {
  const params = new URLSearchParams(search);
  const notices: string[] = [];
  const rawPreset = params.get('preset');
  let preset = DEFAULT_PRESET;
  if (rawPreset !== null) {
    if (isPresetName(rawPreset)) preset = rawPreset;
    else notices.push(`preset: unknown preset ignored`);
  }
  const rawTab = params.get('tab');
  const tab = TABS.find((t) => t === rawTab) ?? DEFAULT_TAB;

  let overrides: Overrides = {};
  let rendering: RenderingInput = {};
  const s = params.get('s');
  if (s !== null) {
    let payload: unknown;
    try {
      if (s.length > MAX_PAYLOAD) throw new Error('too long');
      payload = JSON.parse(fromBase64Url(s));
    } catch {
      notices.push('The shared settings in this link could not be read; showing the preset instead.');
    }
    if (payload !== undefined) {
      if (isRecord(payload)) {
        overrides = prune(preset, sanitizeOverrides(payload.o, notices));
        rendering = sanitizeRendering(payload.r, notices);
      } else notices.push('The shared settings in this link could not be read; showing the preset instead.');
    }
  }
  // Range problems: the lens clamps these; list them so the link's author knows.
  for (const issue of resolveParams(toParamsInput(preset, overrides, rendering)).issues) {
    notices.push(`${issue.path}: ${issue.message}`);
  }
  return { state: { preset, overrides, rendering, tab }, notices };
}
