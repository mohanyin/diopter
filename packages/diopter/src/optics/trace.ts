/**
 * One meridional ray per sample and channel, in the profile frame of surface.ts (z up, z = 0 at the lowest
 * point, page at z = −height). The viewer is orthographic, so every ray starts travelling straight down:
 * 1. it hits the front face at (r, z_front(r)) and refracts (vector Snell, n_air = 1);
 * 2. it crosses the glass to the first of: the back face, a back Fresnel riser, or the rim wall;
 * 3. on the back face it refracts out, or totally internally reflects.
 * Front Fresnel risers are ignored on the way in (refraction ≈ the parent lens, DEC-Fresnel).
 *
 * FACT-6: below the lens the ray is a straight line, so with the exit point (r_e, z_e) and slope = tan of the
 * exit angle (u_r / −u_z, positive = outward), the page point is r_e + slope·(z_e + h), hence
 *   d = offsetMm + slope·h,  offsetMm = (r_e − r) + slope·z_e.
 * Fresnel transmission is exact and unpolarized (mean of s and p) at both interfaces. Rays that hit a wall,
 * TIR, or leave within ~3° of horizontal (|u_z| < MIN_EXIT_DOWN, so |slope| ≤ ~20) don't reach the page:
 * they report status ≠ 'ok', zero transmission and zero offset/slope; lut.ts holds the last valid values.
 *
 * Optionally (green, for the overlay) the back-surface reflection: the internal ray reflected at the back hit
 * point, traced up to the front face and refracted out. Weight = T_front_in · R_back · T_front_out.
 */
import { type LensProfile, type Piece, pieceIndex, pieceNormal, pieceZ, type Wall } from './surface';

export type RayStatus = 'ok' | 'tir' | 'wall' | 'miss';

/** Rays leaving with |u_z| below this are treated as missing the page (exit within ~2.9° of horizontal). */
export const MIN_EXIT_DOWN = 0.05;

export interface BackReflection {
  /** Direction after leaving the front face (unit, dirZ > 0); (0, 1) when the weight is 0. */
  dirR: number;
  dirZ: number;
  /** T_front_in · R_back · T_front_out (no absorption; apply exp(−α·pathMm) per channel). */
  weight: number;
  pathMm: number;
}

export interface RayTrace {
  status: RayStatus;
  /** Front-face entry height. */
  entryZ: number;
  /** Back-face exit, TIR point or wall hit; equals the entry point when nothing was hit. */
  exitR: number;
  exitZ: number;
  /** Direction after leaving the glass ('ok'), otherwise the internal direction. Unit vector. */
  dirR: number;
  dirZ: number;
  offsetMm: number;
  slope: number;
  /** Glass path from entry to exitR/exitZ. */
  pathMm: number;
  /** Unpolarized Fresnel transmission of both interfaces; 0 unless 'ok'. */
  fresnelT: number;
  /** Only when requested; otherwise null. */
  reflection: BackReflection | null;
}

/** Exact unpolarized Fresnel reflectance; cosI is measured on the incident side. 1 beyond the critical angle. */
export function fresnelReflectance(cosI: number, n1: number, n2: number): number {
  const c = Math.min(1, Math.max(0, cosI));
  const eta = n1 / n2;
  const sinT2 = eta * eta * (1 - c * c);
  if (sinT2 >= 1) return 1;
  const cosT = Math.sqrt(1 - sinT2);
  const rs = (n1 * c - n2 * cosT) / (n1 * c + n2 * cosT);
  const rp = (n1 * cosT - n2 * c) / (n1 * cosT + n2 * c);
  return 0.5 * (rs * rs + rp * rp);
}

/** Vector Snell. (nr, nz) is the unit normal on the incident side (n·i < 0); eta = n_incident / n_transmitted. */
export function refract(
  ir: number,
  iz: number,
  nr: number,
  nz: number,
  eta: number,
): [number, number] | null {
  const cosI = -(nr * ir + nz * iz);
  const k = 1 - eta * eta * (1 - cosI * cosI);
  if (k < 0) return null;
  const a = eta * cosI - Math.sqrt(k);
  return [eta * ir + a * nr, eta * iz + a * nz];
}

interface Hit {
  t: number;
  r: number;
  z: number;
  /** Upward unit normal (nz ≥ 0) for faces; unused for walls. */
  nr: number;
  nz: number;
  wall: boolean;
}

/**
 * First intersection (t > eps) of the ray p + t·u (u unit) with the pieces and walls, including their mirror
 * images at −r. Pieces/walls outside the ray's r-span over [0, tMax] are skipped (cheap culling for rings).
 */
