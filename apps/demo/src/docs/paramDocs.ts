/**
 * Rows for the parameter tables on /docs/api, generated from the playground's schema (src/schema.ts) so the docs
 * and the controls can't drift apart. Pure data (no React, no DOM), unit-tested in test/docs.test.ts.
 *
 * - Values: the schema's slider ranges (what's comfortable, not what's valid: core clamps only impossible values),
 *   enum options, and one example per union member, built with the member's own `make()`.
 * - Defaults: what a lens gets with no options at all, i.e. the default preset's values, then core's defaults
 *   (rendering, wear).
 * - Notes: the schema's help, or a docs note where the playground's wording ("Editing a value below…") doesn't
 *   fit an API reference.
 */
import { type PresetName, presets, resolveParams } from '@mohanyin/diopter';
import { expandPreset, getAt } from '../lib/params';
import {
  type Field,
  type Group,
  LAYER_FIELDS,
  LIGHT_FIELDS,
  type NumberSpec,
  PANEL_PATHS,
  type ParamPath,
  type SubField,
  schema,
} from '../schema';

/** The preset `createMagnifier({})` uses. */
export const DEFAULT_PRESET: PresetName = 'reading-glass';

/** A piece of a table cell: an optional label, a code literal and plain text, in that order. */
export interface Part {
  label?: string;
  code?: string;
  text?: string;
}

export interface ParamRow {
  /** Dotted path into the params, e.g. `geometry.front.radius`. */
  path: string;
  /** The playground's label for the field. */
  label: string;
  /** The values the field takes, one alternative per entry. */
  values: Part[];
  default: Part;
  /** Plain text; `backticks` mark code. */
  help: string;
}

/** Docs-specific notes, replacing the schema's help for these paths. */
const NOTES: Partial<Record<ParamPath, string>> = {
  material: "A built-in material by name, or an object merged field by field over the preset's material.",
  'material.absorption':
    "The colour white light turns after 10 mm of glass; `density` multiplies the effect. `null` removes a preset's tint.",
  'geometry.front.radius':
    'The surface facing the viewer. Positive = convex seen from outside the glass (a biconvex lens has two positive radii), negative = concave.',
  'geometry.back.radius': 'The surface facing the page. Same sign rule as the front.',
  'geometry.front.fresnel':
    "Concentric rings of constant pitch: the surface keeps its power but collapses into a thin sheet. `null` removes a preset's rings.",
  'geometry.back.fresnel': 'Fresnel rings on the back surface, as for the front.',
  'geometry.edgeThickness':
    'Glass thickness at the rim. The centre thickness follows from the radii unless `centerThickness` is set.',
  'geometry.centerThickness':
    "Scales both curvatures so the centre is this thick, instead of following from the radii. `null` removes a preset's value.",
  'geometry.edge':
    'The rim profile; a rounded rim gives the mirror-like edge. Replaced whole, never merged: give every field of the member.',
  'placement.height':
    "Gap between the page and the lens's lowest point; 0 = resting on the page. Magnification follows from it, and past the focal point the image flips.",
  environment:
    "A built-in environment by name, or `{ lights, room }`: `lights` replaces the preset's list, `room` merges field by field.",
  'environment.lights':
    "Directional lights (at infinity) or positional ones (over the viewport). Replaces the preset's list whole.",
  'environment.room.ceiling': "The reflected room's ceiling, relative to page white.",
  'environment.room.walls':
    'The walls, relative to page white. Dark walls give a defined rim on white pages.',
  'environment.room.floor': 'The floor, relative to page white.',
  'environment.room.horizonDeg': 'Elevation of the horizon between the walls and the floor.',
  'rendering.quality':
    '`low` drops the blur and the rim and back-surface reflections; `medium` drops the back-surface reflection.',
  'rendering.mode':
    "Read once, when the lens is created (`<Magnifier>` re-creates it). `auto` picks backdrop in Chromium and scope elsewhere; `mirror` is Firefox's opt-in.",
};

type LightType = keyof typeof LIGHT_FIELDS;

