/**
 * The controls schema (04-demo §4): labels, groups, units, slider ranges and scales for every lens parameter.
 * This is UI metadata only. Slider ranges are what's comfortable to drag, not what's valid: core's
 * `resolveParams` owns validity (the number boxes accept anything and core clamps it).
 *
 * `ParamPath` is derived from core's types, and `satisfies` checks below keep the schema in sync with them: a new
 * field in core fails the typecheck of `PARAM_PATHS` until the schema covers it (test/schema.test.ts).
 * A few paths are edited by a dedicated panel instead of a generated control (`PANEL_PATHS`, e.g. the debug
 * Layers panel for `rendering.layers`); the test checks that every path is covered exactly once, by one or the
 * other.
 */
import type {
  Absorption,
  Edge,
  EnvironmentName,
  GeometryOverrides,
  Layers,
  Light,
  LightShape,
  MaterialName,
  Placement,
  Quality,
  Rendering,
  Room,
  Surface,
  Wear,
} from '@mohanyin/diopter';
import { ENVIRONMENT_NAMES, MATERIAL_NAMES } from './lib/params';

export type Group = 'Placement' | 'Material' | 'Surface wear' | 'Geometry' | 'Environment' | 'Rendering';
/** The sidebar's order (after the preset): height first, since it changes the image most. */
export const GROUPS: Group[] = [
  'Placement',
  'Material',
  'Surface wear',
  'Geometry',
  'Environment',
  'Rendering',
];

type SurfaceKey = 'front' | 'back';
/** Every editable path of the params, from core's types. */
export type ParamPath =
  | `geometry.${Exclude<keyof GeometryOverrides, SurfaceKey>}`
  | `geometry.${SurfaceKey}.${keyof Surface}`
  | 'material'
  | `material.${'ior' | 'abbe' | 'absorption'}`
  | `placement.${keyof Placement}`
  | 'environment'
  | 'environment.lights'
  | `environment.room.${keyof Room}`
  | `wear.${keyof Wear}`
  | `rendering.${keyof Rendering}`;

/**
 * One entry per ParamPath: adding a field to core breaks this record until it's listed (and covered, by the schema
 * or by `PANEL_PATHS`).
 */
export const PARAM_PATHS: Record<ParamPath, true> = {
  'geometry.outline': true,
  'geometry.diameter': true,
  'geometry.edgeThickness': true,
  'geometry.centerThickness': true,
  'geometry.edge': true,
  'geometry.front.radius': true,
  'geometry.front.fresnel': true,
  'geometry.back.radius': true,
  'geometry.back.fresnel': true,
  material: true,
  'material.ior': true,
  'material.abbe': true,
  'material.absorption': true,
  'placement.height': true,
  environment: true,
  'environment.lights': true,
  'environment.room.ceiling': true,
  'environment.room.walls': true,
  'environment.room.floor': true,
  'environment.room.horizonDeg': true,
  'wear.scratches': true,
  'wear.dust': true,
  'rendering.quality': true,
  'rendering.mode': true,
  'rendering.layers': true,
};

/** Paths edited by a dedicated panel rather than a schema control (debug options that don't fork the preset). */
export const PANEL_PATHS: Partial<Record<ParamPath, string>> = {
  'rendering.layers': 'Debug → Layers',
};

/** The Layers panel's toggles (DEMO-S1), one per key of core's `Layers`. */
export const LAYER_FIELDS: Record<keyof Layers, { label: string; help: string }> = {
  refraction: { label: 'Refraction', help: 'The magnified page. Off: the glass turns black.' },
  tint: { label: 'Tint', help: 'Absorption and reflection losses through the glass.' },
  shadow: { label: 'Shadow and caustic', help: 'The shadow ring and the bright focused light on the page.' },
  reflections: {
    label: 'Reflections',
    help: 'The WebGL layer: reflections, glints, the rim, scratches and dust.',
  },
};

export interface NumberSpec {
  min: number;
  max: number;
  step: number;
  /** `log` with `min: 0` uses log(1 + v/knee), so 0 stays reachable. */
  scale: 'linear' | 'log';
  knee?: number;
  unit?: string;
}

export interface Option<V extends string = string> {
  value: V;
  label: string;
}

/** A field inside an object value (an optional's or a union member's sub-form). */
export type SubField =
  | ({ key: string; label: string; kind: 'number' | 'length' } & NumberSpec)
  | { key: string; label: string; kind: 'color' }
  | { key: string; label: string; kind: 'enum'; options: Option[] };

interface Common {
  path: ParamPath;
  group: Group;
  label: string;
  help?: string;
}

