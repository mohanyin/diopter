/**
 * A tiny CSS colour parser, enough for absorption and light colours:
 * `#rgb`, `#rrggbb`, `rgb(r g b)` and `rgb(r, g, b)`, with channels as 0–255 numbers or percentages.
 */
import type { Rgb } from '../internal';

const CHANNEL_RE = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(%?)$/i;

/** Parses a colour to sRGB channels in 0…1 (not linearized). Returns null if the string isn't supported. */
export function parseColor(input: string): Rgb | null {
  if (typeof input !== 'string') return null;
  const text = input.trim();

  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text)?.[1];
  if (hex) {
    const n = Number.parseInt(hex.length === 3 ? hex.replace(/./g, '$&$&') : hex, 16);
    return [n >> 16, (n >> 8) & 255, n & 255].map((c) => c / 255) as Rgb;
  }

  // Channels are separated by commas or by spaces, not a mix. Out-of-range channels clamp to 0…1.
  const body = /^rgb\(\s*([^()]*?)\s*\)$/i.exec(text)?.[1];
  const parts = body?.split(body.includes(',') ? /\s*,\s*/ : /\s+/);
  if (parts?.length !== 3) return null;
  const rgb = parts.map((part) => {
    const m = CHANNEL_RE.exec(part);
    return m ? Math.min(1, Math.max(0, Number(m[1]) / (m[2] ? 100 : 255))) : Number.NaN;
  });
  return rgb.some(Number.isNaN) ? null : (rgb as Rgb);
}

/** The sRGB transfer function: linear light 0…1 → encoded 0…1. */
export function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
}

/** The sRGB transfer function, inverted: encoded 0…1 → linear light 0…1. */
export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
