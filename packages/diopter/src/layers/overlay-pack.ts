/**
 * Pure helpers for the reflection overlay (02-core §6.5): canvas sizing, LUT and light packing. No DOM.
 *
 * World frame for the shader: mm, X right, Y up (towards the top of the viewport), Z up towards the viewer,
 * page at Z = 0. Viewport CSS px (x right, y down) map to (x, −y) · MM_PER_PX.
 */
import type { ResolvedEnvironment, ResolvedLight, ResolvedMaterial, Rgb } from '../internal';
import type { OpticsLut } from '../optics/lut';
import { fresnelReflectance } from '../optics/trace';
import { MM_PER_PX } from '../params/units';
import type { LightShape } from '../types';

export type Vec3 = [number, number, number];

const DEG = Math.PI / 180;

/** Texture rows: [θ, tir, ring distance mm, trapped weight] and [back dir r, back weight × absorption (rgb)]. */
export const LUT_ROWS = 2;
/** Ring distance stored when a lens has no Fresnel rings, mm. */
export const NO_RING_MM = 1000;
export const MAX_LIGHTS = 4;
/** Floats per light: five vec4s (see packLights). */
export const LIGHT_STRIDE = 20;
/** Directional lights are drawn on a plane this far away, mm (the shader uses the same constant). */
export const LIGHT_DISTANCE_MM = 1000;
/** DEC-J: the room's contribution is turned down to offset screen blending in sRGB space. */
export const VEIL = 0.5;

/**
 * Canvas size for a lens: an even number of device px covering the disc, so its centre lands on the same
 * device-pixel boundary as the lens root's (whose box is also even). Backing store at min(DPR, 2).
 */
export function canvasSize(diameterPx: number, dpr: number): { css: number; backing: number } {
  let dev = Math.ceil(diameterPx * dpr - 1e-6);
  dev += dev & 1;
  return { css: dev / dpr, backing: dpr > 2 ? 2 * Math.round(dev / dpr) : dev };
}

/** Distance (mm) from each sample to the nearest flagged sample; NO_RING_MM when nothing is flagged. */
export function ringDistance(flags: ArrayLike<number>, stepMm: number): Float32Array {
  const n = flags.length;
  const d = new Float32Array(n);
  let last = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < n; i++) {
    if (flags[i]) last = i;
    d[i] = Math.min(NO_RING_MM, (i - last) * stepMm);
  }
  last = Number.POSITIVE_INFINITY;
  for (let i = n - 1; i >= 0; i--) {
    if (flags[i]) last = i;
    d[i] = Math.min(d[i]!, (last - i) * stepMm);
  }
  return d;
}

/**
 * The LUT as an n × LUT_ROWS RGBA float image (row 0 first).
 * - θ = atan(front slope): bounded where the face turns vertical, and linear interpolation stays sane there.
 * - tir: 1 where no green light reaches the page (the SVG layer shows black; the overlay adds the TIR ring).
 * - ring distance, for anti-aliased glints at Fresnel ring boundaries.
 * - trapped weight (TIR zone only): light that enters but neither reaches the page nor leaves through the
 *   front after one back reflection. The shader lets it see the room horizontally (the prototype's fallback).
 * - back reflection: radial direction after leaving the front, and its weight with Beer–Lambert absorption
 *   along the back path per channel.
 */
