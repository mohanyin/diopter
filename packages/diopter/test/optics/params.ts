// Builds ResolvedParams for optics tests without going through src/params (owned by another module).
import type { Channel, Lut, ResolvedEdge, ResolvedParams, Rgb } from '../../src/internal';

export interface LensSpec {
  diameterMm?: number;
  /** Public sign: > 0 convex. Infinity = flat. */
  front?: number;
  back?: number;
  frontPitchMm?: number;
  backPitchMm?: number;
  edgeThicknessMm?: number;
  edge?: ResolvedEdge;
  ior?: number;
  abbe?: number;
  absorptionPerMm?: Rgb;
  heightMm?: number;
}

export function makeParams(spec: LensSpec = {}): ResolvedParams {
  return {
    geometry: {
      outline: 'circle',
      diameterMm: spec.diameterMm ?? 63,
      front: { radiusMm: spec.front ?? 100, fresnelPitchMm: spec.frontPitchMm ?? null },
      back: { radiusMm: spec.back ?? 100, fresnelPitchMm: spec.backPitchMm ?? null },
      edgeThicknessMm: spec.edgeThicknessMm ?? 2,
      edge: spec.edge ?? { type: 'square' },
    },
    material: {
      ior: spec.ior ?? 1.5168,
      abbe: spec.abbe ?? 64.17,
      absorptionPerMm: spec.absorptionPerMm ?? [0, 0, 0],
    },
    placement: { heightMm: spec.heightMm ?? 30 },
    environment: { lights: [], room: { ceiling: 0.45, walls: 0.3, floor: 0.2, horizonDeg: 0 } },
    wear: { scratches: 0, dust: 0 },
    rendering: {
      quality: 'high',
      mode: 'auto',
      layers: { refraction: true, tint: true, shadow: true, reflections: true },
    },
  };
}

/** d(r_i) = offset + slope·h. */
export function lutDisplacement(lut: Lut, channel: Channel, i: number, heightMm: number): number {
  return lut.offsetMm[channel][i]! + lut.slope[channel][i]! * heightMm;
}

/** Magnification seen near the axis: r/(r + d(r)) at the first sample off-axis. */
export function lutCenterMagnification(lut: Lut, heightMm: number, channel: Channel = 1): number {
  const r = lut.radiusMm / (lut.n - 1);
  return r / (r + lutDisplacement(lut, channel, 1, heightMm));
}

export function sampleRadius(lut: Lut, i: number): number {
  return (i * lut.radiusMm) / (lut.n - 1);
}
