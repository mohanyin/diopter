/**
 * LUT → device-pixel maps for the refraction filter (02-core §4.3): alpha planes for displacement, RGBA for T.
 *
 * Geometry shared by every map:
 * - Square, `mapSizePx` device px, centred on the lens axis: pixel (i, j) has its centre at
 *   (i + ½ − size/2, j + ½ − size/2) device px from the axis. `computeMapSize` returns an even size, so the
 *   axis sits on the corner between the four central pixels; the filter must place the map's top-left on a
 *   whole device pixel (the lens is snapped, DEC-K).
 * - The LUT is interpolated linearly in r and sampled at pixel centres.
 * - Outside the disc (r > radius) the radial displacement is held at d(radius): the field is continued, not
 *   zeroed. Only the mask makes those pixels invisible, but they matter in three places: (1) the fine pass reads
 *   the coarse output up to K px beyond the rim, and a zero field there leaves rim pixels nothing to correct
 *   with outward; (2) with 0 encoded as byte 128 (+step/2, which rounds to ±1 px) pixels just outside the rim
 *   can't be solved back to identity either; (3) the post-blur and the mask's anti-aliased ring read them, and
 *   continued lens content blends better there than unlensed page. With a zero field the solver missed 0.2–0.4%
 *   of pixels in the outer ring and blur band; with the continued field it is exact there.
 *
 * Coarse maps: every displacement rides in alpha, the one channel browsers never colour-manage (FACT-14: on a
 * wide-gamut display Chromium converts feImage RGB before the displacement reads it). One alpha byte holds one
 * axis, so each channel c gets two maps and two passes, x then y:
 *   x pass: feImage(X_c) → feColorMatrix(R = A, G = 128/255) → feDisplacementMap(SourceGraphic)
 *   y pass: feImage(Y_c) → feColorMatrix(R = 128/255, G = A) → feDisplacementMap(x pass)
 * byte = round(127.5 + 127.5·d/peak_c) clamped to 0…255, d in CSS px (d_mm · pxPerMm); `scale_c` = 2·peak_c.
 * The y pass at output pixel j samples the x pass at m = j + (u, oy(j)), and the x pass there samples the page
 * at m + (ox(m), u); u is the neutral axis's offset (decode.ts `neutralOffset`, 0 unless scale·DPR ≥ ~255).
 * So Y_c is laid out like every other map and holds Dy(j) − u, while X_c is laid out where the y pass lands:
 * X_c(m) holds Dx(j) − u for the output pixel j that lands on m; when several do, the one nearest the axis
 * wins (a folding rim sends outer pixels onto rows the interior uses, and the interior must stay exact), and
 * pixels nothing lands on copy the one above. That needs the engine's rule, and an X map `marginPx` rows taller on each side
 * than the others, because m can reach as far as the lens box's source margin.
 * peak_c is the largest |d| over samples with transmission_c ≥ 2% (`TRANSMISSION_FLOOR`); |d| beyond it is
 * clamped to the peak (those pixels are near-black after the T multiply). The fine solver targets the same
 * clamped field.
 *
 * T map: RGB transmission (0…1 → 0…255); A = the lens mask (anti-aliased disc coverage, 255 inside, 0 outside).
 * The filter multiplies by it premultiplied, which tints and masks in one step. The mask rides in alpha because
 * browsers colour-manage RGB but never alpha (FACT-14).
 */
import type { Bitmap, Channel, Lut, PerChannel } from '../internal';
import { linearToSrgb } from '../params/color';
import { applyRule, decodeByte, neutralOffset, type Rule } from './decode';

/** Smallest peak used for encoding, CSS px: keeps `scale` sane for an (almost) flat lens. */
const MIN_PEAK_PX = 0.5;

/**
 * Samples transmitting less than this (per channel) don't size the peak or the source margin. A rounded or
 * bevelled rim reaches huge |d| (slope ≈ 19 for the marble) exactly where almost nothing gets through; sizing
 * the 8-bit range from those samples would waste it on pixels that end up black and inflate the step.
 */
export const TRANSMISSION_FLOOR = 0.02;