function firstHit(
  pieces: readonly Piece[],
  walls: readonly Wall[],
  pr: number,
  pz: number,
  ur: number,
  uz: number,
  tMax: number,
  eps: number,
): Hit | null {
  let best: Hit | null = null;
  let bestT = Number.POSITIVE_INFINITY;
  for (const m of [1, -1] as const) {
    const qr = m * pr;
    const vr = m * ur;
    const lo = Math.min(qr, qr + vr * tMax) - eps;
    const hi = Math.max(qr, qr + vr * tMax) + eps;
    if (hi < 0) continue;
    for (const p of pieces) {
      if (p.r1 < lo || p.r0 > hi) continue;
      if (p.kind === 'line') {
        const den = uz - p.slope * vr;
        if (den === 0) continue;
        const t = (p.z0 + p.slope * (qr - p.r0) - pz) / den;
        if (!(t > eps && t < bestT)) continue;
        const r = qr + t * vr;
        if (r < p.r0 - eps || r > p.r1 + eps) continue;
        const len = Math.hypot(p.slope, 1);
        bestT = t;
        best = { t, r: m * r, z: pz + t * uz, nr: (m * -p.slope) / len, nz: 1 / len, wall: false };
        continue;
      }
      const dr = qr - p.cr;
      const dz = pz - p.cz;
      const b = dr * vr + dz * uz;
      const c = dr * dr + dz * dz - p.rad * p.rad;
      const disc = b * b - c;
      if (disc < 0) continue;
      // Stable roots of t² + 2bt + c = 0.
      const q = -(b + (b >= 0 ? 1 : -1) * Math.sqrt(disc));
      const roots = [q, q !== 0 ? c / q : 0];
      for (const t of roots) {
        if (!(t > eps && t < bestT)) continue;
        const r = qr + t * vr;
        const z = pz + t * uz;
        if (r < p.r0 - eps || r > p.r1 + eps) continue;
        if (p.up ? z < p.cz - eps : z > p.cz + eps) continue;
        const [nr, nz] = pieceNormal(p, r, z);
        bestT = t;
        best = { t, r: m * r, z, nr: m * nr, nz, wall: false };
      }
    }
    if (vr === 0) continue;
    for (const w of walls) {
      if (w.r < lo || w.r > hi) continue;
      const t = (w.r - qr) / vr;
      if (!(t > eps && t < bestT)) continue;
      const z = pz + t * uz;
      if (z < w.z0 - eps || z > w.z1 + eps) continue;
      bestT = t;
      best = { t, r: m * w.r, z, nr: 0, nz: 0, wall: true };
    }
  }
  return best;
}

/** Parameter span of a ray inside the profile's bounding box (for culling only). */
function spanOf(profile: LensProfile, pz: number, uz: number): number {
  if (uz < -1e-6) return pz / -uz;
  if (uz > 1e-6) return (profile.topZMm - pz) / uz;
  return 2 * profile.apertureRadiusMm + profile.topZMm;
}

function epsOf(profile: LensProfile): number {
  return 1e-9 * Math.max(1, profile.apertureRadiusMm + profile.topZMm);
}

function backReflection(
  profile: LensProfile,
  hit: Hit,
  ir: number,
  iz: number,
  n: number,
  inWeight: number,
): BackReflection {
  const none: BackReflection = { dirR: 0, dirZ: 1, weight: 0, pathMm: 0 };
  const dot = ir * hit.nr + iz * hit.nz;
  const rr = ir - 2 * dot * hit.nr;
  const rz = iz - 2 * dot * hit.nz;
  const eps = epsOf(profile);
  const up = firstHit(
    profile.front.pieces,
    profile.front.walls,
    hit.r,
    hit.z,
    rr,
    rz,
    spanOf(profile, hit.z, rz),
    eps,
  );
  if (!up || up.wall) return none;
  // Leaving through the front: the incident-side normal points down, into the glass.
  const out = refract(rr, rz, -up.nr, -up.nz, n);
  if (!out) return none;
  const tOut = 1 - fresnelReflectance(rr * up.nr + rz * up.nz, n, 1);
  return { dirR: out[0], dirZ: out[1], weight: inWeight * tOut, pathMm: hit.t + up.t };
}

/** Traces the vertical ray entering at radius |r| (≤ D/2) through glass of index n. */
export function traceRay(profile: LensProfile, r: number, n: number, withReflection = false): RayTrace {
  const ra = Math.min(Math.abs(r), profile.apertureRadiusMm);
  const front = profile.front.pieces[pieceIndex(profile.front, ra)]!;
  const z1 = pieceZ(front, ra);
  const [n1r, n1z] = pieceNormal(front, ra, z1);
  const result: RayTrace = {
    status: 'miss',
    entryZ: z1,
    exitR: ra,
    exitZ: z1,
    dirR: 0,
    dirZ: -1,
    offsetMm: 0,
    slope: 0,
    pathMm: 0,
    fresnelT: 0,
    reflection: withReflection ? { dirR: 0, dirZ: 1, weight: 0, pathMm: 0 } : null,
  };
  // Air → glass never TIRs; cos i = n1z for a ray travelling straight down.
  const inside = refract(0, -1, n1r, n1z, 1 / n);
  if (!inside) return result;
  const [ur, uz] = inside;
  const tIn = 1 - fresnelReflectance(n1z, 1, n);
  result.dirR = ur;
  result.dirZ = uz;

  const eps = epsOf(profile);
  const back = profile.back;
  const hit = firstHit(back.pieces, back.walls, ra, z1, ur, uz, spanOf(profile, z1, uz), eps);
  if (!hit) return result;
  result.exitR = hit.r;
  result.exitZ = hit.z;
  result.pathMm = hit.t;
  if (hit.wall) {
    result.status = 'wall';
    return result;
  }
  const cosOut = -(ur * hit.nr + uz * hit.nz);
  if (!(cosOut > 0)) return result;
  const out = refract(ur, uz, hit.nr, hit.nz, n);
  const rBack = out ? fresnelReflectance(cosOut, n, 1) : 1;
  if (withReflection) result.reflection = backReflection(profile, hit, ur, uz, n, tIn * rBack);
  if (!out) {
    result.status = 'tir';
    return result;
  }
  result.dirR = out[0];
  result.dirZ = out[1];
  if (-out[1] < MIN_EXIT_DOWN) return result;
  const slope = out[0] / -out[1];
  result.status = 'ok';
  result.slope = slope;
  result.offsetMm = hit.r - ra + slope * hit.z;
  result.fresnelT = tIn * (1 - rBack);
  return result;
}