export function packLut(lut: OpticsLut, material: ResolvedMaterial): Float32Array {
  const { n } = lut;
  const out = new Float32Array(n * 4 * LUT_ROWS);
  const ring = ringDistance(lut.ringFlag, lut.radiusMm / (n - 1));
  const dir = fillGaps(lut.backDirR, lut.backWeight);
  const a = material.absorptionPerMm;
  for (let i = 0; i < n; i++) {
    const th = Math.atan(lut.frontSlope[i]!);
    const tirFlag = lut.tir[i]!;
    const tIn = 1 - fresnelReflectance(Math.cos(th), 1, material.ior);
    const k = i * 4;
    out[k] = th;
    out[k + 1] = tirFlag;
    out[k + 2] = ring[i]!;
    out[k + 3] = tirFlag ? Math.max(0, tIn - lut.backWeight[i]!) * Math.exp(-2 * a[1] * lut.pathMm[i]!) : 0;
    const m = (n + i) * 4;
    out[m] = dir[i]!;
    // 3-tap box: rays blocked by a Fresnel riser drop single samples (sub-pixel seams that would sparkle).
    for (let j = Math.max(0, i - 1); j <= Math.min(n - 1, i + 1); j++) {
      const w = lut.backWeight[j]! / 3;
      for (let c = 0; c < 3; c++) out[m + 1 + c]! += w * Math.exp(-a[c]! * lut.backPathMm[j]!);
    }
  }
  return out;
}

/**
 * `dir` where `weight` > 0; across runs of zero weight, interpolated between the neighbours (held at the
 * ends), so interpolating the texture never swings the direction to the "no reflection" placeholder.
 */
export function fillGaps(dir: Float32Array, weight: Float32Array): Float32Array {
  const n = dir.length;
  const out = Float32Array.from(dir);
  let prev = -1;
  for (let i = 0; i <= n; i++) {
    if (i < n && !(weight[i]! > 0)) continue;
    // Samples prev+1 … i−1 have no reflection.
    const lo = prev >= 0 ? dir[prev]! : undefined;
    const hi = i < n ? dir[i]! : undefined;
    for (let j = prev + 1; j < i; j++) {
      out[j] =
        lo === undefined
          ? (hi ?? out[j]!)
          : hi === undefined
            ? lo
            : lo + ((hi - lo) * (j - prev)) / (i - prev);
    }
    prev = i;
  }
  return out;
}

/** Per shape: shader id, aspect (width / height), edge softness and ring inner radius, relative to size. */
const SHAPES: Record<LightShape, [number, number, number, number]> = {
  softbox: [1, 0.7, 0.06, 0],
  window: [2, 0.82, 0.003, 0],
  ring: [3, 1, 0.01, 0.8],
  bulb: [4, 1, 0, 0],
};

/**
 * Up to MAX_LIGHTS lights as vec4s, LIGHT_STRIDE floats each:
 *   [c, shape]        c = unit vector towards the light (positional: from the lens centre); shape 0 = off
 *   [u, positional]   u = horizontal axis of the light's plane (v = c × u in the shader)
 *   [position, soft]  position (positional only), world mm; edge softness, mm on the light's plane
 *   [radiance, 0]     linear RGB × intensity
 *   [hw, hh, inner, 0]  half width / half height on the plane, mm; ring inner radius ratio
 * Directional sizes are on a plane LIGHT_DISTANCE_MM away; `sizeDeg` is the full angle of the shape's
 * geometric-mean size (as the presets were derived). Positional: `sizeMm` is that size directly.
 */
export function packLights(
  lights: readonly ResolvedLight[],
  lens: Vec3,
  viewportW: number,
  viewportH: number,
): Float32Array {
  const out = new Float32Array(MAX_LIGHTS * LIGHT_STRIDE);
  lights.slice(0, MAX_LIGHTS).forEach((l, i) => {
    const [id, aspect, soft, inner] = SHAPES[l.shape];
    const lit = l.radiance[0] + l.radiance[1] + l.radiance[2] > 0;
    let c: Vec3 = [0, 0, 1];
    let u: Vec3 = [-1, 0, 0];
    let pos: Vec3 = [0, 0, 0];
    let s: number;
    if (l.type === 'directional') {
      const az = l.azimuthDeg * DEG;
      const el = l.elevationDeg * DEG;
      c = [Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el)];
      u = [-Math.cos(az), Math.sin(az), 0];
      s = LIGHT_DISTANCE_MM * Math.tan((Math.min(l.sizeDeg, 170) * DEG) / 2);
    } else {
      pos = [
        (l.relativeX ? l.x * viewportW : l.x) * MM_PER_PX,
        -(l.relativeY ? l.y * viewportH : l.y) * MM_PER_PX,
        l.heightMm,
      ];
      const d: Vec3 = [pos[0] - lens[0], pos[1] - lens[1], pos[2] - lens[2]];
      const len = Math.hypot(...d);
      if (len > 1e-9) c = [d[0] / len, d[1] / len, d[2] / len];
      const h = Math.hypot(c[0], c[1]);
      if (h > 1e-6) u = [-c[1] / h, c[0] / h, 0];
      s = l.sizeMm / 2;
    }
    const r = Math.sqrt(aspect);
    out.set(
      [
        ...c,
        lit ? id : 0,
        ...u,
        l.type === 'positional' ? 1 : 0,
        ...pos,
        soft * s,
        ...l.radiance,
        0,
        s * r,
        s / r,
        inner,
        0,
      ],
      i * LIGHT_STRIDE,
    );
  });
  return out;
}