export interface MapGeometry {
  /** Device px per CSS px. */
  dpr: number;
  /** Map width = height, device px (see `computeMapSize`). */
  mapSizePx: number;
  /** CSS px per mm (96/25.4). */
  pxPerMm: number;
}

export interface CoarseOptions extends MapGeometry {
  /** Gap between the page and the lens's lowest point, mm: d = offsetMm + slope · heightMm. */
  heightMm: number;
  /**
   * Upper bound on each channel's encoding peak, CSS px (default: none). Steep rim rays beyond it are clamped
   * like the unlit ones: it keeps the 8-bit step small and WebKit under its filter size limit (sampling/scope.ts).
   */
  maxPeakPx?: number | undefined;
  /** The engine's offset rounding: the X maps are laid out where the y pass lands. */
  rule: Rule;
  /** Rows the X maps extend beyond the others on each side, device px (the lens box's source margin). Default 0. */
  marginPx?: number | undefined;
}

export interface CoarseMaps {
  /** Per channel: the x pass's map, an alpha plane mapSizePx wide and mapSizePx + 2·marginPx tall. */
  x: PerChannel<Bitmap>;
  /** Per channel: the y pass's map, an alpha plane mapSizePx². */
  y: PerChannel<Bitmap>;
  /** Rows the X maps extend beyond the Y maps on each side, device px. */
  marginPx: number;
  /** The encoding peak per channel, CSS px (= scale/2, ≥ the largest |d| among samples with T ≥ 2%). */
  peakPx: PerChannel<number>;
  /** feDisplacementMap `scale` per channel, CSS px. Write it with `String(scale)`: the solver decodes with it. */
  scale: PerChannel<number>;
}

export interface MapSizeOptions {
  radiusMm: number;
  pxPerMm: number;
  dpr: number;
  /** The fine pass's reach K, device px (`searchRadius(rule)`; 5, or 9 for trunchalf). */
  reachPx: number;
  /** Post-blur σ, device px (0 = no blur). */
  blurSigmaPx: number;
}

/**
 * Map size in device px: the disc's diameter plus, on each side, the fine pass's reach K and ⌈3σ⌉ of blur
 * support. Rounded up to an even number so the lens axis falls on a pixel corner.
 */
export function computeMapSize(o: MapSizeOptions): number {
  const diameter = Math.ceil(2 * o.radiusMm * o.pxPerMm * o.dpr - 1e-6);
  const margin = Math.ceil(o.reachPx) + Math.ceil(3 * Math.max(0, o.blurSigmaPx) - 1e-9);
  const size = Math.max(2, diameter + 2 * margin);
  return size + (size & 1);
}

/** Radial displacement table for one channel in CSS px: d_i = (offsetMm_i + slope_i · heightMm) · pxPerMm. */
export function displacementTable(
  lut: Lut,
  channel: Channel,
  heightMm: number,
  pxPerMm: number,
): Float64Array {
  const off = lut.offsetMm[channel];
  const slope = lut.slope[channel];
  const out = new Float64Array(lut.n);
  for (let i = 0; i < lut.n; i++) out[i] = (off[i]! + slope[i]! * heightMm) * pxPerMm;
  return out;
}

/** Largest |d| (CSS px) of a displacement table over samples whose transmission is ≥ `TRANSMISSION_FLOOR`. */
export function litPeakPx(table: Float64Array, transmission: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < table.length; i++) {
    if (transmission[i]! >= TRANSMISSION_FLOOR) peak = Math.max(peak, Math.abs(table[i]!));
  }
  return peak;
}

/** Clamps a displacement table to ±peak in place, and returns it. */
export function clampTable(table: Float64Array, peak: number): Float64Array {
  for (let i = 0; i < table.length; i++) {
    const v = table[i]!;
    table[i] = v > peak ? peak : Math.max(v, -peak);
  }
  return table;
}

/**
 * The largest page radius any visible pixel samples, mm: max |r + d(r)| over samples (any channel) whose
 * transmission is ≥ `TRANSMISSION_FLOOR`, with |d| clamped to `maxPeakMm` as the maps clamp it. Sizes the lens
 * element's source margin.
 */
