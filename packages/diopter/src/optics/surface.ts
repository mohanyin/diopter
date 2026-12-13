/**
 * The lens profile in the meridional half-plane (r ≥ 0; mirrored for r < 0).
 *
 * Frame: z points up, toward the viewer, and z = 0 is the lens's lowest point, so the page sits at
 * z = −heightMm. r is the distance from the axis, 0 … D/2.
 *
 * Radii: `radiusMm > 0` is convex seen from outside, for both surfaces (biconvex = two positive radii).
 * Internally each face uses c = 1/radiusMm and the sag s(r) = c r² / (1 + √(1 − c² r²)), the amount the face
 * bulges outward relative to its rim (positive = convex). Faces are built in an "outward" coordinate
 * w (w = z for the front, w = −z for the back), so one construction serves both. |radius| is clamped to ≥ D/2.
 *
 * Solid: the parent lens is the two faces plus a vertical rim wall at r = D/2, `edgeThicknessMm` thick at the
 * rim (each face passes through w = edgeThickness/2 at the rim). Edge profiles remove material from it:
 * - round: a fillet of radius ρ tangent to each face and to the rim wall (ρ shrinks until the two fillets
 *   fit; a sphere's fillet degenerates to nothing because the sphere already meets the wall at 90°);
 * - bevel: a straight chamfer on the front corner from r = D/2 − width, at `angleDeg` below the lens plane
 *   (0° flat, 90° vertical); the width shrinks until it fits above the back corner;
 * - square: nothing.
 * Fresnel rings: within ring k (k·pitch ≤ r < (k+1)·pitch) the sag is s(r) − s(k·pitch), so the slope is the
 * parent's and every ring restarts at the same height; vertical risers join the rings. The outermost ring and
 * the edge construction coincide with the smooth parent face through the rim point.
 *
 * Every face is stored as exact primitives (arcs and segments, plus vertical walls), so the tracer intersects
 * rays analytically and normals stay exact where slopes go vertical.
 */
import type { ResolvedEdge, ResolvedGeometry, ResolvedSurface } from '../internal';

/** A non-vertical piece of a face over [r0, r1]: a circular arc (upper or lower half) or a straight segment. */
export type Piece =
  | { kind: 'arc'; r0: number; r1: number; cr: number; cz: number; rad: number; up: boolean }
  | { kind: 'line'; r0: number; r1: number; z0: number; slope: number };

/** A vertical segment at radius r spanning z0 ≤ z ≤ z1: the rim wall or a Fresnel riser. */
export interface Wall {
  r: number;
  z0: number;
  z1: number;
}

export interface SurfaceProfile {
  /** Contiguous and sorted by r, covering [0, D/2]. */
  pieces: Piece[];
  /** Vertical segments a ray can hit next to this face: its Fresnel risers, then the rim wall. */
  walls: Wall[];
  /** Paraxial curvature 1/radius (public sign, > 0 convex), after clamping; 0 = flat. */
  curvature: number;
  /** Fresnel ring boundaries k·pitch (k ≥ 1) present on this face. */
  rings: number[];
}

export interface LensProfile {
  apertureRadiusMm: number;
  front: SurfaceProfile;
  back: SurfaceProfile;
  /** The rim wall at r = D/2 (zero height when the edge is fully rounded). */
  rim: Wall;
  centerThicknessMm: number;
  /** Radius of the lowest point (z = 0 there): 0 for a convex back, the rim region for a meniscus. */
  lowestRMm: number;
  /** Highest z of the profile. */
  topZMm: number;
  /** Fillet radius or bevel width actually used after fitting (mm); 0 for a square edge. */
  edgeSizeMm: number;
}

type FaceEdge =
  { kind: 'round'; rho: number } | { kind: 'bevel'; width: number; tan: number } | { kind: 'square' };

/** Signed sag (positive = convex) of a face with curvature c. */
export function sag(r: number, c: number): number {
  if (c === 0) return 0;
  const q = 1 - c * c * r * r;
  return (c * r * r) / (1 + Math.sqrt(Math.max(q, 0)));
}

function curvatureOf(surface: ResolvedSurface, apertureR: number): number {
  const R = surface.radiusMm;
  if (!Number.isFinite(R) || R === 0) return 0;
  return Math.sign(R) / Math.max(Math.abs(R), apertureR);
}

function pitchOf(surface: ResolvedSurface, c: number, apertureR: number): number | null {
  const p = surface.fresnelPitchMm;
  if (p === null || !(p > 0) || c === 0) return null;
  return Math.max(p, apertureR / 2048);
}

// ── One face in outward coordinates (w) ─────────────────────────────────────

/** The smooth parent face through the rim point (D/2, edgeThickness/2). */
function parentW(r: number, c: number, R: number, half: number): number {
  return half + sag(R, c) - sag(r, c);
}

function fillet(c: number, R: number, half: number, rho: number): { rt: number; wc: number } {
  // Tangent point: the face normal there makes asin(c·rt) with the axis, and centre + ρ·normal lies on the face.
  const denom = 1 - rho * c;
  const rt = denom > 1e-12 ? Math.min(R, (R - rho) / denom) : R;
  const sinT = c * rt;
  return { rt, wc: parentW(rt, c, R, half) - rho * Math.sqrt(Math.max(0, 1 - sinT * sinT)) };
}

