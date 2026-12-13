/**
 * Internal contracts shared between modules (not exported from the package).
 *
 * - `ResolvedParams`: what `params/resolve.ts` produces. Everything in mm / plain numbers, names resolved,
 *   defaults filled, values clamped. The rest of the engine only ever sees this shape.
 * - `Lut`: what `optics/lut.ts` produces from `ResolvedParams`; the single source of truth for optics.
 *   `maps/*` rasterizes it, `layers/overlay.ts` uploads it as a texture (02-core §1).
 *
 * Optics conventions used everywhere below:
 * - Orthographic viewer looking straight down. Rays travel downward from the viewer, through the lens, to the page.
 * - `r` is the radial distance from the lens axis in mm, 0 … radiusMm.
 * - Displacement d(r) is radial and signed: the screen point at radius r shows the page point at radius r + d(r).
 *   Negative = the source point is closer to the axis than the screen point (magnification > 1).
 * - FACT-6: d(r) = offsetMm(r) + slope(r) · heightMm exactly, where heightMm is the public `placement.height`
 *   (gap between the page and the lens's lowest point). So a height change never needs a re-trace.
 */
import type { Layers, LightShape, Quality, Wear } from './types';

/** RGB channel index: 0 = red (656.3 nm), 1 = green (587.6 nm), 2 = blue (486.1 nm). */
export type Channel = 0 | 1 | 2;
export type Rgb = [number, number, number];
export type PerChannel<T> = [T, T, T];

export interface ResolvedSurface {
  /** mm. Positive = convex seen from outside the glass. `Infinity` = flat. */
  radiusMm: number;
  /** Fresnel ring pitch in mm, or `null` for a smooth surface. */
  fresnelPitchMm: number | null;
}

export type ResolvedEdge =
  | { type: 'round'; radiusMm: number }
  | { type: 'bevel'; widthMm: number; angleDeg: number }
  | { type: 'square' };

export interface ResolvedGeometry {
  outline: 'circle';
  diameterMm: number;
  front: ResolvedSurface;
  back: ResolvedSurface;
  /** Rim thickness. `centerThickness` (if given) has already been applied by scaling both curvatures. */
  edgeThicknessMm: number;
  edge: ResolvedEdge;
}

export interface ResolvedMaterial {
  ior: number;
  abbe: number;
  /** Absorption coefficient per channel, in 1/mm (Beer–Lambert: T = exp(−α·pathMm)). Zeros = clear. */
  absorptionPerMm: Rgb;
}

export interface ResolvedLight {
  type: 'directional' | 'positional';
  shape: LightShape;
  /** Linear-light RGB, already multiplied by intensity. */
  radiance: Rgb;
  /** Directional only. */
  azimuthDeg: number;
  elevationDeg: number;
  sizeDeg: number;
  /** Positional only: viewport position (px, or fraction of the viewport if `relative` is set), height and size in mm. */
  x: number;
  y: number;
  relativeX: boolean;
  relativeY: boolean;
  heightMm: number;
  sizeMm: number;
}

export interface ResolvedEnvironment {
  lights: ResolvedLight[];
  room: { ceiling: number; walls: number; floor: number; horizonDeg: number };
}

export interface ResolvedParams {
  geometry: ResolvedGeometry;
  material: ResolvedMaterial;
  placement: { heightMm: number };
  environment: ResolvedEnvironment;
  wear: Wear;
  rendering: { quality: Quality; mode: 'auto' | 'backdrop' | 'scope' | 'mirror'; layers: Layers };
}

/**
 * Radial lookup table over r ∈ [0, radiusMm], `n` evenly spaced samples (index i ↔ r = i·radiusMm/(n−1)).
 * Arrays are Float32Array so the overlay can upload them directly.
 */
export interface Lut {
  n: number;
  radiusMm: number;
  /** Per channel: d(r) = offsetMm + slope · heightMm (see header). */
  offsetMm: PerChannel<Float32Array>;
  slope: PerChannel<Float32Array>;
  /** Per channel, 0…1: Beer–Lambert along the actual path × Fresnel transmission at both interfaces; 0 where TIR. */
  transmission: PerChannel<Float32Array>;
  /** Glass thickness along the (green) ray path, mm. For debug views and sanity checks. */
  pathMm: Float32Array;
  /** Slope dz/dr of the front surface at r (including the edge profile and Fresnel rings). For the overlay's normals. */
  frontSlope: Float32Array;
  /** 1 where the green ray is totally internally reflected or leaves through the edge wall instead of the back. */
  tir: Uint8Array;
  /** 1 at Fresnel ring boundaries (glints + seams). */
  ringFlag: Uint8Array;
  /** Largest |offsetMm| and |slope| over all channels, so callers can bound |d| at any height without a scan. */
  maxAbsOffsetMm: number;
  maxAbsSlope: number;
}

/** Thick-lens paraxial data from the ABCD matrix (optics/paraxial.ts). Green channel unless stated. */
export interface Paraxial {
  /** Effective focal length, mm (Infinity for zero power). */
  eflMm: number;
  centerThicknessMm: number;
  /**
   * Distance from the lens's lowest point up to the rear principal plane, mm (δ in 02-core §4.2).
   * DEC-D formulas use h_pp = heightMm + deltaMm.
   */
  deltaMm: number;
  /** Height (above the page, from the lowest point) at which the image inverts: eflMm − deltaMm. */
  flipHeightMm: number;
}

/** An RGBA8 image in device pixels (rows top to bottom). */
export interface Bitmap {
  width: number;
  height: number;
  data: Uint8Array;
}