/** Notes for the fields of one light (the schema has no help for them). */
const LIGHT_NOTES: Record<string, string> = {
  azimuthDeg: 'Where the light comes from: 0° = the top of the viewport, increasing clockwise.',
  elevationDeg: 'Angle above the page: 90° = straight overhead.',
  sizeDeg: 'Angular size of the light.',
  shape: 'What the light looks like in reflections.',
  intensity: 'Relative to page white (1 = as bright as the page).',
  color: 'Optional. Default white.',
  x: 'A number is viewport CSS px; a string such as `"30%"` is a share of the viewport.',
  y: 'As `x`, from the top.',
  height: 'Height of the light above the page.',
  size: 'Size of the light.',
};

/** Which table a path that isn't in the schema (edited by a dedicated panel) belongs to. */
const ROOT_GROUP: Record<string, Group> = {
  material: 'Material',
  wear: 'Surface wear',
  geometry: 'Geometry',
  placement: 'Placement',
  environment: 'Environment',
  rendering: 'Rendering',
};

// ── Formatting ───────────────────────────────────────────────────────────────

/** A number for display, with a typographic minus. */
export function num(v: number): string {
  return String(v).replace('-', '−');
}

/** A unit suffix: symbols stick to the number (`90°`), words get a space (`4 mm`). */
function withUnit(text: string, unit: string | undefined): string {
  if (!unit) return text;
  return /^[°%]$/.test(unit) ? `${text}${unit}` : `${text} ${unit}`;
}

const unitOf = (spec: NumberSpec, kind: string): string | undefined => (kind === 'length' ? 'mm' : spec.unit);

/** A slider range, e.g. `4…200 mm` or `−90…90°`. */
export function formatRange(spec: NumberSpec, kind: string): string {
  return withUnit(`${num(spec.min)}…${num(spec.max)}`, unitOf(spec, kind));
}

/** A value as a JavaScript literal: strings single-quoted, objects on one line. */
export function literal(v: unknown): string {
  if (typeof v === 'string') return `'${v}'`;
  if (Array.isArray(v)) return `[${v.map(literal).join(', ')}]`;
  if (v !== null && typeof v === 'object') {
    const entries = Object.entries(v).filter(([, x]) => x !== undefined);
    return entries.length ? `{ ${entries.map(([k, x]) => `${k}: ${literal(x)}`).join(', ')} }` : '{}';
  }
  return String(v);
}

/** Option values as a union, e.g. `'high' | 'medium' | 'low'`. */
const union = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(' | ');

const COLOUR = 'a colour: hex or rgb()';

/** The values of a sub-field: an option union, a colour or a range. */
function subValues(f: SubField): Part {
  if (f.kind === 'enum') return { code: union(f.options.map((o) => o.value)) };
  if (f.kind === 'color') return { text: COLOUR };
  return { text: formatRange(f, f.kind) };
}

/** A sub-field in a few words: `pitch 0.1…5 mm`, `color: a colour`. The value itself (key '') uses its label. */
function subField(f: SubField): string {
  const name = f.key || f.label.toLowerCase();
  if (f.kind === 'enum') return `${name}: ${union(f.options.map((o) => o.value))}`;
  if (f.kind === 'color') return `${name}: a colour`;
  return `${name} ${formatRange(f, f.kind)}`;
}

/** The values a schema field takes, one part per alternative. */
export function fieldValues(f: Field): Part[] {
  switch (f.kind) {
    case 'number':
    case 'length':
      return [{ text: formatRange(f, f.kind) }];
    case 'enum':
      return [{ code: union(f.options.map((o) => o.value)) }];
    case 'named':
      return [{ code: union(f.options.map((o) => o.value)) }, { text: 'or an object: the fields below' }];
    case 'color':
      return [{ text: COLOUR }];
    case 'toggle':
      return [{ code: 'true | false' }];
    case 'optional': {
      const on: Part = f.scalar
        ? subValues(f.scalar)
        : { code: `{ ${f.fields.map((s) => s.key).join(', ')} }`, text: f.fields.map(subField).join(', ') };
      return [on, { code: 'null', text: 'none' }];
    }
    case 'union':
      return f.options.map((o) => {
        const part: Part = { label: o.label, code: literal(o.make(undefined)) };
        if (o.fields.length) part.text = o.fields.map(subField).join(', ');
        return part;
      });
    case 'lights':
      return [{ code: 'Light[]', text: 'see Lights below' }];
    default:
      return [];
  }
}