function bevelBottom(c: number, R: number, half: number, width: number, tan: number): number {
  return parentW(R - width, c, R, half) - width * tan;
}

/** Largest x in [0, max] with ok(x), assuming ok is monotone (true at 0). */
function fitDown(max: number, ok: (x: number) => boolean): number {
  if (ok(max)) return max;
  let lo = 0;
  let hi = max;
  for (let i = 0; i < 60; i++) {
    const mid = 0.5 * (lo + hi);
    if (ok(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

function fitEdge(
  edge: ResolvedEdge,
  cf: number,
  cb: number,
  R: number,
  half: number,
): { front: FaceEdge; back: FaceEdge; size: number } {
  const square: FaceEdge = { kind: 'square' };
  if (edge.type === 'round' && edge.radiusMm > 0) {
    const rho = fitDown(Math.min(edge.radiusMm, 0.999 * R), (p) => {
      return fillet(cf, R, half, p).wc + fillet(cb, R, half, p).wc >= 0;
    });
    if (rho <= 0) return { front: square, back: square, size: 0 };
    return { front: { kind: 'round', rho }, back: { kind: 'round', rho }, size: rho };
  }
  if (edge.type === 'bevel' && edge.widthMm > 0) {
    const tan = Math.tan((Math.min(Math.max(edge.angleDeg, 0), 89) * Math.PI) / 180);
    const width = fitDown(
      Math.min(edge.widthMm, 0.999 * R),
      (w) => bevelBottom(cf, R, half, w, tan) >= -half,
    );
    if (width <= 0) return { front: square, back: square, size: 0 };
    return { front: { kind: 'bevel', width, tan }, back: square, size: width };
  }
  return { front: square, back: square, size: 0 };
}

interface Face {
  pieces: Piece[];
  risers: Wall[];
  rings: number[];
  /** w where the face meets the rim wall. */
  rimW: number;
}

function capPiece(c: number, r0: number, r1: number, vertexW: number, lift: number): Piece {
  if (c === 0) return { kind: 'line', r0, r1, z0: vertexW + lift, slope: 0 };
  return { kind: 'arc', r0, r1, cr: 0, cz: vertexW + lift - 1 / c, rad: Math.abs(1 / c), up: c > 0 };
}

function riser(r: number, a: number, b: number): Wall {
  return { r, z0: Math.min(a, b), z1: Math.max(a, b) };
}

function buildFace(c: number, pitch: number | null, R: number, half: number, edge: FaceEdge): Face {
  const vertexW = parentW(0, c, R, half);
  let edgeStart = R;
  let rimW = half;
  const edgePieces: Piece[] = [];
  if (edge.kind === 'round') {
    const { rt, wc } = fillet(c, R, half, edge.rho);
    edgeStart = rt;
    rimW = wc;
    if (rt < R)
      edgePieces.push({ kind: 'arc', r0: rt, r1: R, cr: R - edge.rho, cz: wc, rad: edge.rho, up: true });
  } else if (edge.kind === 'bevel') {
    edgeStart = R - edge.width;
    rimW = bevelBottom(c, R, half, edge.width, edge.tan);
    edgePieces.push({
      kind: 'line',
      r0: edgeStart,
      r1: R,
      z0: parentW(edgeStart, c, R, half),
      slope: -edge.tan,
    });
  }

  const pieces: Piece[] = [];
  const risers: Wall[] = [];
  const rings: number[] = [];
  if (pitch === null) {
    // Always at least one piece, even for a degenerate zero-diameter lens.
    if (edgeStart > 0 || edgePieces.length === 0) pieces.push(capPiece(c, 0, edgeStart, vertexW, 0));
  } else {
    // Ring k is the parent lifted by s(k·p) − s(kR·p); the outermost ring kR (the one reaching the rim) is the parent.
    const kR = Math.max(0, Math.ceil(R / pitch - 1e-9) - 1);
    const lift = (k: number): number => sag(k * pitch, c) - sag(kR * pitch, c);
    let k = 0;
    for (; k * pitch < edgeStart; k++) {
      const r0 = k * pitch;
      if (k > 0) {
        const w = parentW(r0, c, R, half);
        risers.push(riser(r0, w + lift(k - 1), w + lift(k)));
        rings.push(r0);
      }
      pieces.push(capPiece(c, r0, Math.min((k + 1) * pitch, edgeStart), vertexW, lift(k)));
    }
    const last = k - 1;
    if (last >= 0 && last !== kR && edgePieces.length > 0) {
      const w = parentW(edgeStart, c, R, half);
      risers.push(riser(edgeStart, w + lift(last), w));
    }
  }
  pieces.push(...edgePieces);
  return { pieces, risers, rings, rimW };
}

// ── Assembly in z ───────────────────────────────────────────────────────────

/** Maps a piece by z → sign·z + dz (sign −1 turns a back face built in w into z). */
function mapPiece(p: Piece, sign: 1 | -1, dz: number): Piece {
  if (p.kind === 'line') return { ...p, z0: sign * p.z0 + dz, slope: sign * p.slope };
  return { ...p, cz: sign * p.cz + dz, up: sign > 0 ? p.up : !p.up };
}

function mapWall(w: Wall, sign: 1 | -1, dz: number): Wall {
  return riser(w.r, sign * w.z0 + dz, sign * w.z1 + dz);
}

/** [min z, r at min, max z] of a piece. */
function pieceRange(p: Piece): [number, number, number] {
  if (p.kind === 'line') {
    const z1 = p.z0 + p.slope * (p.r1 - p.r0);
    return [Math.min(p.z0, z1), z1 < p.z0 ? p.r1 : p.r0, Math.max(p.z0, z1)];
  }
  const near = Math.min(Math.max(p.cr, p.r0), p.r1);
  const far = Math.abs(p.r0 - p.cr) > Math.abs(p.r1 - p.cr) ? p.r0 : p.r1;
  const zNear = pieceZ(p, near);
  const zFar = pieceZ(p, far);
  return p.up ? [zFar, far, zNear] : [zNear, near, zFar];
}

export function buildProfile(geometry: ResolvedGeometry): LensProfile {
  const R = geometry.diameterMm / 2;
  const half = Math.max(0, geometry.edgeThicknessMm) / 2;
  const cf = curvatureOf(geometry.front, R);
  const cb = curvatureOf(geometry.back, R);
  const edge = fitEdge(geometry.edge, cf, cb, R, half);
  const fw = buildFace(cf, pitchOf(geometry.front, cf, R), R, half, edge.front);
  const bw = buildFace(cb, pitchOf(geometry.back, cb, R), R, half, edge.back);

  let zLow = -bw.rimW;
  let lowestR = R;
  for (const p of bw.pieces) {
    const [lo, rLo] = pieceRange(mapPiece(p, -1, 0));
    if (lo < zLow - 1e-12 || (lo <= zLow + 1e-12 && rLo < lowestR)) {
      zLow = lo;
      lowestR = rLo;
    }
  }
  const dz = -zLow;
  const rim = riser(R, -bw.rimW + dz, fw.rimW + dz);
  const front: SurfaceProfile = {
    pieces: fw.pieces.map((p) => mapPiece(p, 1, dz)),
    walls: [...fw.risers.map((w) => mapWall(w, 1, dz)), rim],
    curvature: cf,
    rings: fw.rings,
  };
  const back: SurfaceProfile = {
    pieces: bw.pieces.map((p) => mapPiece(p, -1, dz)),
    walls: [...bw.risers.map((w) => mapWall(w, -1, dz)), rim],
    curvature: cb,
    rings: bw.rings,
  };
  let top = rim.z1;
  for (const p of front.pieces) top = Math.max(top, pieceRange(p)[2]);
  return {
    apertureRadiusMm: R,
    front,
    back,
    rim,
    centerThicknessMm: surfaceZ(front, 0) - surfaceZ(back, 0),
    lowestRMm: lowestR,
    topZMm: top,
    edgeSizeMm: edge.size,
  };
}

// ── Evaluation ──────────────────────────────────────────────────────────────

/** Index of the piece covering |r| (the last piece for |r| ≥ D/2). */
export function pieceIndex(s: SurfaceProfile, r: number): number {
  const x = Math.abs(r);
  let lo = 0;
  let hi = s.pieces.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (s.pieces[mid]!.r0 <= x) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function pieceZ(p: Piece, r: number): number {
  if (p.kind === 'line') return p.z0 + p.slope * (r - p.r0);
  const d = r - p.cr;
  const s = Math.sqrt(Math.max(0, p.rad * p.rad - d * d));
  return p.up ? p.cz + s : p.cz - s;
}

/** dz/dr; ±Infinity where an arc turns vertical. */
export function pieceSlope(p: Piece, r: number): number {
  if (p.kind === 'line') return p.slope;
  const d = r - p.cr;
  const s = Math.sqrt(Math.max(0, p.rad * p.rad - d * d));
  return (p.up ? -d : d) / s;
}

/** Unit normal with a non-negative z component at the point (r, z) of the piece (r ≥ 0). */
export function pieceNormal(p: Piece, r: number, z: number): [number, number] {
  if (p.kind === 'line') {
    const len = Math.hypot(p.slope, 1);
    return [-p.slope / len, 1 / len];
  }
  const k = p.up ? 1 / p.rad : -1 / p.rad;
  return [(r - p.cr) * k, (z - p.cz) * k];
}

export function surfaceZ(s: SurfaceProfile, r: number): number {
  return pieceZ(s.pieces[pieceIndex(s, r)]!, Math.abs(r));
}

/** dz/d|r| including the edge profile and Fresnel rings; ±Infinity where the profile turns vertical. */
export function surfaceSlope(s: SurfaceProfile, r: number): number {
  return pieceSlope(s.pieces[pieceIndex(s, r)]!, Math.abs(r));
}