export function maxSourceRadiusMm(
  lut: Lut,
  heightMm: number,
  maxPeakMm: number = Number.POSITIVE_INFINITY,
): number {
  let max = 0;
  for (let c = 0; c < 3; c++) {
    const off = lut.offsetMm[c as Channel];
    const slope = lut.slope[c as Channel];
    const tr = lut.transmission[c as Channel];
    for (let i = 0; i < lut.n; i++) {
      if (tr[i]! < TRANSMISSION_FLOOR) continue;
      const r = lut.n > 1 ? (i * lut.radiusMm) / (lut.n - 1) : 0;
      const d = off[i]! + slope[i]! * heightMm;
      max = Math.max(max, Math.abs(r + Math.min(Math.max(d, -maxPeakMm), maxPeakMm)));
    }
  }
  return max;
}

/** Pixel-grid geometry of a map, derived once per map. */
export interface Grid {
  size: number;
  /** Axis position in pixel coordinates (= size / 2). */
  centre: number;
  /** Disc radius, device px. */
  radiusPx: number;
  /** LUT index per device px of radius: (n − 1) / radiusPx. */
  indexPerPx: number;
  /** Last LUT index (n − 1). */
  last: number;
}

export function makeGrid(lut: Lut, g: MapGeometry): Grid {
  const radiusPx = lut.radiusMm * g.pxPerMm * g.dpr;
  return {
    size: g.mapSizePx,
    centre: g.mapSizePx / 2,
    radiusPx,
    indexPerPx: radiusPx > 0 ? (lut.n - 1) / radiusPx : 0,
    last: lut.n - 1,
  };
}

/** Linear interpolation of a LUT-shaped table at fractional index t ≥ 0 (clamped to the last sample). */
function lerpAt(table: ArrayLike<number>, t: number, last: number): number {
  if (t >= last) return table[last]!;
  const k = Math.floor(t);
  const f = t - k;
  return table[k]! + (table[k + 1]! - table[k]!) * f;
}

/**
 * Fills `dx`, `dy` with the ideal displacement (CSS px) at the centres of row `j`, continued at d(radius)
 * outside the disc. Shared by the coarse rasterizer and the fine solver, so both see the same field.
 */
export function fieldRow(table: Float64Array, g: Grid, j: number, dx: Float64Array, dy: Float64Array): void {
  const y = j + 0.5 - g.centre;
  const r2max = g.radiusPx * g.radiusPx;
  for (let i = 0; i < g.size; i++) {
    const x = i + 0.5 - g.centre;
    const r2 = x * x + y * y;
    if (r2 === 0) {
      dx[i] = 0;
      dy[i] = 0;
      continue;
    }
    const r = Math.sqrt(r2);
    const s = lerpAt(table, r2 > r2max ? g.last : r * g.indexPerPx, g.last) / r;
    dx[i] = s * x;
    dy[i] = s * y;
  }
}

/** Anti-aliased coverage of the disc for a pixel whose centre is `r` device px from the axis. */
function coverage(r: number, radiusPx: number): number {
  const c = radiusPx - r + 0.5;
  return c <= 0 ? 0 : Math.min(c, 1);
}

/** Encodes a displacement (CSS px) for a map with the given peak (= scale/2). */
function encode(d: number, invPeak: number): number {
  const v = Math.round(127.5 + 127.5 * d * invPeak);
  return v < 0 ? 0 : Math.min(v, 255);
}

/**
 * Picks the coarse `scale` (CSS px) for a channel: 2·peak, nudged up by at most ~1.5% so that none of the 256
 * decodable values lands within float32 noise of a rounding boundary (every rule's boundaries lie on multiples
 * of ½ device px). The CPU solver decodes in float64, the engine in float32; this keeps them in agreement.
 * Returned as a float32 value, so `String(scale)` parses back to exactly the number the solver used.
 */
export function coarseScale(peakPx: number, dpr: number): number {
  const base = 2 * Math.max(peakPx, MIN_PEAK_PX);
  for (let n = 0; n < 64; n++) {
    const s = Math.fround(base * (1 + n / 4096));
    if (clearOfBoundaries(s * dpr)) return s;
  }
  return Math.fround(base);
}

