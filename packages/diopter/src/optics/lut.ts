/**
 * The radial LUT (the contract is `Lut` in internal.ts): one traced ray per sample and channel over
 * r = i·R/(n−1), i = 0 … n−1. Computed in Float64, stored in Float32.
 *
 * - offsetMm/slope: FACT-6 terms from trace.ts. Samples whose ray doesn't reach the page (TIR, wall, grazing
 *   exit) hold the previous sample's values (0 at the centre), so |d| stays bounded and continuous.
 * - transmission = exp(−α_c·path_c) × Fresnel_T × (reaches the page ? 1 : 0).
 * - tir: 1 where the green ray doesn't reach the page through the back face (TIR, wall or riser hit, or an
 *   exit within ~3° of horizontal).
 * - frontSlope: dz/dr of the front face, clamped to ±FRONT_SLOPE_MAX where it turns vertical.
 * - ringFlag: 1 at the sample nearest each Fresnel ring boundary of either face.
 * - back*: the green back-surface reflection for the overlay (02-core §4.1, §6.5); not yet in `Lut`.
 */
import type { Lut, PerChannel, ResolvedParams } from '../internal';
import { channelIors } from './material';
import { buildProfile, surfaceSlope } from './surface';
import { traceRay } from './trace';

/** |dz/dr| cap for the front slope where the profile turns vertical (fits half-float textures). */
export const FRONT_SLOPE_MAX = 1e4;

export interface OpticsLut extends Lut {
  /** Radial component of the green back-reflection's direction after it leaves the front face (unit vector, z > 0). */
  backDirR: Float32Array;
  /** T_front_in · R_back · T_front_out, green, without absorption. 0 where the reflection doesn't escape. */
  backWeight: Float32Array;
  /** Glass path of the back reflection, mm (for per-channel absorption). */
  backPathMm: Float32Array;
}

function perChannel(n: number): PerChannel<Float32Array> {
  return [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
}

export function buildLut(params: ResolvedParams, n: number = 1024): OpticsLut {
  const count = Math.max(2, Math.floor(n));
  const profile = buildProfile(params.geometry);
  const R = profile.apertureRadiusMm;
  const iors = channelIors(params.material);
  const alpha = params.material.absorptionPerMm;
  const offsetMm = perChannel(count);
  const slope = perChannel(count);
  const transmission = perChannel(count);
  const pathMm = new Float32Array(count);
  const frontSlope = new Float32Array(count);
  const tir = new Uint8Array(count);
  const ringFlag = new Uint8Array(count);
  const backDirR = new Float32Array(count);
  const backWeight = new Float32Array(count);
  const backPathMm = new Float32Array(count);
  let maxAbsOffsetMm = 0;
  let maxAbsSlope = 0;

  for (const c of [0, 1, 2] as const) {
    const ior = iors[c];
    const a = alpha[c];
    const off = offsetMm[c];
    const sl = slope[c];
    const tr = transmission[c];
    const green = c === 1;
    let heldOffset = 0;
    let heldSlope = 0;
    for (let i = 0; i < count; i++) {
      const r = (i * R) / (count - 1);
      const ray = traceRay(profile, r, ior, green);
      if (ray.status === 'ok') {
        heldOffset = ray.offsetMm;
        heldSlope = ray.slope;
        tr[i] = Math.exp(-a * ray.pathMm) * ray.fresnelT;
      }
      off[i] = heldOffset;
      sl[i] = heldSlope;
      // From the stored Float32 values, so the bounds hold for what callers read.
      maxAbsOffsetMm = Math.max(maxAbsOffsetMm, Math.abs(off[i]!));
      maxAbsSlope = Math.max(maxAbsSlope, Math.abs(sl[i]!));
      if (green) {
        pathMm[i] = ray.pathMm;
        tir[i] = ray.status === 'ok' ? 0 : 1;
        const back = ray.reflection;
        if (back) {
          backDirR[i] = back.dirR;
          backWeight[i] = back.weight;
          backPathMm[i] = back.pathMm;
        }
      }
    }
  }

  for (let i = 0; i < count; i++) {
    const s = surfaceSlope(profile.front, (i * R) / (count - 1));
    frontSlope[i] = Math.min(FRONT_SLOPE_MAX, Math.max(-FRONT_SLOPE_MAX, s));
  }
  for (const ring of [...profile.front.rings, ...profile.back.rings]) {
    const i = Math.round((ring / R) * (count - 1));
    if (i >= 0 && i < count) ringFlag[i] = 1;
  }

  return {
    n: count,
    radiusMm: R,
    offsetMm,
    slope,
    transmission,
    pathMm,
    frontSlope,
    tir,
    ringFlag,
    maxAbsOffsetMm,
    maxAbsSlope,
    backDirR,
    backWeight,
    backPathMm,
  };
}