/** The spec of a field's plain-number form: its own, or the sub-field that edits the value itself (key ''). */
function scalarOf(f: Field | SubField | undefined): (NumberSpec & { kind: string }) | undefined {
  if (!f) return undefined;
  if ('min' in f) return f;
  if (f.kind === 'optional') return f.scalar && 'min' in f.scalar ? f.scalar : undefined;
  if (f.kind === 'union') {
    for (const o of f.options) for (const s of o.fields) if (s.key === '' && 'min' in s) return s;
  }
  return undefined;
}

/** A default value for the Default column. */
export function formatDefault(v: unknown, f?: Field | SubField): Part {
  if (v === undefined) return { text: '—' };
  if (v === null) return { text: 'none' };
  if (Array.isArray(v)) return { text: `${v.length} ${v.length === 1 ? 'light' : 'lights'}` };
  if (typeof v === 'number') {
    const spec = scalarOf(f);
    return { text: spec ? withUnit(num(v), unitOf(spec, spec.kind)) : num(v) };
  }
  if (typeof v === 'string' && f && (f.kind === 'length' || f.kind === 'color')) return { text: v };
  return { code: literal(v) };
}

// ── Defaults ─────────────────────────────────────────────────────────────────

/** Default values, highest priority first: the default preset as written, expanded, then core's resolved params. */
const DEFAULT_SOURCES: unknown[] = [
  presets[DEFAULT_PRESET],
  expandPreset(DEFAULT_PRESET),
  resolveParams({}).params,
];

/** The value a lens with no options has at `path`. */
export function defaultAt(path: string): unknown {
  for (const source of DEFAULT_SOURCES) {
    const v = getAt(source, path);
    if (v !== undefined) return v;
  }
  return undefined;
}

// ── Rows ─────────────────────────────────────────────────────────────────────

function fieldRow(f: Field): ParamRow {
  return {
    path: f.path,
    label: f.label,
    values: fieldValues(f),
    default: formatDefault(defaultAt(f.path), f),
    help: NOTES[f.path] ?? f.help ?? '',
  };
}

/** Rows for a path edited by a panel instead of a schema control. `rendering.layers` expands to one row per layer. */
function panelRows(path: ParamPath, panel: string): ParamRow[] {
  if (path === 'rendering.layers') {
    return (Object.keys(LAYER_FIELDS) as (keyof typeof LAYER_FIELDS)[]).map((key) => {
      const p = `rendering.layers.${key}`;
      return {
        path: p,
        label: LAYER_FIELDS[key].label,
        values: [{ code: 'true | false' }],
        default: formatDefault(defaultAt(p)),
        help: LAYER_FIELDS[key].help,
      };
    });
  }
  return [
    { path, label: panel, values: [], default: formatDefault(defaultAt(path)), help: NOTES[path] ?? '' },
  ];
}

/** Every documented field of one group, in the schema's order, then the panel-edited ones. */
export function paramRows(group: Group): ParamRow[] {
  const rows = schema.filter((f) => f.group === group).map(fieldRow);
  const inSchema = new Set<string>(schema.map((f) => f.path));
  for (const [path, panel] of Object.entries(PANEL_PATHS) as [ParamPath, string][]) {
    if (inSchema.has(path) || ROOT_GROUP[path.split('.')[0]!] !== group) continue;
    rows.push(...panelRows(path, panel));
  }
  return rows;
}

/** The fields of one light type, from the schema's light editor. */
export function lightRows(type: LightType): ParamRow[] {
  return LIGHT_FIELDS[type].map((f) => ({
    path: f.key,
    label: f.label,
    values: [subValues(f)],
    default: { text: '' },
    help: LIGHT_NOTES[f.key] ?? '',
  }));
}

/** Splits `backtick` code spans out of a note: even indexes are text, odd ones code. */
export function splitCode(text: string): string[] {
  return text.split('`');
}