function clearOfBoundaries(scaleDev: number): boolean {
  const eps = 1e-4 + 1e-6 * scaleDev;
  for (let v = 0; v < 256; v++) {
    const h = 2 * scaleDev * (v / 255 - 0.5); // decoded offset in half device px
    if (Math.abs(h - Math.round(h)) < 2 * eps) return false;
  }
  return true;
}

/** Rasterizes the coarse X and Y maps of all three channels for `opts.heightMm` (see header). */
export function rasterizeCoarse(lut: Lut, opts: CoarseOptions): CoarseMaps {
  const g = makeGrid(lut, opts);
  const N = g.size;
  const E = opts.marginPx ?? 0;
  const H = N + 2 * E;
  const { dpr, rule } = opts;
  const tables = [0, 1, 2].map((c) => displacementTable(lut, c as Channel, opts.heightMm, opts.pxPerMm));
  const cap = opts.maxPeakPx ?? Number.POSITIVE_INFINITY;
  const scale = tables.map((t, c) =>
    coarseScale(Math.min(litPeakPx(t, lut.transmission[c as Channel]), cap), dpr),
  ) as PerChannel<number>;
  const peakPx = scale.map((s) => s / 2) as PerChannel<number>;
  for (const c of [0, 1, 2] as Channel[]) clampTable(tables[c]!, peakPx[c]);
  const r2max = g.radiusPx * g.radiusPx;

  const ch = ([0, 1, 2] as const).map((c) => {
    const decode = new Int16Array(256);
    for (let v = 0; v < 256; v++) decode[v] = applyRule(rule, decodeByte(v, scale[c]) * dpr);
    const u = neutralOffset(rule, scale[c], dpr);
    return {
      table: tables[c]!,
      inv: 1 / peakPx[c],
      decode,
      u,
      uCss: u / dpr,
      x: new Uint8Array(N * H),
      y: new Uint8Array(N * N),
      // One output column's contributions to the X column it lands in (i + u): the target from the output
      // pixel nearest the axis, and that pixel's r².
      target: new Float64Array(H),
      r2: new Float64Array(H),
    };
  });

  for (let i = 0; i < N; i++) {
    const x = i + 0.5 - g.centre;
    for (const c of ch) c.r2.fill(Number.POSITIVE_INFINITY);
    for (let j = 0; j < N; j++) {
      const y = j + 0.5 - g.centre;
      const r2 = x * x + y * y;
      const r = Math.sqrt(r2);
      // Same arithmetic as fieldRow: (d / r) · x, with d held at d(R) outside the disc.
      // r = 0 only happens for odd sizes; d(0) is 0 there, so encode 0.
      const t = r2 > r2max ? g.last : r * g.indexPerPx;
      for (const c of ch) {
        const s = r > 0 ? lerpAt(c.table, t, g.last) / r : 0;
        const vy = encode(s * y - c.uCss, c.inv);
        c.y[j * N + i] = vy;
        const m = j + c.decode[vy]! + E;
        if (m >= 0 && m < H && r2 < c.r2[m]!) {
          c.r2[m] = r2;
          c.target[m] = s * x - c.uCss;
        }
      }
    }
    for (const c of ch) {
      const col = i + c.u;
      if (col >= N) continue;
      let last = -1;
      for (let m = 0; m < H; m++) {
        if (c.r2[m]! < Number.POSITIVE_INFINITY) {
          const v = encode(c.target[m]!, c.inv);
          if (last < 0) for (let k = 0; k < m; k++) c.x[k * N + col] = v; // leading gap: the first value
          c.x[m * N + col] = last = v;
        } else if (last >= 0) {
          c.x[m * N + col] = last;
        }
      }
      if (last < 0) for (let m = 0; m < H; m++) c.x[m * N + col] = 128;
    }
  }
  // Columns left of u receive nothing (the y pass never lands there): copy the first filled one.
  for (const c of ch) {
    for (let col = 0; col < c.u && col + c.u < N; col++) {
      for (let m = 0; m < H; m++) c.x[m * N + col] = c.x[m * N + c.u]!;
    }
  }
  const plane = (w: number, h: number, data: Uint8Array): Bitmap => ({ width: w, height: h, data });
  return {
    x: ch.map((c) => plane(N, H, c.x)) as PerChannel<Bitmap>,
    y: ch.map((c) => plane(N, N, c.y)) as PerChannel<Bitmap>,
    marginPx: E,
    peakPx,
    scale,
  };
}

