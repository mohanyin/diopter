import { describe, expect, it } from 'vitest';
import type { Lut } from '../../src/internal';
import { causticProfile } from '../../src/layers/shadow';
import { buildLut } from '../../src/optics/lut';
import { resolveParams } from '../../src/params/resolve';
import { makeParams } from '../optics/params';

const BINS = 48;

/** 63 mm biconvex (R 100 mm), square edge, clear glass: T < 1 from Fresnel losses only. */
const lens = buildLut(makeParams(), 512);
/** The same glass as a flat 2 mm slab: no displacement anywhere. */
const slab = buildLut(makeParams({ front: Infinity, back: Infinity }), 512);
/** The default reading glass: its 3 mm bullnose rim throws light well outside the footprint. */
const reading = buildLut(resolveParams({}).params, 512);
const READING_H = 75;

/** ∫(e − 1)·s·ds over the profile (per 2π), mm². */
function excess(e: Float64Array, extentMm: number): number {
  const ds = extentMm / e.length;
  let sum = 0;
  for (let b = 0; b < e.length; b++) sum += ((e[b]! - 1) * ((b + 1) ** 2 - b ** 2) * ds * ds) / 2;
  return sum;
}

/** What binning guarantees before the blur: the light through the glass, Σ T·r·dr, minus what the disc blocks. */
function expectedExcess(lut: Lut): number {
  const dr = lut.radiusMm / (lut.n - 1);
  let q = 0;
  for (let i = 1; i < lut.n; i++) q += lut.transmission[1][i]! * i * dr * dr;
  return q - lut.radiusMm ** 2 / 2;
}

/** Largest |Δe| between neighbouring bins, per mm. */
function maxGradient(e: Float64Array, extentMm: number): number {
  const ds = extentMm / e.length;
  let g = 0;
  for (let b = 1; b < e.length; b++) g = Math.max(g, Math.abs(e[b]! - e[b - 1]!) / ds);
  return g;
}

describe('causticProfile', () => {
  it('returns BINS finite, non-negative values over the footprint plus twice the blur', () => {
    for (const [lut, h] of [
      [lens, 30],
      [slab, 30],
      [reading, READING_H],
    ] as const) {
      for (const blur of [0, 0.5, 3, 20]) {
        const { e, extentMm } = causticProfile(lut, h, blur);
        expect(e.length).toBe(BINS);
        expect(extentMm).toBeGreaterThanOrEqual(lut.radiusMm + 2 * blur);
        for (const v of e) {
          expect(Number.isFinite(v)).toBe(true);
          expect(v).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  it('a flat slab shades its footprint by T and leaves the page outside alone', () => {
    const T = slab.transmission[1][0]!;
    expect(T).toBeGreaterThan(0.9);
    expect(T).toBeLessThan(0.93);
    const blur = 1;
    const { e, extentMm } = causticProfile(slab, 30, blur);
    const ds = extentMm / BINS;
    for (let b = 0; b < BINS; b++) {
      // Bins clear of the rim's penumbra (the box passes reach about 2·blur).
      if ((b + 1) * ds < slab.radiusMm - 2 * blur - ds) expect(Math.abs(e[b]! - T)).toBeLessThan(0.02);
    }
    expect(e[BINS - 1]).toBeCloseTo(1, 1);
  });

  it('a converging lens focuses light into a bright core and leaves a dark ring inside the rim', () => {
    const { e, extentMm } = causticProfile(lens, 30, 1);
    const ds = extentMm / BINS;
    const peak = e.indexOf(Math.max(...e));
    const dark = e.indexOf(Math.min(...e));
    expect(e[peak]).toBeGreaterThan(2);
    expect(e[0]).toBeGreaterThan(1.5);
    expect(e[dark]).toBeLessThan(0.05);
    expect(dark).toBeGreaterThan(peak);
    expect((dark + 0.5) * ds).toBeLessThan(lens.radiusMm);
  });

  it('focuses harder as the lens rises towards its focal length', () => {
    const peaks = [10, 30, 60].map((h) => Math.max(...causticProfile(lens, h, 0.5).e));
    expect(peaks[0]).toBeLessThan(peaks[1]!);
    expect(peaks[1]).toBeLessThan(peaks[2]!);
  });

  it('returns to 1 beyond the footprint and the penumbra (a rim that throws light outwards)', () => {
    for (const blur of [0, 0.5, 2, 5]) {
      const { e } = causticProfile(reading, READING_H, blur);
      expect(Math.abs(e[BINS - 1]! - 1)).toBeLessThan(0.01);
    }
  });

  it('conserves light up to what the glass absorbs or reflects, when the penumbra is narrow', () => {
    // Before the blur the bins hold exactly Σ T·r·dr plus the unblocked page; the box passes keep that to well
    // under 1% here. Clear glass still loses ~8% at its two faces.
    for (const [lut, h, blur] of [
      [lens, 10, 0.5],
      [lens, 30, 0.5],
      [lens, 30, 1],
      [slab, 30, 1],
    ] as const) {
      const disc = lut.radiusMm ** 2 / 2;
      const want = expectedExcess(lut);
      expect(want / disc).toBeGreaterThan(-0.1);
      expect(want / disc).toBeLessThan(-0.07);
      const { e, extentMm } = causticProfile(lut, h, blur);
      expect(Math.abs(excess(e, extentMm) - want) / disc).toBeLessThan(0.005);
    }
  });

  it('conserves light when the penumbra is wide compared with the caustic', () => {
    // The penumbra blurs e·r (area-weighted), so spreading the bright core outwards doesn't create light. Before
    // that fix the reading glass under a 25 mm penumbra gained +759 mm² where −59 mm² is right.
    for (const [lut, h, blur] of [
      [reading, READING_H, 25],
      [lens, 30, 10],
    ] as const) {
      const disc = lut.radiusMm ** 2 / 2;
      const { e, extentMm } = causticProfile(lut, h, blur);
      // Within 5% of the disc: the rest is rim light thrown past the 3R cap, which the profile drops.
      expect(Math.abs(excess(e, extentMm) - expectedExcess(lut)) / disc).toBeLessThan(0.05);
    }
  });

  it('a wider penumbra gives a lower, smoother peak', () => {
    let prev = { peak: Infinity, gradient: Infinity };
    for (const blur of [1, 2, 5, 10]) {
      const { e, extentMm } = causticProfile(lens, 30, blur);
      const next = { peak: Math.max(...e), gradient: maxGradient(e, extentMm) };
      expect(next.peak).toBeLessThanOrEqual(prev.peak);
      expect(next.gradient).toBeLessThan(prev.gradient);
      prev = next;
    }
    // A core wider than the penumbra mostly keeps its peak (the reading glass's focused disc is ~10 mm across).
    const a = Math.max(...causticProfile(reading, READING_H, 0.5).e);
    const b = Math.max(...causticProfile(reading, READING_H, 5).e);
    expect(b).toBeLessThanOrEqual(a);
    expect(b / a).toBeGreaterThan(0.85);
  });
});
