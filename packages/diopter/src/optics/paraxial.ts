/**
 * Thick-lens paraxial optics (02-core §4.2, DEC-D), green channel (n = n_d).
 *
 * ABCD in reduced angles for light travelling down: refraction [1 0; −P 1], transfer [1 t/n; 0 1].
 * With the public radius sign (> 0 convex, both faces) each face's power is P_i = (n − 1)/radius_i, so
 *   M = [1 0; −P2 1]·[1 t/n; 0 1]·[1 0; −P1 1],  A = 1 − t·P1/n,  C = −(P1 + P2 − t·P1·P2/n),  EFL = −1/C.
 * A ray parallel to the axis at height y leaves the back vertex at A·y with slope C·y, so the orthographic
 * magnification at distance L below the back vertex is 1/(A + C·L). Writing L = h + e (e = back vertex above
 * the lowest point) gives m = f/(f − h_pp) with h_pp = h + δ and δ = e + f·(1 − A): the rear principal plane's
 * height above the lowest point. Fresnel faces use the parent curvature and the actual (thin) centre thickness:
 * ring 0 is the parent surface. Zero power (flat slab): EFL = Infinity, δ = e, magnification 1.
 */

import type { Paraxial, ResolvedParams } from '../internal';
import type { DerivedOptics } from '../types';
import { buildProfile, type LensProfile, surfaceZ } from './surface';

/** Smallest caustic radius: about one CSS px. */
export const MIN_CAUSTIC_RADIUS_MM = 0.26;
export const MAX_CAUSTIC_GAIN = 50;

export function paraxialFromProfile(profile: LensProfile, ior: number): Paraxial {
  const n = ior;
  const t = profile.centerThicknessMm;
  const p1 = (n - 1) * profile.front.curvature;
  const p2 = (n - 1) * profile.back.curvature;
  const power = p1 + p2 - (t * p1 * p2) / n; // = −C
  const e = surfaceZ(profile.back, 0);
  if (power === 0) {
    return {
      eflMm: Number.POSITIVE_INFINITY,
      centerThicknessMm: t,
      deltaMm: e,
      flipHeightMm: Number.POSITIVE_INFINITY,
    };
  }
  const efl = 1 / power;
  const delta = e + (t * p1) / n / power; // e + f·(1 − A)
  return { eflMm: efl, centerThicknessMm: t, deltaMm: delta, flipHeightMm: efl - delta };
}

export function computeParaxial(params: ResolvedParams): Paraxial {
  return paraxialFromProfile(buildProfile(params.geometry), params.material.ior);
}

export function deriveOptics(params: ResolvedParams, paraxial: Paraxial): DerivedOptics {
  const f = paraxial.eflMm;
  const hpp = params.placement.heightMm + paraxial.deltaMm;
  const k = Number.isFinite(f) ? 1 - hpp / f : 1; // 1 − h_pp/f
  const magnification = 1 / k; // f/(f − h_pp)
  const gain = 1 / (k * k);
  return {
    focalLengthMm: f,
    diopters: Number.isFinite(f) ? 1000 / f : 0,
    flipHeightMm: paraxial.flipHeightMm,
    magnification,
    inverted: magnification < 0,
    centerThicknessMm: paraxial.centerThicknessMm,
    causticRadiusMm: Math.max(MIN_CAUSTIC_RADIUS_MM, (params.geometry.diameterMm / 2) * Math.abs(k)),
    causticGain: Math.min(MAX_CAUSTIC_GAIN, Math.max(0, gain)),
  };
}