/** Radial sub-samples (device px) used to box-filter T over a pixel's footprint. */
const T_SUBSAMPLES = [-0.375, -0.125, 0.125, 0.375] as const;

/**
 * Side of the T map, device px: the disc plus a pixel of anti-aliasing on each side, even so its centre falls on
 * the same pixel corner as the other maps'. It doesn't depend on height or blur, so height changes keep it.
 */
export function transmissionSize(radiusMm: number, pxPerMm: number, dpr: number): number {
  const size = Math.ceil(2 * radiusMm * pxPerMm * dpr - 1e-6) + 2;
  return size + (size & 1);
}

/** Radial steps per device px of the disc maps' lookup table. */
const DISC_STEPS = 16;

/**
 * A radially symmetric disc map, `transmissionSize` square with `bpp` bytes per pixel. `fill` writes the pixel at
 * `r` device px from the axis into `px` (0…255, unrounded). It is sampled every 1/16 px into a table that ends
 * exactly on the disc's anti-aliased edge (so the mask's kinks at R ± ½ fall on samples), and pixels interpolate
 * it (`outside` beyond the edge). One quadrant is computed and mirrored.
 */
function discMap(
  lut: Lut,
  opts: Omit<MapGeometry, 'mapSizePx'>,
  outside: readonly number[],
  fill: (r: number, g: Grid, px: Float32Array) => void,
): Bitmap {
  const N = transmissionSize(lut.radiusMm, opts.pxPerMm, opts.dpr);
  const g = makeGrid(lut, { ...opts, mapSizePx: N });
  const bpp = outside.length;
  const edge = g.radiusPx + 0.5;
  const last = Math.floor(edge * DISC_STEPS);
  const phase = edge - last / DISC_STEPS; // sample k sits at phase + k / DISC_STEPS; the last one at the edge
  const table = new Float32Array((last + 2) * bpp);
  for (let k = 0; k <= last; k++) fill(phase + k / DISC_STEPS, g, table.subarray(k * bpp, (k + 1) * bpp));
  table.copyWithin((last + 1) * bpp, last * bpp, (last + 1) * bpp); // lerp at the edge reads one past it
  const data = new Uint8Array(N * N * bpp);
  const half = N / 2;
  const row = N * bpp;
  for (let j = 0; j < half; j++) {
    const y = j + 0.5 - g.centre;
    const top = j * row;
    const bottom = (N - 1 - j) * row;
    for (let i = 0; i < half; i++) {
      const x = i + 0.5 - g.centre;
      const r = Math.sqrt(x * x + y * y);
      const left = i * bpp;
      const right = (N - 1 - i) * bpp;
      const t = Math.max(0, (r - phase) * DISC_STEPS);
      const k = Math.floor(t);
      const f = t - k;
      for (let c = 0; c < bpp; c++) {
        const v =
          r >= edge ? outside[c]! : clampByte(table[k * bpp + c]! * (1 - f) + table[(k + 1) * bpp + c]! * f);
        data[top + left + c] = v;
        data[top + right + c] = v;
        data[bottom + left + c] = v;
        data[bottom + right + c] = v;
      }
    }
  }
  return { width: N, height: N, data };
}

/**
 * Rasterizes the transmission (T) map, `transmissionSize` square: RGB = per-channel transmission, A = the lens
 * mask (disc coverage).
 * - The filter multiplies sRGB-encoded page colours by it, so T is stored sRGB-encoded: encode(T·x) ≈
 *   encode(T)·encode(x) within a couple of levels over the whole range, where storing linear T would darken
 *   clear glass about twice as much as it should (0.92 would act like 0.83).
 * - Smoothed at the rim and across sharp LUT features (TIR edge, Fresnel seams): each pixel averages T over its
 *   radial footprint (4 sub-samples, clamped to the disc). Pixels the disc touches at all keep the inside value
 *   rather than blending towards white, because the mask already anti-aliases the rim; blending here too would
 *   brighten it. Outside the disc: white, A = 0.
 */