export interface UnionOption {
  value: string;
  label: string;
  /** The value this member starts from when picked (seeded from the previous value where it fits). */
  make: (prev: unknown) => unknown;
  fields: SubField[];
}

export type Field =
  | (Common & { kind: 'number' | 'length' } & NumberSpec)
  | (Common & { kind: 'enum'; options: Option[]; disabled?: boolean })
  /** A select that replaces the whole group with built-in data (a material or environment name). */
  | (Common & { kind: 'named'; options: Option[] })
  | (Common & { kind: 'color' })
  | (Common & { kind: 'toggle' })
  /** A toggle wrapping a sub-form: off = `null`. `value` reads the scalar form (centre thickness) when set. */
  | (Common & { kind: 'optional'; whenOn: unknown; fields: SubField[]; scalar?: SubField })
  /** A select that swaps a sub-form; `match` tells which member a value is. */
  | (Common & { kind: 'union'; options: UnionOption[]; match: (v: unknown) => string })
  | (Common & { kind: 'lights' });

const radius = (surface: SurfaceKey, label: string): Field => ({
  path: `geometry.${surface}.radius`,
  group: 'Geometry',
  label,
  kind: 'union',
  help: 'Radius of curvature. Convex bulges outwards, concave dips inwards.',
  match: (v) => (v === 'flat' ? 'flat' : typeof v === 'number' && v < 0 ? 'concave' : 'convex'),
  options: [
    {
      value: 'convex',
      label: 'Convex',
      make: (prev) => (typeof prev === 'number' && prev !== 0 ? Math.abs(prev) : 100),
      fields: [{ key: '', label: 'Radius', kind: 'length', min: 3, max: 2000, step: 0.1, scale: 'log' }],
    },
    {
      value: 'concave',
      label: 'Concave',
      make: (prev) => (typeof prev === 'number' && prev !== 0 ? -Math.abs(prev) : -100),
      fields: [{ key: '', label: 'Radius', kind: 'length', min: 3, max: 2000, step: 0.1, scale: 'log' }],
    },
    { value: 'flat', label: 'Flat', make: () => 'flat', fields: [] },
  ],
});

const fresnel = (surface: SurfaceKey, label: string): Field => ({
  path: `geometry.${surface}.fresnel`,
  group: 'Geometry',
  label,
  kind: 'optional',
  help: 'Concentric rings of constant pitch: the surface keeps its power but collapses into a thin sheet.',
  whenOn: { pitch: 0.5 },
  fields: [{ key: 'pitch', label: 'Ring pitch', kind: 'length', min: 0.1, max: 5, step: 0.01, scale: 'log' }],
});

const SHAPES: Option<LightShape>[] = [
  { value: 'softbox', label: 'Softbox' },
  { value: 'window', label: 'Window' },
  { value: 'ring', label: 'Ring' },
  { value: 'bulb', label: 'Bulb' },
];

const QUALITIES: Option<Quality>[] = [
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
];

const MODES: Option<Rendering['mode']>[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'backdrop', label: 'Backdrop (Chromium)' },
  { value: 'scope', label: 'Scope (every browser)' },
  { value: 'mirror', label: 'Mirror (Firefox)' },
];

const nameOptions = <T extends string>(names: T[]): Option<T>[] =>
  names.map((value) => ({ value, label: value.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()) }));

export const MATERIAL_OPTIONS: Option<MaterialName>[] = nameOptions(MATERIAL_NAMES);
export const ENVIRONMENT_OPTIONS: Option<EnvironmentName>[] = nameOptions(ENVIRONMENT_NAMES);

const absorptionFields = [
  { key: 'color', label: 'Colour after 10 mm', kind: 'color' },
  { key: 'density', label: 'Density', kind: 'number', min: 0, max: 20, step: 0.01, scale: 'log', knee: 0.2 },
] as const satisfies readonly (SubField & { key: keyof Absorption })[];

