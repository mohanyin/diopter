/**
 * Lengths (DEC-G). mm is the canonical unit; CSS absolute lengths are accepted anywhere a `Length` is.
 * The engine works in CSS px at the reference density of 96 px per inch.
 */
import type { Length } from '../types';

export const MM_PER_IN: number = 25.4;
export const PX_PER_IN: number = 96;
/** One CSS px in mm (25.4 / 96 ≈ 0.2646). */
export const MM_PER_PX: number = MM_PER_IN / PX_PER_IN;

/** `<number><unit>`: no space between the two (as in CSS), units ASCII case-insensitive (as in CSS). */
const LENGTH_RE = /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(mm|cm|q|in|px|pt|pc)\s*$/i;
/** mm per unit as [multiply, divide]: multiplying first keeps round inputs round (96px → exactly 25.4). */
const UNITS: Record<string, [number, number]> = {
  mm: [1, 1],
  cm: [10, 1],
  q: [1, 4],
  in: [25.4, 1],
  px: [25.4, 96],
  pt: [25.4, 72],
  pc: [25.4, 6],
};

/**
 * Converts a `Length` to mm. Numbers are already mm and pass through unchanged.
 * Returns NaN for anything that isn't a number or `<number><px|mm|cm|in|pt|pc|Q>`; `resolveParams` reports those.
 */
export function toMm(length: Length): number {
  const value: unknown = length;
  if (typeof value === 'number') return value;
  const match = typeof value === 'string' ? LENGTH_RE.exec(value) : null;
  const [mul, div] = UNITS[match?.[2]?.toLowerCase() ?? ''] ?? [Number.NaN, 1];
  return (Number(match?.[1]) * mul) / div;
}

export function mmToPx(mm: number): number {
  return (mm * PX_PER_IN) / MM_PER_IN;
}

export function pxToMm(px: number): number {
  return (px * MM_PER_IN) / PX_PER_IN;
}