const TINTS: [Rgb, Rgb, Rgb] = [
  [1, 0.98, 0.94],
  [1, 0.96, 0.9],
  [1, 0.97, 0.93],
];

/** Ceiling, walls and floor radiance (slightly warm, as in the prototype) × VEIL, as three vec3s. */
export function packRoom(room: ResolvedEnvironment['room']): Float32Array {
  const v = [room.ceiling, room.walls, room.floor];
  return Float32Array.from(TINTS.flatMap((t, i) => t.map((x) => x * v[i]! * VEIL)));
}

/**
 * Projected (cosine-weighted) solid angle of a light's shape, as `packLights` draws it, centred straight above the
 * page, its geometric-mean half-size subtending tan⁻¹(t): rectangles of aspect a (half-sides t·√a, t/√a), discs,
 * and rings (an annulus from `inner`·t to t). A whole uniform sky is π, like `roomIrradiance`.
 */
function projectedSolidAngle(shape: LightShape, t: number): number {
  const [, aspect, , inner] = SHAPES[shape];
  const disc = (r: number) => (Math.PI * r * r) / (1 + r * r);
  if (shape === 'bulb') return disc(t);
  if (shape === 'ring') return disc(t) - disc(inner * t);
  const a = t * Math.sqrt(aspect);
  const b = t / Math.sqrt(aspect);
  const ha = Math.sqrt(1 + a * a);
  const hb = Math.sqrt(1 + b * b);
  return 2 * ((a / ha) * Math.atan(b / ha) + (b / hb) * Math.atan(a / hb));
}

/**
 * Irradiance a light puts on the page, relative to page white: radiance × projected solid angle, × sin(elevation)
 * for a directional light off the zenith. Positional lights are taken as overhead (the lens position isn't known
 * here).
 */
export function lightIrradiance(l: ResolvedLight, liftMm: number): number {
  const radiance = (l.radiance[0] + l.radiance[1] + l.radiance[2]) / 3;
  if (l.type === 'directional') {
    const t = Math.tan((Math.min(l.sizeDeg, 170) * DEG) / 2);
    return radiance * projectedSolidAngle(l.shape, t) * Math.sin(l.elevationDeg * DEG);
  }
  return radiance * projectedSolidAngle(l.shape, l.sizeMm / 2 / Math.max(l.heightMm - liftMm, 1));
}

/** Irradiance from the room, relative to page white: the ceiling above the 35° edge the overlay uses, walls below. */
export function roomIrradiance(room: ResolvedEnvironment['room']): number {
  return Math.PI * (0.671 * room.ceiling + 0.329 * room.walls);
}

/**
 * What a dust speck on the glass scatters back, relative to page white: about a third of the light falling on it
 * from every light and the room (at the lens's height).
 */
export function dustBrightness(env: ResolvedEnvironment, liftMm: number): number {
  const e = env.lights.reduce((a, l) => a + lightIrradiance(l, liftMm), 0) + roomIrradiance(env.room);
  return (0.35 * e) / Math.PI;
}
