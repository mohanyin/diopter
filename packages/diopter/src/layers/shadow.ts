/**
 * Shadow + caustic under the lens (DEC-D, 02-core §6.4). It sits under the lens, so the lens refracts it.
 *
 * Normal compositing only (blend modes inside the lens root would blend within the root's group): one radial
 * gradient of black (darkening) and one of white (brightening), both centred on the light's footprint.
 *
 * The pattern is traced, not drawn: light falling straight down through the lens follows the viewing rays in
 * reverse (the LUT), so the ring of glass at radius r lands at |r + d(r)| on the page. Binning the rings' light
 * by where it lands gives the page's radial irradiance under the lens: the focused disc, the dark ring the light
 * was pulled out of, the bright rings rim zones throw, and the dark band behind a rounded edge. That profile is
 * blurred by the light's angular size (the penumbra) and filled in by the other lights and the room, then turned
 * into gradient stops. The page under the stops is sRGB-encoded, so a linear factor E darkens by 1 − encode(E).
 *
 * Structure: `outer` is positioned at the lens centre by the sampling adapter (a child of the lens root in
 * backdrop mode, inside the scope element in scope mode). `inner` holds the gradients and is offset away from
 * the dominant light by a transform, so moving the lens never rewrites gradients.
 */
import type { Lut, ResolvedLight, ResolvedParams } from '../internal';
import { linearToSrgb } from '../params/color';
import { mmToPx } from '../params/units';
import type { DerivedOptics } from '../types';
import { lightIrradiance, roomIrradiance } from './overlay-pack';

const DEG = Math.PI / 180;
/** Radial bins of the irradiance profile (one gradient stop each). */
const BINS = 48;
/** Brightening is drawn as white over the page; this caps it (a page can't get brighter than white). */
const MAX_GLOW = 0.6;

export interface ShadowLayer {
  /** Recomputes the gradients (params, optics or LUT changed). */
  update(params: ResolvedParams, optics: DerivedOptics, lut: Lut | null): void;
  /** Lens centre moved (viewport CSS px): only positional lights change the offset. */
  place(x: number, y: number): void;
}

/**
 * Radial irradiance of overhead light through the lens at `heightMm`, relative to the unshadowed page (1 = no
 * change): BINS values over page radius 0 … extentMm. Outside the footprint, unblocked light adds 1. Green
 * channel; light that doesn't reach the page (TIR) is lost. `blurMm`: the penumbra's radius.
 */
export function causticProfile(
  lut: Lut,
  heightMm: number,
  blurMm: number,
): { e: Float64Array; extentMm: number } {
  const n = lut.n;
  const R = lut.radiusMm;
  const dr = R / (n - 1);
  const off = lut.offsetMm[1];
  const slope = lut.slope[1];
  const T = lut.transmission[1];
  let sMax = R;
  const s = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    s[i] = Math.abs(i * dr + off[i]! + slope[i]! * heightMm);
    if (T[i]! > 0) sMax = Math.max(sMax, s[i]!);
  }
  // Margin past the footprint: the two box passes reach 2·max(1, round(blur/ds)) bins, plus one bin, so the
  // profile always ends at 1 (no step at the gradient's edge).
  const ds = (Math.min(sMax, 3 * R) + dr + 2 * blurMm) / (BINS - 3);
  const extentMm = BINS * ds;
  // Each LUT ring carries T · r · dr (the 2π cancels against the bins' area, which is also per 2π), split
  // linearly between the two nearest bin centres (whole-bin binning leaves ±1-sample noise per bin).
  const energy = new Float64Array(BINS);
  for (let i = 1; i < n; i++) {
    const u = s[i]! / ds - 0.5;
    const b = Math.floor(u);
    const f = u - b;
    const q = T[i]! * i * dr * dr;
    if (b >= -1 && b < BINS) energy[Math.max(b, 0)]! += q * (1 - f);
    if (b + 1 < BINS) energy[b + 1]! += q * f;
  }
  let e = energy.map((q, b) => {
    const s0 = b * ds;
    const s1 = s0 + ds;
    const outside = Math.max(0, s1 * s1 - Math.max(s0, R) ** 2) / 2; // unblocked light around the footprint
    // Split binning folds the axis side into bin 0, which then gathers 13/24·ds² of area rather than ½·ds².
    const area = b === 0 ? (13 / 24) * ds * ds : (s1 * s1 - s0 * s0) / 2;
    return (q + outside) / area;
  });
  // Penumbra: two passes in which each ring hands its light (e·r) to the rings within the blur radius, mirrored
  // at the axis: ring j sends ring c the fraction r_c / max(W_j, W_c) (W = the r summed over a ring's reach) and
  // keeps the rest. That is detailed balance, so light is conserved exactly and a uniform page stays uniform, and
  // near the axis light spreads over area as a 2D blur would. Virtual unshadowed rings past the edge feed the real
  // ones, so the tail stays at 1.
  const k = Math.max(1, Math.round(blurMm / ds));
  const len = BINS + 2 * k;
  const ring = (b: number) => b + 0.5;
  const at = (b: number) => (b < 0 ? -b - 1 : b);
  const W = Float64Array.from({ length: len }, (_, j) => {
    let w = 0;
    for (let b = j - k; b <= j + k; b++) if (at(b) < len) w += ring(at(b));
    return w;
  });
  let cur = Float64Array.from({ length: len }, (_, b) => (b < BINS ? e[b]! : 1));
  for (let pass = 0; pass < 2; pass++) {
    const next = new Float64Array(len);
    for (let j = 0; j < len; j++) {
      const q = cur[j]! * ring(j);
      let sent = 0;
      for (let b = j - k; b <= j + k; b++) {
        const c = at(b);
        if (c >= len || c === j) continue;
        const f = ring(c) / Math.max(W[j]!, W[c]!);
        next[c]! += q * f;
        sent += f;
      }
      next[j]! += q * (1 - sent);
    }
    cur = next.map((v, b) => (b < BINS ? v / ring(b) : 1));
  }
  e = cur.slice(0, BINS);
  return { e, extentMm };
}