export const schema: Field[] = [
  // ── Material ──
  {
    path: 'material',
    group: 'Material',
    label: 'Material',
    kind: 'named',
    options: MATERIAL_OPTIONS,
    help: 'Loads a built-in material. Editing a value below makes it custom.',
  },
  {
    path: 'material.ior',
    group: 'Material',
    label: 'Refractive index (n_d)',
    kind: 'number',
    min: 1,
    max: 2.6,
    step: 0.001,
    scale: 'linear',
  },
  {
    path: 'material.abbe',
    group: 'Material',
    label: 'Abbe number (V_d)',
    kind: 'number',
    min: 10,
    max: 120,
    step: 0.1,
    scale: 'log',
    help: 'Lower = more colour fringing.',
  },
  {
    path: 'material.absorption',
    group: 'Material',
    label: 'Absorption tint',
    kind: 'optional',
    whenOn: { color: '#e8f4ee', density: 1 },
    fields: [...absorptionFields],
  },
  {
    path: 'wear.scratches',
    group: 'Surface wear',
    label: 'Scratches',
    kind: 'number',
    min: 0,
    max: 1,
    step: 0.01,
    scale: 'linear',
    help: 'Fine polishing scratches. They show where light catches them.',
  },
  {
    path: 'wear.dust',
    group: 'Surface wear',
    label: 'Dust',
    kind: 'number',
    min: 0,
    max: 1,
    step: 0.01,
    scale: 'linear',
    help: 'Dust specks on the glass. 0 = pristine.',
  },
  // ── Geometry ──
  {
    path: 'geometry.outline',
    group: 'Geometry',
    label: 'Outline',
    kind: 'enum',
    options: [{ value: 'circle', label: 'Circle' }],
    disabled: true,
    help: 'Circles only for now.',
  },
  {
    path: 'geometry.diameter',
    group: 'Geometry',
    label: 'Diameter',
    kind: 'length',
    min: 4,
    max: 200,
    step: 0.1,
    scale: 'log',
  },
  radius('front', 'Front surface'),
  fresnel('front', 'Front Fresnel rings'),
  radius('back', 'Back surface'),
  fresnel('back', 'Back Fresnel rings'),
  {
    path: 'geometry.edgeThickness',
    group: 'Geometry',
    label: 'Edge thickness',
    kind: 'length',
    min: 0,
    max: 40,
    step: 0.1,
    scale: 'log',
    knee: 1,
  },
  {
    path: 'geometry.centerThickness',
    group: 'Geometry',
    label: 'Centre thickness',
    kind: 'optional',
    help: 'Scales both curvatures so the centre is this thick (instead of following from the radii).',
    whenOn: 10,
    fields: [],
    scalar: { key: '', label: 'Thickness', kind: 'length', min: 0.5, max: 80, step: 0.1, scale: 'log' },
  },
  {
    path: 'geometry.edge',
    group: 'Geometry',
    label: 'Edge profile',
    kind: 'union',
    help: 'A rounded rim gives the mirror-like edge.',
    match: (v) => (v as Edge).type,
    options: [
      {
        value: 'round',
        label: 'Rounded',
        make: () => ({ type: 'round', radius: 2 }) satisfies Edge,
        fields: [
          {
            key: 'radius',
            label: 'Radius',
            kind: 'length',
            min: 0,
            max: 20,
            step: 0.05,
            scale: 'log',
            knee: 0.5,
          },
        ],
      },
      {
        value: 'bevel',
        label: 'Bevel',
        make: () => ({ type: 'bevel', width: 2, angleDeg: 45 }) satisfies Edge,
        fields: [
          {
            key: 'width',
            label: 'Width',
            kind: 'length',
            min: 0,
            max: 20,
            step: 0.05,
            scale: 'log',
            knee: 0.5,
          },
          {
            key: 'angleDeg',
            label: 'Angle',
            kind: 'number',
            min: 0,
            max: 90,
            step: 0.5,
            scale: 'linear',
            unit: '°',
          },
        ],
      },
      { value: 'square', label: 'Square', make: () => ({ type: 'square' }) satisfies Edge, fields: [] },
    ],
  },
  // ── Placement ──
  {
    path: 'placement.height',
    group: 'Placement',
    label: 'Height above the page',
    kind: 'length',
    min: 0,
    max: 300,
    step: 0.1,
    scale: 'log',
    knee: 2,
  },
  // ── Environment ──
  {
    path: 'environment',
    group: 'Environment',
    label: 'Environment',
    kind: 'named',
    options: ENVIRONMENT_OPTIONS,
    help: 'Loads built-in lights and room. Editing a value below makes it custom.',
  },
  { path: 'environment.lights', group: 'Environment', label: 'Lights', kind: 'lights' },
  {
    path: 'environment.room.ceiling',
    group: 'Environment',
    label: 'Ceiling brightness',
    kind: 'number',
    min: 0,
    max: 3,
    step: 0.01,
    scale: 'log',
    knee: 0.1,
  },
  {
    path: 'environment.room.walls',
    group: 'Environment',
    label: 'Wall brightness',
    kind: 'number',
    min: 0,
    max: 3,
    step: 0.01,
    scale: 'log',
    knee: 0.1,
  },
  {
    path: 'environment.room.floor',
    group: 'Environment',
    label: 'Floor brightness',
    kind: 'number',
    min: 0,
    max: 3,
    step: 0.01,
    scale: 'log',
    knee: 0.1,
  },
  {
    path: 'environment.room.horizonDeg',
    group: 'Environment',
    label: 'Horizon elevation',
    kind: 'number',
    min: -90,
    max: 90,
    step: 1,
    scale: 'linear',
    unit: '°',
  },
  // ── Rendering ──
  { path: 'rendering.quality', group: 'Rendering', label: 'Quality', kind: 'enum', options: QUALITIES },
  {
    path: 'rendering.mode',
    group: 'Rendering',
    label: 'Sampling mode',
    kind: 'enum',
    options: MODES,
    help: 'Re-creates the lens. Auto picks backdrop in Chromium and scope elsewhere.',
  },
];

