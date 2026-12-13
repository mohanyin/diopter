import type { Light } from '@mohanyin/diopter';
import { describe, expect, it } from 'vitest';
import { FPS_WINDOW_MS, frameStats, quantile, trimWindow } from '../src/lib/fps';
import {
  coordPx,
  directionOf,
  discDirection,
  discPoint,
  MIN_POSITIONAL_HEIGHT_MM,
  withDirection,
  withGroundPoint,
} from '../src/lib/lights';
import { NEW_DIRECTIONAL, NEW_POSITIONAL } from '../src/lib/params';

describe('FPS statistics', () => {
  it('takes nearest-rank quantiles', () => {
    const v = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(quantile(v, 0.5)).toBe(5);
    expect(quantile(v, 0.95)).toBe(10);
    expect(quantile([], 0.5)).toBeNaN();
  });

  it('reports p50, p95 and long frames from rAF timestamps', () => {
    const times = [0];
    for (let i = 0; i < 59; i++) times.push(times[times.length - 1]! + 16.7);
    times.push(times[times.length - 1]! + 80); // one long frame
    const s = frameStats(times);
    expect(s.intervals).toHaveLength(60);
    expect(s.p50).toBeCloseTo(16.7);
    expect(s.p95).toBeCloseTo(16.7);
    expect(s.long).toBe(1);
  });

  it('keeps a sliding window (plus the stamp before it)', () => {
    const times = [0, 500, 1000, 1500, 2000, 2500, 3000];
    trimWindow(times, 3000);
    expect(times).toEqual([1000, 1500, 2000, 2500, 3000]);
    expect(times[times.length - 1]! - times[0]!).toBeLessThanOrEqual(FPS_WINDOW_MS);
  });
});

type Positional = Extract<Light, { type: 'positional' }>;
const POSITIONAL = NEW_POSITIONAL as Positional;

describe('light editor geometry', () => {
  const vp = { width: 1280, height: 800 };

  it('maps directions to the top-view disc and back (0° = top, clockwise)', () => {
    expect(discPoint(0, 0, 100).y).toBeCloseTo(-100);
    expect(discPoint(90, 0, 100).x).toBeCloseTo(100);
    expect(discPoint(45, 90, 100)).toEqual({ x: 0, y: -0 });
    for (const [az, el] of [
      [0, 30],
      [90, 10],
      [200, 60],
      [315, 45],
    ] as const) {
      const p = discPoint(az, el, 84);
      const d = discDirection(p.x, p.y, 84);
      expect(d.azimuthDeg).toBeCloseTo(az);
      expect(d.elevationDeg).toBeCloseTo(el);
    }
    expect(discDirection(500, 0, 84).elevationDeg).toBe(0); // outside the disc = the horizon
  });

  it('moves a directional light to whole degrees', () => {
    const l = withDirection(NEW_DIRECTIONAL, 361.4, 33.6, vp);
    expect(l).toMatchObject({ type: 'directional', azimuthDeg: 1, elevationDeg: 34 });
    expect(withDirection(NEW_DIRECTIONAL, 10, 120, vp)).toMatchObject({ elevationDeg: 90 });
  });

  it("derives a positional light's direction from where it hangs, and back", () => {
    const right: Light = { ...POSITIONAL, x: '75%', y: '50%', height: 300 };
    const d = directionOf(right, vp);
    expect(d.azimuthDeg).toBeCloseTo(90);
    const dxMm = (0.25 * vp.width * 25.4) / 96;
    expect(d.elevationDeg).toBeCloseTo((Math.atan2(300, dxMm) * 180) / Math.PI);
    // Moving it keeps its height and lands it in the requested direction.
    const moved = withDirection(right, 180, 45, vp);
    expect(moved.type === 'positional' && moved.height).toBe(300);
    const back = directionOf(moved, vp);
    expect(back.azimuthDeg).toBeCloseTo(180, 0);
    expect(back.elevationDeg).toBeCloseTo(45, 0);
  });

  it('places a positional light from the side view, never below the minimum height', () => {
    const l = withGroundPoint(POSITIONAL, 0, 0, 2, vp);
    expect(l).toMatchObject({ x: '50.0%', y: '50.0%', height: MIN_POSITIONAL_HEIGHT_MM });
  });

  it('reads coordinates in px or % of the viewport', () => {
    expect(coordPx(120, 1000)).toBe(120);
    expect(coordPx('25%', 1000)).toBe(250);
  });
});
