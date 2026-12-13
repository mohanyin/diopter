/**
 * Pure helpers for the live preset gallery on /docs/presets (PresetGallery.tsx): descriptions, optics read-outs
 * and the maths that keeps a controlled lens anchored to its card while the page scrolls.
 * No React, no DOM: unit-tested in test/docs.test.ts.
 */
import { computeOptics, type Point, type PresetName, presets } from '@mohanyin/diopter';
import { toMm } from '../lib/params';
import { num } from './paramDocs';

/** One line per preset. A `Record` so a new preset in core fails the typecheck until it has one. */
export const PRESET_DESCRIPTIONS: Record<PresetName, string> = {
  'reading-glass': 'A 63 mm biconvex BK7 glass with a rounded rim, held at a comfortable reading height.',
  'jewelers-loupe':
    'A small plano-convex achromat: strong, upright magnification with almost no colour fringing.',
  'plastic-magnifier':
    'Moulded polycarbonate (Abbe number 30): strong edge distortion and wide colour fringes.',
  'fresnel-sheet': 'A 1.5 mm acrylic page magnifier: 80 concentric rings do the work of a thick lens.',
  'water-droplet': 'A 10 mm drop of water resting on the page: gentle magnification and a bright rim.',
  'glass-marble': 'A 25 mm glass sphere held above its focal point, so the image is flipped.',
  'liquid-glass':
    'A flat slab with a curved bezel, the "liquid glass" UI look: the centre stays 1×, the rim bends.',
};

/** Lenses at least this wide (mm) get a card that spans the gallery's two columns. */
export const WIDE_FROM_MM = 60;

export const diameterMm = (name: PresetName): number => toMm(presets[name].geometry.diameter);
export const heightMm = (name: PresetName): number => toMm(presets[name].placement.height);
export const isWide = (name: PresetName): boolean => diameterMm(name) >= WIDE_FROM_MM;

/** Rounds to 3 significant figures, at most 1 decimal: 128, 42.3, 5.8. */
function short(v: number): string {
  const d = Math.abs(v) >= 100 ? 0 : 1;
  return num(Number(v.toFixed(d)));
}

export interface OpticsFacts {
  focalLength: string;
  /** Optical power, or "no power" for a flat slab. */
  power: string;
  magnification: string;
  /** The height the magnification is for. */
  at: string;
  flipHeight: string;
  inverted: boolean;
}

/** The read-outs under a preset card, from core's paraxial optics at the preset's own height. */
export function opticsFacts(name: PresetName): OpticsFacts {
  const o = computeOptics({ preset: name });
  const flat = !Number.isFinite(o.focalLengthMm);
  return {
    focalLength: flat ? '∞' : `${short(o.focalLengthMm)} mm`,
    power: flat ? 'no power' : `${num(Number(o.diopters.toFixed(1)))} D`,
    magnification: `${o.magnification.toFixed(2).replace('-', '\u2212')}×`,
    at: `at ${num(heightMm(name))} mm`,
    flipHeight: Number.isFinite(o.flipHeightMm) ? `${short(o.flipHeightMm)} mm` : 'never',
    inverted: o.inverted,
  };
}

// ── Anchoring ────────────────────────────────────────────────────────────────

/** A box in viewport CSS px (a DOMRect's shape). */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where the lens sits in its card, as fractions of the card's size (0.5, 0.5 = centred). */
export interface Anchor {
  fx: number;
  fy: number;
}

export const CENTRE: Anchor = { fx: 0.5, fy: 0.5 };

/** The lens centre in viewport px for an anchor in `box`, rounded to whole px. */
export function anchorToViewport(box: Box, a: Anchor): Point {
  return { x: Math.round(box.left + a.fx * box.width), y: Math.round(box.top + a.fy * box.height) };
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5);

/** The anchor for a viewport point, clamped so the lens centre stays inside the box. */
export function viewportToAnchor(box: Box, p: Point): Anchor {
  return {
    fx: box.width > 0 ? clamp01((p.x - box.left) / box.width) : 0.5,
    fy: box.height > 0 ? clamp01((p.y - box.top) / box.height) : 0.5,
  };
}