export function rasterizeTransmission(lut: Lut, opts: Omit<MapGeometry, 'mapSizePx'>): Bitmap {
  const [tr, tg, tb] = lut.transmission;
  const k = 1 / T_SUBSAMPLES.length;
  return discMap(lut, opts, [255, 255, 255, 0], (r, g, px) => {
    let sr = 0;
    let sg = 0;
    let sb = 0;
    for (const dr of T_SUBSAMPLES) {
      const rr = r + dr;
      const t = (rr <= 0 ? 0 : Math.min(rr, g.radiusPx)) * g.indexPerPx;
      sr += lerpAt(tr, t, g.last);
      sg += lerpAt(tg, t, g.last);
      sb += lerpAt(tb, t, g.last);
    }
    px[0] = 255 * linearToSrgb(sr * k);
    px[1] = 255 * linearToSrgb(sg * k);
    px[2] = 255 * linearToSrgb(sb * k);
    px[3] = 255 * coverage(r, g.radiusPx);
  });
}

/** Viewer model for defocus: pupil diameter and viewing distance, mm (an eye or a camera at reading distance). */
const PUPIL_MM = 6;
const VIEWER_MM = 350;
/** The soft layer's blur σ, CSS px. Softness weights are blur σ / this, so 1 = fully soft. */
export const SOFT_SIGMA_PX = 3;

/**
 * Softness per LUT sample, 0…1 (green): how much of the soft (blurred) layer each zone of the lens shows.
 *
 * The lens is drawn as a pinhole camera sees it, so every zone is sharp. A real viewer has a pupil and focuses on
 * the centre's image, which lies h·m₀ below the lens; a zone with radial magnification m images the page at h·m
 * instead, and is blurred by pupil · viewer · |1/(viewer + h·m₀) − 1/(viewer + h·m)| (on the lens plane). That
 * softens the stretched, colour-split outer zones of a fast spherical lens the way photos show them. Zones that
 * squeeze the page (|m| < 1, a rounded rim) also get blur, against aliasing.
 */
export function softnessProfile(lut: Lut, heightMm: number, pxPerMm: number): Float32Array {
  const n = lut.n;
  const dr = lut.radiusMm / (n - 1);
  const off = lut.offsetMm[1];
  const slope = lut.slope[1];
  const s = (i: number) => i * dr + off[i]! + slope[i]! * heightMm;
  const mAt = (i: number) => {
    const a = Math.max(0, i - 2);
    const b = Math.min(n - 1, i + 2);
    const ds = s(b) - s(a);
    return ds === 0 ? 1e6 : ((b - a) * dr) / ds;
  };
  const depth0 = VIEWER_MM + heightMm * mAt(2);
  const raw = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const m = mAt(i);
    const depth = Math.max(VIEWER_MM + heightMm * m, 10);
    const blurPx = 0.25 * PUPIL_MM * VIEWER_MM * Math.abs(1 / depth0 - 1 / depth) * pxPerMm; // σ ≈ radius / 2
    const alias = Math.abs(m) < 1 ? 1.5 * Math.min(2, 1 / Math.abs(m) - 1) : 0;
    raw[i] = Math.min(1, Math.max(blurPx, alias) / SOFT_SIGMA_PX);
  }
  // Finite differences spike at folds: smooth over ±8 samples.
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let count = 0;
    for (let j = Math.max(0, i - 8); j <= Math.min(n - 1, i + 8); j++, count++) sum += raw[j]!;
    out[i] = sum / count;
  }
  return out;
}

/** The softness (S) map: an alpha plane, `transmissionSize` square like T, from `softnessProfile`. */
export function rasterizeSoftness(
  lut: Lut,
  profile: Float32Array,
  opts: Omit<MapGeometry, 'mapSizePx'>,
): Bitmap {
  return discMap(lut, opts, [0], (r, g, px) => {
    px[0] = 255 * lerpAt(profile, Math.min(r, g.radiusPx) * g.indexPerPx, g.last);
  });
}

function clampByte(v: number): number {
  const b = Math.round(v);
  return b < 0 ? 0 : Math.min(b, 255);
}
