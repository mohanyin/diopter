/**
 * @mohanyin/diopter/debug: what the lens computes, as images, for debug views (CORE-S3, DEMO-S1).
 *
 * Pure and SSR-safe (no DOM): every image is RGBA bytes, ready for `new ImageData(img.data, img.width, img.height)`.
 * It's a separate entry, so the core bundle doesn't pay for it. The images come from the same radial LUT the lens
 * rasterizes its maps from, sampled once per pixel over a square that just covers the lens; pixels outside the
 * glass are transparent.
 */
import type { Lut } from './internal';
import { TRANSMISSION_FLOOR } from './maps/rasterize';
import { buildLut } from './optics/lut';
import { resolveParams } from './params/resolve';
import { mmToPx } from './params/units';
import type { ParamsInput } from './types';

/** An RGBA image, rows top to bottom. */
export interface DebugImage {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
}

export interface DebugMaps {
  /**
   * Where each point of the glass looks on the page, green channel, at the current height: R = x and G = y offset
   * around 128 (right and down are > 128), scaled so the largest offset reaches 0 or 255. Blue marks samples whose
   * light doesn't reach the page (total internal reflection), which the lens shows black.
   */
  displacement: DebugImage;
  /** The offset at full scale in `displacement` (R or G at 1 or 255), CSS px: the largest lit one, capped at 2R. */
  maxDisplacementPx: number;
  /** Glass the (green) ray passes through, black = none → white = `maxThicknessMm`. */
  thickness: DebugImage;
  maxThicknessMm: number;
  /** Front-surface normals as a normal map: RGB = (n + 1) / 2, x right, y up, z towards the viewer. */
  normals: DebugImage;
  /** Light that gets through the glass per channel (absorption and Fresnel losses). */
  transmission: DebugImage;
}

export interface DebugMapOptions {
  /** Side of each image in px. Default 256. */
  size?: number | undefined;
}

/** Linear interpolation into a LUT array at radius rMm. */
function sampler(lut: Lut): (a: ArrayLike<number>, rMm: number) => number {
  const last = lut.n - 1;
  return (a, rMm) => {
    const t = Math.min(last, (rMm / lut.radiusMm) * last);
    const k = Math.min(Math.floor(t), last - 1);
    const f = t - k;
    return a[k]! + (a[k + 1]! - a[k]!) * f;
  };
}

/** Debug images for a lens: the same params `createMagnifier` takes. */
export function debugMaps(input: ParamsInput = {}, options: DebugMapOptions = {}): DebugMaps {
  const asked = Math.round(options.size ?? 256);
  const size = Number.isFinite(asked) ? Math.max(2, Math.min(2048, asked)) : 256;
  const { params } = resolveParams(input);
  const lut = buildLut(params);
  const at = sampler(lut);
  const R = lut.radiusMm;
  const h = params.placement.heightMm;
  const image = (): DebugImage => ({
    width: size,
    height: size,
    data: new Uint8ClampedArray(size * size * 4),
  });
  const out = { displacement: image(), thickness: image(), normals: image(), transmission: image() };

  // Scale like the maps: lit samples only, capped at 2R (grazing rim rays would otherwise flatten the interior).
  let maxD = 0;
  let maxT = 0;
  for (let i = 0; i < lut.n; i++) {
    if (lut.transmission[1][i]! >= TRANSMISSION_FLOOR)
      maxD = Math.max(maxD, Math.abs(lut.offsetMm[1][i]! + lut.slope[1][i]! * h));
    maxT = Math.max(maxT, lut.pathMm[i]!);
  }
  maxD = Math.min(maxD, 2 * R);
  const step = (2 * R) / size;
  for (let j = 0; j < size; j++) {
    const y = R - (j + 0.5) * step; // up
    for (let i = 0; i < size; i++) {
      const x = (i + 0.5) * step - R;
      const r = Math.hypot(x, y);
      if (r > R) continue;
      const k = (j * size + i) * 4;
      const ux = r > 0 ? x / r : 0;
      const uy = r > 0 ? y / r : 0;
      const tir = at(lut.tir, r) > 0.5;
      const d = Math.max(-1, Math.min(1, (at(lut.offsetMm[1], r) + at(lut.slope[1], r) * h) / (maxD || 1)));
      // Screen y points down: an upward offset (uy > 0) is G < 128.
      out.displacement.data.set([128 + 127 * d * ux, 128 - 127 * d * uy, tir ? 255 : 128, 255], k);
      const t = (255 * at(lut.pathMm, r)) / (maxT || 1);
      out.thickness.data.set([t, t, t, 255], k);
      // The surface rises towards the centre for a convex front: slope dz/dr < 0 tilts the normal outwards.
      const s = at(lut.frontSlope, r);
      const len = Math.hypot(s, 1);
      out.normals.data.set(
        [127.5 * (1 - (s * ux) / len), 127.5 * (1 - (s * uy) / len), 127.5 * (1 + 1 / len), 255],
        k,
      );
      out.transmission.data.set(
        [
          255 * at(lut.transmission[0], r),
          255 * at(lut.transmission[1], r),
          255 * at(lut.transmission[2], r),
          255,
        ],
        k,
      );
    }
  }
  return { ...out, maxDisplacementPx: mmToPx(maxD), maxThicknessMm: maxT };
}
