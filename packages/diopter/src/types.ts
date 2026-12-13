/**
 * Public types. See docs/plans/02-core.md §2.1.
 *
 * Units: plain numbers are millimetres; CSS length strings are accepted anywhere a `Length` is (DEC-G).
 * Positions are viewport CSS px of the lens centre.
 */

/** A length: a number in mm, or a CSS absolute length string such as `"240px"` or `"1.5in"`. */
export type Length = number | `${number}${'px' | 'mm' | 'cm' | 'in' | 'pt' | 'pc' | 'Q'}`;

export type PresetName =
  | 'reading-glass'
  | 'jewelers-loupe'
  | 'plastic-magnifier'
  | 'fresnel-sheet'
  | 'water-droplet'
  | 'glass-marble'
  | 'liquid-glass';

export type MaterialName =
  'water' | 'fused-silica' | 'pmma' | 'bk7' | 'polycarbonate' | 'sapphire' | 'sf11' | 'diamond' | 'achromat';

/** Built-in environments. All use directional lights only (DEC-H). */
export type EnvironmentName = 'studio' | 'window' | 'desk-lamp' | 'ring-light';

/** How the lens samples the page (DEC-A). */
export type Mode = 'backdrop' | 'scope' | 'mirror' | 'none';

/** Why nothing renders. */
export type UnsupportedReason = 'needs-scope' | 'no-svg-filters' | 'csp';

/** One lens surface. `radius > 0` is convex seen from outside the glass (so a biconvex lens has two positive radii). */
export interface Surface {
  radius: Length | 'flat';
  /** Fresnel rings of constant radial pitch (DEC-Fresnel). `null` in an override removes a preset's rings. */
  fresnel?: { pitch: Length } | null | undefined;
}

/** The rim profile. A rounded edge produces the mirror-like rim (FACT-8). */
export type Edge =
  { type: 'round'; radius: Length } | { type: 'bevel'; width: Length; angleDeg: number } | { type: 'square' };

export interface Geometry {
  /** v1 supports circles only (CORE-C2 adds more later). */
  outline: 'circle';
  diameter: Length;
  /** The surface facing the viewer. */
  front: Surface;
  /** The surface facing the page. */
  back: Surface;
  /** Glass thickness at the rim. Centre thickness follows from the sags unless `centerThickness` is set. */
  edgeThickness: Length;
  /** Optional alternative to radii (CORE-M2): both curvatures are scaled so the centre is this thick. */
  centerThickness?: Length | undefined;
  edge: Edge;
}

export interface Absorption {
  /** The colour white light becomes after 10 mm of glass (`#rgb`, `#rrggbb`, `rgb(r g b)` or `rgb(r, g, b)`). */
  color: string;
  /** Multiplies the absorption coefficient (1 = as specified by `color`). */
  density: number;
}

export interface Material {
  /** Refractive index at 587.6 nm (n_d). */
  ior: number;
  /** Abbe number V_d. Higher = less colour fringing. */
  abbe: number;
  /** `null` in an override removes a preset's tint. */
  absorption?: Absorption | null | undefined;
}

export interface Placement {
  /** Gap between the page and the lens's lowest point. 0 = resting on the page. */
  height: Length;
}

export type LightShape = 'softbox' | 'window' | 'ring' | 'bulb';

/**
 * A light. Intensities are relative to page white (1 = as bright as the page).
 * Directional azimuth: 0° = light coming from the top of the viewport, increasing clockwise.
 * Positional x/y are viewport CSS px or percentages of the viewport (DEC-H).
 */
export type Light =
  | {
      type: 'directional';
      azimuthDeg: number;
      elevationDeg: number;
      /** Angular size of the light. */
      sizeDeg: number;
      shape: LightShape;
      intensity: number;
      color?: string | undefined;
    }
  | {
      type: 'positional';
      x: number | `${number}%`;
      y: number | `${number}%`;
      /** Height of the light above the page. */
      height: Length;
      size: Length;
      shape: LightShape;
      intensity: number;
      color?: string | undefined;
    };

/** A simple studio room reflected by the glass. Brightness relative to page white. */
export interface Room {
  ceiling: number;
  walls: number;
  floor: number;
  /** Elevation of the horizon between walls and floor, in degrees. */
  horizonDeg: number;
}

export interface Environment {
  lights: Light[];
  room: Room;
}

