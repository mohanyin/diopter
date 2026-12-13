/**
 * Polylines for a ray diagram (the demo), in mm, in the profile frame of surface.ts: z up, z = 0 at the lens's
 * lowest point, page at z = −heightMm.
 * - `profile`: front and back heights over r ∈ [0, D/2] (mirror it for r < 0). Discontinuities (Fresnel
 *   risers) appear as two entries at nearly the same r; at r = D/2, zFront/zBack are the rim wall's ends.
 * - `rays`: a fan of `rays` vertical rays across the full diameter, per channel, from above the lens to the
 *   page. Rays that TIR or hit the wall stop there; grazing exits get a short tail.
 */
import type { Channel, ResolvedParams } from '../internal';
import { channelIors } from './material';
import { buildProfile, type LensProfile, surfaceZ } from './surface';
import { traceRay } from './trace';

export interface MeridionalProfilePoint {
  r: number;
  zFront: number;
  zBack: number;
}

export interface MeridionalRay {
  channel: Channel;
  /** [r, z] points; r < 0 is the far side of the axis. */
  points: [number, number][];
}

export interface MeridionalTrace {
  profile: MeridionalProfilePoint[];
  rays: MeridionalRay[];
}

function profileRadii(profile: LensProfile): number[] {
  const R = profile.apertureRadiusMm;
  const radii = new Set<number>();
  for (let i = 0; i <= 128; i++) radii.add((i * R) / 128);
  for (const s of [profile.front, profile.back]) {
    for (const p of s.pieces) {
      if (p.r0 > 0) radii.add(p.r0 * (1 - 1e-9)).add(p.r0);
      // Arcs that turn steeply (fillets) need extra points.
      if (p.kind === 'arc' && p.rad < R)
        for (let k = 1; k < 16; k++) radii.add(p.r0 + ((p.r1 - p.r0) * k) / 16);
    }
  }
  return [...radii].filter((r) => r >= 0 && r <= R).sort((a, b) => a - b);
}

export function traceMeridional(params: ResolvedParams, opts: { rays: number }): MeridionalTrace {
  const profile = buildProfile(params.geometry);
  const R = profile.apertureRadiusMm;
  const h = params.placement.heightMm;
  const outline = profileRadii(profile).map((r) => ({
    r,
    zFront: r === R ? profile.rim.z1 : surfaceZ(profile.front, r),
    zBack: r === R ? profile.rim.z0 : surfaceZ(profile.back, r),
  }));

  const iors = channelIors(params.material);
  const count = Math.max(1, Math.floor(opts.rays));
  const zStart = profile.topZMm + Math.max(5, 0.25 * 2 * R);
  const rays: MeridionalRay[] = [];
  for (const channel of [0, 1, 2] as const) {
    for (let j = 0; j < count; j++) {
      const x = -R + ((2 * j + 1) * R) / count;
      const s = x < 0 ? -1 : 1;
      const ray = traceRay(profile, x, iors[channel]);
      const points: [number, number][] = [
        [x, zStart],
        [x, ray.entryZ],
      ];
      if (ray.pathMm > 0) points.push([s * ray.exitR, ray.exitZ]);
      if (ray.status === 'ok') {
        points.push([s * (ray.exitR + ray.slope * (ray.exitZ + h)), -h]);
      } else if (ray.status === 'miss' && ray.pathMm > 0) {
        points.push([s * (ray.exitR + ray.dirR * R), ray.exitZ + ray.dirZ * R]);
      }
      rays.push({ channel, points });
    }
  }
  return { profile: outline, rays };
}
