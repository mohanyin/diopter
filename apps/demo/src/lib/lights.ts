/**
 * Geometry for the light editor (DEMO-S3). Every light gets a direction seen from the middle of the viewport:
 * azimuth (0° = the top of the viewport, clockwise) and elevation above the page. Directional lights store it;
 * positional lights derive it from where they hang (x/y over the viewport, height above the page), so both kinds
 * share one top view. Pure: the viewport size is passed in.
 */
import type { Light } from '@mohanyin/diopter';
import { toMm } from './params';

/** CSS px per mm (96 / 25.4). */
const PX_PER_MM = 96 / 25.4;
/** Lowest elevation a positional light can be dragged to (lower puts it absurdly far away). */
export const MIN_POSITIONAL_ELEVATION = 3;
export const MIN_POSITIONAL_HEIGHT_MM = 10;

export interface Viewport {
  /** CSS px. */
  width: number;
  height: number;
}

export interface Direction {
  azimuthDeg: number;
  elevationDeg: number;
  /** Angular size of the light as seen from the viewport centre. */
  sizeDeg: number;
}

const deg = (rad: number) => (rad * 180) / Math.PI;
const rad = (d: number) => (d * Math.PI) / 180;
const wrap360 = (d: number) => ((d % 360) + 360) % 360;
const round = (v: number, step: number) => Math.round(v / step) * step;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** A positional coordinate (px or `N%` of the viewport) in px. */
export function coordPx(v: number | string, size: number): number {
  if (typeof v === 'number') return v;
  const n = Number.parseFloat(v);
  if (!Number.isFinite(n)) return size / 2;
  return v.endsWith('%') ? (n / 100) * size : n;
}

/** Where a positional light hangs, relative to the viewport centre, mm (x right, y down) and its height. */
export function positionalPlace(
  light: Extract<Light, { type: 'positional' }>,
  vp: Viewport,
): { dx: number; dy: number; heightMm: number; sizeMm: number } {
  return {
    dx: (coordPx(light.x, vp.width) - vp.width / 2) / PX_PER_MM,
    dy: (coordPx(light.y, vp.height) - vp.height / 2) / PX_PER_MM,
    heightMm: Math.max(0, toMm(light.height) || 0),
    sizeMm: Math.max(0, toMm(light.size) || 0),
  };
}

/** The light's direction seen from the middle of the viewport. */
export function directionOf(light: Light, vp: Viewport): Direction {
  if (light.type === 'directional') {
    return {
      azimuthDeg: wrap360(light.azimuthDeg),
      elevationDeg: light.elevationDeg,
      sizeDeg: light.sizeDeg,
    };
  }
  const { dx, dy, heightMm, sizeMm } = positionalPlace(light, vp);
  const d = Math.hypot(dx, dy);
  return {
    azimuthDeg: d < 1e-6 ? 0 : wrap360(deg(Math.atan2(dx, -dy))),
    elevationDeg: deg(Math.atan2(heightMm, d)),
    sizeDeg: 2 * deg(Math.atan2(sizeMm / 2, Math.hypot(d, heightMm) || 1)),
  };
}

/** A percentage string for a positional coordinate, to 0.1%. */
const percent = (px: number, size: number): `${number}%` =>
  `${round((px / size) * 100, 0.1).toFixed(1)}%` as `${number}%`;

/**
 * Moves a light to a new direction. Directional: sets azimuth and elevation (whole degrees). Positional: keeps its
 * height and moves it over the viewport so it's seen in that direction from the centre.
 */
export function withDirection(light: Light, azimuthDeg: number, elevationDeg: number, vp: Viewport): Light {
  if (light.type === 'directional') {
    return {
      ...light,
      azimuthDeg: round(wrap360(azimuthDeg), 1) % 360,
      elevationDeg: clamp(round(elevationDeg, 1), 0, 90),
    };
  }
  const { heightMm } = positionalPlace(light, vp);
  const el = clamp(elevationDeg, MIN_POSITIONAL_ELEVATION, 90);
  const d = el >= 90 ? 0 : heightMm / Math.tan(rad(el));
  return withGroundPoint(light, d, azimuthDeg, heightMm, vp);
}

/** A positional light at distance `dMm` from the viewport centre towards `azimuthDeg`, `heightMm` above the page. */
export function withGroundPoint(
  light: Extract<Light, { type: 'positional' }>,
  dMm: number,
  azimuthDeg: number,
  heightMm: number,
  vp: Viewport,
): Light {
  const a = rad(azimuthDeg);
  const xPx = vp.width / 2 + Math.max(0, dMm) * Math.sin(a) * PX_PER_MM;
  const yPx = vp.height / 2 - Math.max(0, dMm) * Math.cos(a) * PX_PER_MM;
  return {
    ...light,
    x: percent(xPx, vp.width),
    y: percent(yPx, vp.height),
    height: Math.max(MIN_POSITIONAL_HEIGHT_MM, round(heightMm, 1)),
  };
}

/** Top view: a direction as a point on a disc of radius `r` (radius = 90° − elevation), y down. */
export function discPoint(azimuthDeg: number, elevationDeg: number, r: number): { x: number; y: number } {
  const k = (r * (90 - clamp(elevationDeg, 0, 90))) / 90;
  const a = rad(azimuthDeg);
  return { x: k * Math.sin(a), y: -k * Math.cos(a) };
}

/** Top view: the direction at a point of the disc (outside the disc = the horizon). */
export function discDirection(x: number, y: number, r: number): { azimuthDeg: number; elevationDeg: number } {
  const k = Math.min(1, Math.hypot(x, y) / r);
  return { azimuthDeg: k === 0 ? 0 : wrap360(deg(Math.atan2(x, -y))), elevationDeg: 90 - 90 * k };
}