/** Sub-forms of one light, per type (keys checked against core's Light). */
type DirectionalKey = Exclude<keyof Extract<Light, { type: 'directional' }>, 'type'>;
type PositionalKey = Exclude<keyof Extract<Light, { type: 'positional' }>, 'type'>;

export const LIGHT_FIELDS: {
  directional: (SubField & { key: DirectionalKey })[];
  positional: (SubField & { key: PositionalKey })[];
} = {
  directional: [
    {
      key: 'azimuthDeg',
      label: 'Azimuth',
      kind: 'number',
      min: 0,
      max: 360,
      step: 1,
      scale: 'linear',
      unit: '°',
    },
    {
      key: 'elevationDeg',
      label: 'Elevation',
      kind: 'number',
      min: 0,
      max: 90,
      step: 1,
      scale: 'linear',
      unit: '°',
    },
    {
      key: 'sizeDeg',
      label: 'Size',
      kind: 'number',
      min: 0,
      max: 180,
      step: 0.1,
      scale: 'log',
      knee: 2,
      unit: '°',
    },
    { key: 'shape', label: 'Shape', kind: 'enum', options: SHAPES },
    {
      key: 'intensity',
      label: 'Intensity',
      kind: 'number',
      min: 0,
      max: 1000,
      step: 0.1,
      scale: 'log',
      knee: 1,
    },
    { key: 'color', label: 'Colour', kind: 'color' },
  ],
  positional: [
    {
      key: 'x',
      label: 'X',
      kind: 'number',
      min: 0,
      max: 100,
      step: 0.5,
      scale: 'linear',
      unit: '% of viewport',
    },
    {
      key: 'y',
      label: 'Y',
      kind: 'number',
      min: 0,
      max: 100,
      step: 0.5,
      scale: 'linear',
      unit: '% of viewport',
    },
    { key: 'height', label: 'Height', kind: 'length', min: 10, max: 3000, step: 1, scale: 'log' },
    { key: 'size', label: 'Size', kind: 'length', min: 1, max: 1000, step: 1, scale: 'log' },
    { key: 'shape', label: 'Shape', kind: 'enum', options: SHAPES },
    {
      key: 'intensity',
      label: 'Intensity',
      kind: 'number',
      min: 0,
      max: 1000,
      step: 0.1,
      scale: 'log',
      knee: 1,
    },
    { key: 'color', label: 'Colour', kind: 'color' },
  ],
};

export function fieldsIn(group: Group): Field[] {
  return schema.filter((f) => f.group === group);
}

// ── Slider scales ────────────────────────────────────────────────────────────

/** Slider positions run 0…SLIDER_STEPS. */
export const SLIDER_STEPS = 1000;

export function toSlider(v: number, s: NumberSpec): number {
  const x = Math.min(s.max, Math.max(s.min, v));
  let t: number;
  if (s.scale === 'linear') t = (x - s.min) / (s.max - s.min);
  else if (s.min > 0) t = Math.log(x / s.min) / Math.log(s.max / s.min);
  else {
    const k = s.knee ?? 1;
    t = Math.log1p((x - s.min) / k) / Math.log1p((s.max - s.min) / k);
  }
  return Math.round(t * SLIDER_STEPS);
}

export function fromSlider(pos: number, s: NumberSpec): number {
  const t = pos / SLIDER_STEPS;
  let v: number;
  if (s.scale === 'linear') v = s.min + t * (s.max - s.min);
  else if (s.min > 0) v = s.min * (s.max / s.min) ** t;
  else {
    const k = s.knee ?? 1;
    v = s.min + k * Math.expm1(t * Math.log1p((s.max - s.min) / k));
  }
  return roundTo(v, s.step);
}

export function roundTo(v: number, step: number): number {
  const decimals = Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));
  return Number((Math.round(v / step) * step).toFixed(decimals));
}
