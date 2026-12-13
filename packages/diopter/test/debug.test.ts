import { describe, expect, it } from 'vitest';
import { type DebugImage, debugMaps } from '../src/debug';
import { buildLut } from '../src/optics/lut';
import { centerThicknessMm, resolveParams } from '../src/params/resolve';
import { mmToPx } from '../src/params/units';
import type { ParamsInput } from '../src/types';

// Odd, so the centre pixel sits on the axis.
const SIZE = 33;
const MID = 16;
const maps = debugMaps({}, { size: SIZE });
const IMAGES = ['displacement', 'thickness', 'normals', 'transmission'] as const;

const px = (img: DebugImage, i: number, j: number) => [
  ...img.data.subarray((j * img.width + i) * 4, (j * img.width + i) * 4 + 4),
];
const inDisc = (i: number, j: number, size = SIZE) =>
  Math.hypot(i + 0.5 - size / 2, j + 0.5 - size / 2) <= size / 2;

describe('debugMaps', () => {
  it('returns RGBA images of size × size, opaque on the glass and transparent outside it', () => {
    for (const k of IMAGES) {
      const img = maps[k];
      expect([img.width, img.height, img.data.length]).toEqual([SIZE, SIZE, SIZE * SIZE * 4]);
      expect(img.data).toBeInstanceOf(Uint8ClampedArray);
      for (let j = 0; j < SIZE; j++) {
        for (let i = 0; i < SIZE; i++) {
          const a = img.data[(j * SIZE + i) * 4 + 3];
          if (inDisc(i, j)) expect(a).toBe(255);
          else expect(px(img, i, j)).toEqual([0, 0, 0, 0]);
        }
      }
    }
  });

  it('clamps and rounds the size; defaults to 256', () => {
    expect(debugMaps({}, { size: 0 }).normals.width).toBe(2);
    expect(debugMaps({}, { size: -5 }).normals.width).toBe(2);
    expect(debugMaps({}, { size: 10.4 }).normals.width).toBe(10);
    expect(debugMaps().normals.width).toBe(256);
  });

  it('treats a non-finite size as the default', () => {
    for (const size of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const m = debugMaps({}, { size });
      expect([m.displacement.width, m.displacement.height, m.displacement.data.length]).toEqual([
        256,
        256,
        256 * 256 * 4,
      ]);
    }
  });

  it('scales displacement like the maps: lit samples only, capped at 2R, so the interior uses the range', () => {
    const r = resolveParams({}).params.geometry.diameterMm / 2;
    expect(maps.maxDisplacementPx).toBeLessThanOrEqual(mmToPx(2 * r) + 1e-9);
    // Halfway out, the reading glass's offset is a sizeable share of full scale (it was ~±11 of ±127 levels).
    const [red] = px(maps.displacement, Math.round(MID * 1.5), MID);
    expect(Math.abs(red! - 128)).toBeGreaterThan(15);
  });

  it('displacement: neutral on the axis, pointing at the axis elsewhere (a magnifier)', () => {
    expect(px(maps.displacement, MID, MID)).toEqual([128, 128, 128, 255]);
    expect(maps.maxDisplacementPx).toBeGreaterThan(0);
    const [rx, gx] = px(maps.displacement, MID + 8, MID); // right of the axis: looks left
    expect(rx).toBeLessThan(128);
    expect(gx).toBe(128);
    expect(px(maps.displacement, MID - 8, MID)[0]).toBeGreaterThan(128);
    expect(px(maps.displacement, MID, MID - 8)[1]).toBeGreaterThan(128); // above the axis: looks down
    expect(px(maps.displacement, MID, MID + 8)[1]).toBeLessThan(128);
    // No TIR in the interior.
    expect(px(maps.displacement, MID + 8, MID)[2]).toBe(128);
  });

  it('displacement: a flat, square-edged slab displaces nothing', () => {
    const slab = debugMaps(
      { geometry: { front: { radius: 'flat' }, back: { radius: 'flat' }, edge: { type: 'square' } } },
      { size: 9 },
    );
    expect(slab.maxDisplacementPx).toBe(0);
    for (let j = 0; j < 9; j++) {
      for (let i = 0; i < 9; i++) {
        if (inDisc(i, j, 9)) expect(px(slab.displacement, i, j)).toEqual([128, 128, 128, 255]);
      }
    }
  });

  it('thickness: white at the centre of a convex lens, thinning towards the rim', () => {
    const { params } = resolveParams({});
    expect(maps.maxThicknessMm).toBeCloseTo(centerThicknessMm(params.geometry), 3);
    expect(px(maps.thickness, MID, MID)).toEqual([255, 255, 255, 255]);
    let prev = 255;
    for (let i = MID; i < SIZE; i++) {
      const [t, g, b] = px(maps.thickness, i, MID);
      expect(g).toBe(t);
      expect(b).toBe(t);
      expect(t).toBeLessThanOrEqual(prev);
      prev = t!;
    }
    expect(prev).toBeLessThan(160);
  });

  it('normals: straight up on the axis, tilting outwards on a convex front', () => {
    expect(px(maps.normals, MID, MID)).toEqual([128, 128, 255, 255]);
    expect(px(maps.normals, MID + 8, MID)[0]).toBeGreaterThan(128);
    expect(px(maps.normals, MID - 8, MID)[0]).toBeLessThan(128);
    expect(px(maps.normals, MID, MID - 8)[1]).toBeGreaterThan(128); // y up
    expect(px(maps.normals, MID + 8, MID)[2]).toBeLessThan(255);
  });

  it('transmission: per-channel T from the LUT, below 1 for real glass', () => {
    const lut = buildLut(resolveParams({}).params);
    const centre = px(maps.transmission, MID, MID);
    for (let c = 0; c < 3; c++) {
      const T = lut.transmission[c as 0 | 1 | 2][0]!;
      expect(T).toBeLessThan(1);
      expect(Math.abs(centre[c]! - 255 * T)).toBeLessThanOrEqual(0.5);
    }
    // BK7 transmits green best.
    expect(centre[1]).toBeGreaterThan(centre[0]!);
    expect(centre[1]).toBeGreaterThan(centre[2]!);
  });

  it('never throws on invalid input: issues are dropped and the values fall back', () => {
    const bad = (input: unknown) => debugMaps(input as ParamsInput, { size: 8 });
    const fallback = debugMaps({}, { size: 8 });
    const unknown = bad({ preset: 'magic-lens', material: 'unobtainium' });
    for (const k of IMAGES) expect(unknown[k].data).toEqual(fallback[k].data);
    expect(() => bad({ geometry: { diameter: -5 }, placement: { height: 'tall' } })).not.toThrow();
    expect(() => bad(null)).not.toThrow();
  });

  it('is pure: the same input gives identical bytes, in fresh arrays, and the input is left alone', () => {
    const input: ParamsInput = { preset: 'plastic-magnifier', placement: { height: 40 } };
    const before = JSON.stringify(input);
    const a = debugMaps(input, { size: 17 });
    const b = debugMaps(input, { size: 17 });
    expect(JSON.stringify(input)).toBe(before);
    expect([a.maxDisplacementPx, a.maxThicknessMm]).toEqual([b.maxDisplacementPx, b.maxThicknessMm]);
    for (const k of IMAGES) {
      expect(a[k].data).toEqual(b[k].data);
      expect(a[k].data.buffer).not.toBe(b[k].data.buffer);
    }
  });
});