export type Quality = 'low' | 'medium' | 'high';

/** Which of the lens's layers draw (debug views, CORE-S3). All on by default. */
export interface Layers {
  /** The refracted page. Off: the glass is black, so the other layers show alone ("reflections only"). */
  refraction: boolean;
  /** Absorption and Fresnel losses through the glass. Off: the glass passes all light. */
  tint: boolean;
  /** Shadow and caustic on the page. */
  shadow: boolean;
  /** The WebGL layer: reflections, glints, the rim's total internal reflection, scratches and dust. */
  reflections: boolean;
}

export interface Rendering {
  /** Default `'high'` (§7 of the core plan). */
  quality: Quality;
  /**
   * Default `'auto'`. `'mirror'` is the opt-in Firefox mode (DEC-L).
   * Read once, by `createMagnifier`: changing it through `update`/`setParams` has no effect (re-create the lens;
   * `<Magnifier>` does this for you).
   */
  mode: 'auto' | 'backdrop' | 'scope' | 'mirror';
  /** Which layers draw. Default: all. */
  layers: Layers;
}

/** Surface wear, drawn by the reflection layer: it shows where light catches it. 0 = pristine. */
export interface Wear {
  /** Fine polishing scratches, 0…1. */
  scratches: number;
  /** Dust specks, 0…1. */
  dust: number;
}

/** A preset: plain, serializable JSON (CORE-M7). */
export interface Preset {
  label?: string | undefined;
  geometry: Geometry;
  material: Material | MaterialName;
  placement: Placement;
  environment: Environment | EnvironmentName;
  /** Default: pristine. */
  wear?: Wear | undefined;
}

// ── Inputs (overrides merged over a preset) ─────────────────────────────────

export interface GeometryOverrides {
  outline?: 'circle' | undefined;
  diameter?: Length | undefined;
  edgeThickness?: Length | undefined;
  /** `null` removes a preset's centre thickness. */
  centerThickness?: Length | null | undefined;
  front?: Partial<Surface> | undefined;
  back?: Partial<Surface> | undefined;
  /** Replaced whole (a union member), never merged field by field. */
  edge?: Edge | undefined;
}

export type MaterialInput = MaterialName | Partial<Material>;

export type EnvironmentInput =
  | EnvironmentName
  | {
      /** Replaces the preset's lights. */
      lights?: Light[] | undefined;
      room?: Partial<Room> | undefined;
    };

export interface RenderingInput {
  quality?: Quality | undefined;
  mode?: Rendering['mode'] | undefined;
  /** Merged field by field: `{ shadow: false }` turns off only the shadow. */
  layers?: Partial<Layers> | undefined;
}

/** Everything that describes a lens's look. Accepted by `createMagnifier`, `update`, `setParams` and React props. */
export interface ParamsInput {
  preset?: PresetName | Preset | undefined;
  geometry?: GeometryOverrides | undefined;
  material?: MaterialInput | undefined;
  placement?: Partial<Placement> | undefined;
  environment?: EnvironmentInput | undefined;
  /** Merged field by field over the preset's wear. */
  wear?: Partial<Wear> | undefined;
  rendering?: RenderingInput | undefined;
}

/** A problem found while resolving params. The value was clamped or replaced; nothing throws. */
export interface ParamIssue {
  path: string;
  message: string;
}

// ── Outputs ──────────────────────────────────────────────────────────────────

export interface DerivedOptics {
  /** Effective focal length (EFL), mm, green channel. Infinity for a flat slab. */
  focalLengthMm: number;
  /** Optical power, 1000 / EFL. */
  diopters: number;
  /** Height at which the image inverts (the object-side focal point, measured from the lens's lowest point). */
  flipHeightMm: number;
  /** Paraxial magnification at the current height (green). Negative = inverted. */
  magnification: number;
  inverted: boolean;
  centerThicknessMm: number;
  /** Radius of the caustic disc under the lens (DEC-D). */
  causticRadiusMm: number;
  /** Brightness gain of the caustic relative to the surrounding page (DEC-D), clamped. */
  causticGain: number;
}

export interface MagnifierStatus {
  mode: Mode;
  /** Whether the WebGL reflection layer is running. */
  overlay: boolean;
  precision: 'plain' | 'two-pass';
}

export interface Point {
  x: number;
  y: number;
}