function dominant(lights: readonly ResolvedLight[], liftMm: number): ResolvedLight | null {
  let best: ResolvedLight | null = null;
  let bestE = 0;
  for (const l of lights) {
    const e = lightIrradiance(l, liftMm);
    if (e > bestE) {
      best = l;
      bestE = e;
    }
  }
  return best;
}

export function createShadow(outer: HTMLElement): ShadowLayer {
  const inner = outer.ownerDocument.createElement('div');
  Object.assign(inner.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    willChange: 'transform',
  } satisfies Partial<CSSStyleDeclaration>);
  outer.append(inner);

  let light: ResolvedLight | null = null;
  let liftPx = 0; // height of the lens's optical centre above the page, CSS px
  let last = { x: 0, y: 0 };

  const offset = (x: number, y: number): [number, number] => {
    if (!light) return [0, 0];
    if (light.type === 'directional') {
      const run = liftPx / Math.tan(Math.max(5, light.elevationDeg) * DEG);
      // Azimuth 0° = light from the top of the viewport, clockwise; the shadow falls the other way.
      return [-Math.sin(light.azimuthDeg * DEG) * run, Math.cos(light.azimuthDeg * DEG) * run];
    }
    const win = outer.ownerDocument.defaultView;
    const lx = light.relativeX ? light.x * (win?.innerWidth ?? 0) : light.x;
    const ly = light.relativeY ? light.y * (win?.innerHeight ?? 0) : light.y;
    const lh = Math.max(mmToPx(light.heightMm), liftPx + 1);
    const k = liftPx / (lh - liftPx); // similar triangles: the shadow moves away from the light
    return [(x - lx) * k, (y - ly) * k];
  };
  const applyOffset = () => {
    const [dx, dy] = offset(last.x, last.y);
    inner.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
  };

  return {
    update(params, optics, lut) {
      const env = params.environment;
      const liftMm = params.placement.heightMm + optics.centerThicknessMm / 2;
      liftPx = mmToPx(liftMm);
      light = dominant(env.lights, liftMm);
      if (!lut || !light) {
        inner.style.backgroundImage = 'none';
        return;
      }
      const all = env.lights.reduce((a, l) => a + lightIrradiance(l, liftMm), 0) + roomIrradiance(env.room);
      // The share of the page's light that comes from the dominant light; everything else fills the shadow in.
      const strength = lightIrradiance(light, liftMm) / all;
      const halfAngle =
        light.type === 'directional'
          ? (Math.min(light.sizeDeg, 120) / 2) * DEG
          : Math.atan(light.sizeMm / 2 / Math.max(light.heightMm - liftMm, 1));
      const { e, extentMm } = causticProfile(lut, params.placement.heightMm, liftMm * Math.tan(halfAngle));

      // Caustic tint: the glass's centre transmission, normalised.
      const t = [lut.transmission[0][0]!, lut.transmission[1][0]!, lut.transmission[2][0]!];
      const tint = t.map((c) => Math.round(255 * Math.min(1, c / Math.max(...t, 1e-6)))).join(',');
      const dark: string[] = [];
      const glow: string[] = [];
      e.forEach((v, b) => {
        const mix = 1 + strength * (v - 1);
        const at = `${((100 * (b + 0.5)) / BINS).toFixed(1)}%`;
        dark.push(`rgba(0,0,0,${(1 - linearToSrgb(Math.min(1, mix))).toFixed(3)}) ${at}`);
        glow.push(
          `rgba(${tint},${(mix > 1 ? Math.min(MAX_GLOW, 0.5 * (1 - 1 / mix)) : 0).toFixed(3)}) ${at}`,
        );
      });
      const size = 2 * mmToPx(extentMm);
      Object.assign(inner.style, {
        width: `${size}px`,
        height: `${size}px`,
        marginLeft: `${-size / 2}px`,
        marginTop: `${-size / 2}px`,
        backgroundImage: `radial-gradient(closest-side,${glow.join(',')},transparent),radial-gradient(closest-side,${dark.join(',')},transparent)`,
      } satisfies Partial<CSSStyleDeclaration>);
      applyOffset();
    },
    place(x, y) {
      last = { x, y };
      if (light?.type === 'positional') applyOffset();
    },
  };
}
