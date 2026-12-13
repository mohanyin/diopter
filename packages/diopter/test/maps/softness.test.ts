// The defocus (S) map: softnessProfile on the real optics LUT, rasterizeSoftness on top of it.
import { describe, expect, it } from 'vitest';
import { rasterizeSoftness, softnessProfile, transmissionSize } from '../../src/maps/rasterize';
import { buildLut } from '../../src/optics/lut';
import { presets } from '../../src/params/presets';
import { resolveParams } from '../../src/params/resolve';
import type { PresetName } from '../../src/types';
import { makeParams } from '../optics/params';
import { PX_PER_MM } from './helpers';

const { params } = resolveParams({}); // the default reading glass, 75 mm up
const H = params.placement.heightMm;
const lut = buildLut(params, 512);
const profile = softnessProfile(lut, H, PX_PER_MM);

describe('softnessProfile', () => {
  it('is one weight in [0, 1] per LUT sample, for every preset', () => {
    for (const name of Object.keys(presets) as PresetName[]) {
      const p = resolveParams({ preset: name }).params;
      const l = buildLut(p, 256);
      const s = softnessProfile(l, p.placement.heightMm, PX_PER_MM);
      expect(s.length).toBe(l.n);
      for (const v of s) {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
      // The viewer focuses on the centre's image, so the centre is sharp.
      expect(s[0]).toBeLessThan(0.01);
    }
  });

  it('reading glass: sharp in the middle, softening towards the rim, fully soft on the bullnose', () => {
    const at = (f: number) => profile[Math.round(f * (lut.n - 1))]!;
    expect(at(0.2)).toBeLessThan(0.02);
    expect(at(0.6)).toBeLessThan(0.1);
    expect(at(0.85)).toBeGreaterThan(0.2);
    // Non-decreasing out to 0.9 R; past the TIR edge the held LUT values read as m = 1 and it drops again.
    for (let i = 1; i <= 0.9 * (lut.n - 1); i++)
      expect(profile[i]).toBeGreaterThanOrEqual(profile[i - 1]! - 1e-6);
    expect(Math.max(...profile.subarray(Math.round(0.9 * lut.n)))).toBeGreaterThan(0.9);
  });

  it('a lower lens (less aberration) is never softer', () => {
    let prev = softnessProfile(lut, 0, PX_PER_MM);
    for (const h of [20, 40, 60, H]) {
      const next = softnessProfile(lut, h, PX_PER_MM);
      for (let i = 0; i < lut.n; i++) expect(prev[i]).toBeLessThanOrEqual(next[i]! + 1e-6);
      prev = next;
    }
  });

  it('a flat slab (m = 1 everywhere) is sharp everywhere', () => {
    const slab = buildLut(makeParams({ front: Infinity, back: Infinity, heightMm: 30 }), 256);
    for (const v of softnessProfile(slab, 30, PX_PER_MM)) expect(v).toBeLessThan(1e-6);
  });
});

describe('rasterizeSoftness', () => {
  const DPR = 1;
  const N = transmissionSize(lut.radiusMm, PX_PER_MM, DPR);
  const RADIUS_PX = lut.radiusMm * PX_PER_MM * DPR;
  const radiusOf = (i: number, j: number) => Math.hypot(i + 0.5 - N / 2, j + 0.5 - N / 2);
  const s = rasterizeSoftness(lut, profile, { dpr: DPR, pxPerMm: PX_PER_MM });
  // A ramp profile makes the expected byte easy to state: 255·min(r, R)/R.
  const ramp = Float32Array.from({ length: lut.n }, (_, i) => i / (lut.n - 1));
  const r = rasterizeSoftness(lut, ramp, { dpr: DPR, pxPerMm: PX_PER_MM });

  it('is a single alpha plane the size of the T map', () => {
    expect(N).toBe(242); // ⌈238.1⌉ + 2, even
    expect([s.width, s.height, s.data.length]).toEqual([N, N, N * N]);
    const two = rasterizeSoftness(lut, profile, { dpr: 2, pxPerMm: PX_PER_MM });
    expect(two.width).toBe(transmissionSize(lut.radiusMm, PX_PER_MM, 2));
  });

  it('is 0 at the centre and outside the disc; the rim pixels keep the rim value', () => {
    expect(s.data[(N / 2) * N + N / 2]).toBe(0);
    let ring = 0;
    const bad: [number, number, number][] = [];
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const rad = radiusOf(i, j);
        const v = r.data[j * N + i]!;
        let ok: boolean;
        if (rad >= RADIUS_PX + 0.5) ok = v === 0;
        else if (rad >= RADIUS_PX) {
          ring++;
          ok = v === 255;
        } else ok = Math.abs(v - (255 * rad) / RADIUS_PX) <= 0.5 + 1e-6;
        if (!ok) bad.push([i, j, v]);
      }
    }
    expect(bad).toEqual([]);
    expect(ring).toBeGreaterThan(0);
  });

  it('samples the profile at each pixel’s radius', () => {
    const mid = N / 2;
    for (let i = mid; i < N; i += 9) {
      const rad = radiusOf(i, mid);
      if (rad >= RADIUS_PX) break;
      const t = (rad / RADIUS_PX) * (lut.n - 1);
      const k = Math.floor(t);
      const want = profile[k]! + (profile[k + 1]! - profile[k]!) * (t - k);
      // Half a level from rounding, plus the disc table's sub-pixel interpolation.
      expect(Math.abs(s.data[mid * N + i]! - 255 * want)).toBeLessThanOrEqual(1);
    }
  });

  it('is mirror-symmetric in both axes', () => {
    for (let j = 0; j < N; j += 3) {
      for (let i = 0; i < N; i += 2) {
        const v = s.data[j * N + i];
        expect(s.data[j * N + (N - 1 - i)]).toBe(v);
        expect(s.data[(N - 1 - j) * N + i]).toBe(v);
      }
    }
  });
});
