import { describe, expect, it } from 'vitest';
import type { ResolvedEnvironment, ResolvedLight } from '../../src/internal';
import {
  canvasSize,
  dustBrightness,
  fillGaps,
  LIGHT_DISTANCE_MM,
  LIGHT_STRIDE,
  LUT_ROWS,
  lightIrradiance,
  MAX_LIGHTS,
  NO_RING_MM,
  packLights,
  packLut,
  packRoom,
  ringDistance,
  roomIrradiance,
  VEIL,
  type Vec3,
} from '../../src/layers/overlay-pack';
import { FS, VS } from '../../src/layers/shaders';
import { buildLut } from '../../src/optics/lut';
import { environments } from '../../src/params/presets';
import { resolveParams } from '../../src/params/resolve';
import { MM_PER_PX } from '../../src/params/units';
import type { EnvironmentName } from '../../src/types';
import { makeParams } from '../optics/params';

const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const len = (a: ArrayLike<number>) => Math.sqrt(dot(a, a));

function light(over: Partial<ResolvedLight>): ResolvedLight {
  return {
    type: 'directional',
    shape: 'softbox',
    radiance: [10, 10, 10],
    azimuthDeg: 0,
    elevationDeg: 90,
    sizeDeg: 30,
    x: 0,
    y: 0,
    relativeX: false,
    relativeY: false,
    heightMm: 0,
    sizeMm: 0,
    ...over,
  };
}

describe('canvasSize', () => {
  it('covers the disc with an even number of device px, backing store at min(DPR, 2)', () => {
    for (const dpr of [1, 1.25, 1.5, 2, 2.625, 3]) {
      for (const d of [37.8, 79.37, 238.11, 302.36]) {
        const { css, backing } = canvasSize(d, dpr);
        const dev = css * dpr;
        expect(Math.abs(dev - Math.round(dev))).toBeLessThan(1e-9);
        expect(Math.round(dev) % 2).toBe(0);
        expect(dev).toBeGreaterThanOrEqual(d * dpr - 1e-6);
        expect(dev).toBeLessThan(d * dpr + 2);
        expect(backing % 2).toBe(0);
        if (dpr <= 2) expect(backing).toBe(Math.round(dev));
        else expect(Math.abs(backing - css * 2)).toBeLessThanOrEqual(2);
      }
    }
  });
});

describe('ringDistance', () => {
  it('measures the distance to the nearest flagged sample', () => {
    const d = ringDistance([0, 0, 1, 0, 0, 0, 0, 1, 0], 0.5);
    expect([...d]).toEqual([1, 0.5, 0, 0.5, 1, 1, 0.5, 0, 0.5]);
  });
  it('is NO_RING_MM without rings', () => {
    expect([...ringDistance([0, 0, 0], 0.1)]).toEqual([NO_RING_MM, NO_RING_MM, NO_RING_MM]);
  });
});

describe('fillGaps', () => {
  it('interpolates across interior gaps and holds at the ends', () => {
    const dir = Float32Array.from([0, -0.2, 0, 0, -0.5, 0, 0]);
    const w = Float32Array.from([0, 1, 0, 0, 1, 0, 0]);
    const out = [...fillGaps(dir, w)].map((x) => +x.toFixed(4));
    expect(out).toEqual([-0.2, -0.2, -0.3, -0.4, -0.5, -0.5, -0.5]);
  });
  it('leaves an all-zero weight array alone', () => {
    expect(
      [...fillGaps(Float32Array.from([0.1, 0.2]), new Float32Array(2))].map((x) => +x.toFixed(4)),
    ).toEqual([0.1, 0.2]);
  });
});

describe('packLut', () => {
  const params = makeParams({
    diameterMm: 63,
    front: 100,
    back: 100,
    edgeThicknessMm: 6,
    edge: { type: 'round', radiusMm: 3 },
    absorptionPerMm: [0.0045, 0.0018, 0.0036],
  });
  const lut = buildLut(params, 512);
  const tex = packLut(lut, params.material);
  const row = (r: number, i: number) => tex.subarray((r * lut.n + i) * 4, (r * lut.n + i) * 4 + 4);

  it('is n × LUT_ROWS RGBA, finite and half-float safe', () => {
    expect(tex.length).toBe(lut.n * LUT_ROWS * 4);
    for (const v of tex) {
      expect(Number.isFinite(v)).toBe(true);
      expect(Math.abs(v)).toBeLessThanOrEqual(65504);
    }
  });

  it('row 0: θ = atan(front slope), the TIR flag, ring distance, trapped weight only in the TIR zone', () => {
    for (let i = 0; i < lut.n; i++) {
      const [th, tir, ring, trapped] = row(0, i);
      expect(th).toBeCloseTo(Math.atan(lut.frontSlope[i]!), 5);
      expect(Math.abs(th!)).toBeLessThanOrEqual(Math.PI / 2);
      expect(tir).toBe(lut.tir[i]);
      expect(ring).toBe(NO_RING_MM);
      if (!lut.tir[i]) expect(trapped).toBe(0);
      else expect(trapped).toBeGreaterThan(0);
      expect(trapped).toBeLessThanOrEqual(1);
    }
    // The rounded edge turns vertical at the rim: θ → −90°.
    expect(row(0, lut.n - 1)[0]).toBeLessThan(-1.5);
    expect(lut.tir.some((x) => x === 1)).toBe(true);
  });

  it('row 1: back weights are box-filtered (sum preserved) and tinted by absorption', () => {
    const a = params.material.absorptionPerMm;
    let packed = 0;
    let raw = 0;
    for (let i = 1; i < lut.n - 1; i++) {
      packed += row(1, i)[2]!;
      raw += lut.backWeight[i]! * Math.exp(-a[1] * lut.backPathMm[i]!);
    }
    expect(packed).toBeCloseTo(raw, 2);
    const [dirR, wr, wg, wb] = row(1, 100);
    expect(dirR).toBeCloseTo(lut.backDirR[100]!, 4);
    // Green is absorbed least, red most (the material's tint).
    expect(wg).toBeGreaterThan(wb!);
    expect(wb).toBeGreaterThan(wr!);
    expect(wg).toBeLessThan(lut.backWeight[100]!);
  });

  it('marks Fresnel rings with a distance that reaches 0 at each flagged sample', () => {
    const p = makeParams({
      diameterMm: 80,
      front: 60,
      back: Infinity,
      frontPitchMm: 0.5,
      edgeThicknessMm: 1.5,
    });
    const l = buildLut(p, 1024);
    const t = packLut(l, p.material);
    const step = l.radiusMm / (l.n - 1);
    const first = l.ringFlag.indexOf(1);
    const last = l.ringFlag.lastIndexOf(1);
    expect(first * step).toBeCloseTo(0.5, 1);
    for (let i = 0; i < l.n; i++) {
      const d = t[i * 4 + 2]!;
      if (l.ringFlag[i]) expect(d).toBe(0);
      if (i < first) expect(d).toBeCloseTo((first - i) * step, 4);
      else if (i <= last) expect(d).toBeLessThanOrEqual(0.25 + step);
    }
  });
});

describe('packLights', () => {
  const lens: Vec3 = [100, -80, 60];

  it('directional: azimuth 0° = from the top of the viewport (+Y), clockwise; elevation from the page', () => {
    const out = packLights(
      [light({ azimuthDeg: 0, elevationDeg: 0 }), light({ azimuthDeg: 90, elevationDeg: 30 })],
      lens,
      800,
      600,
    );
    expect(out.length).toBe(MAX_LIGHTS * LIGHT_STRIDE);
    const c0 = out.subarray(0, 3);
    expect(c0[0]).toBeCloseTo(0);
    expect(c0[1]).toBeCloseTo(1);
    expect(c0[2]).toBeCloseTo(0);
    const c1 = out.subarray(LIGHT_STRIDE, LIGHT_STRIDE + 3);
    expect(c1[0]).toBeCloseTo(Math.cos(Math.PI / 6));
    expect(c1[1]).toBeCloseTo(0);
    expect(c1[2]).toBeCloseTo(0.5);
    for (const k of [0, LIGHT_STRIDE]) {
      const c = out.subarray(k, k + 3);
      const u = out.subarray(k + 4, k + 7);
      expect(len(c)).toBeCloseTo(1);
      expect(len(u)).toBeCloseTo(1);
      expect(dot(c, u)).toBeCloseTo(0);
      expect(u[2]).toBe(0);
      expect(out[k + 3]).toBe(1); // softbox
      expect(out[k + 7]).toBe(0); // directional
    }
  });

  it('directional size: sizeDeg is the full angle of the geometric-mean size', () => {
    const out = packLights([light({ sizeDeg: 40, shape: 'window' })], lens, 800, 600);
    const [hw, hh] = [out[16]!, out[17]!];
    expect(Math.sqrt(hw * hh)).toBeCloseTo(LIGHT_DISTANCE_MM * Math.tan((20 * Math.PI) / 180), 3);
    expect(hw / hh).toBeCloseTo(0.82, 5);
    expect(out[3]).toBe(2);
  });

  it('positional: viewport px or fractions → world mm; c points from the lens to the light', () => {
    const out = packLights(
      [
        light({
          type: 'positional',
          x: 0.5,
          y: 0.25,
          relativeX: true,
          relativeY: true,
          heightMm: 300,
          sizeMm: 60,
        }),
        light({ type: 'positional', x: 200, y: 100, heightMm: 300, sizeMm: 60, shape: 'bulb' }),
      ],
      lens,
      800,
      600,
    );
    const pos = out.subarray(8, 11);
    expect(pos[0]).toBeCloseTo(400 * MM_PER_PX);
    expect(pos[1]).toBeCloseTo(-150 * MM_PER_PX);
    expect(pos[2]).toBe(300);
    const toLight = [pos[0]! - lens[0], pos[1]! - lens[1], pos[2]! - lens[2]];
    const c = out.subarray(0, 3);
    expect(dot(c, toLight) / len(toLight)).toBeCloseTo(1);
    expect(out[7]).toBe(1);
    expect(out[16]).toBeCloseTo(30 * Math.sqrt(0.7));
    expect(out[LIGHT_STRIDE + 8]).toBeCloseTo(200 * MM_PER_PX);
    expect(out[LIGHT_STRIDE + 3]).toBe(4);
    expect(out[LIGHT_STRIDE + 16]).toBe(30);
  });

  it('keeps at most four lights and switches off dark ones', () => {
    const lights = Array.from({ length: 6 }, (_, i) => light({ radiance: i === 1 ? [0, 0, 0] : [1, 2, 3] }));
    const out = packLights(lights, lens, 800, 600);
    expect(out.length).toBe(4 * LIGHT_STRIDE);
    expect([0, 1, 2, 3].map((i) => out[i * LIGHT_STRIDE + 3])).toEqual([1, 0, 1, 1]);
    expect([...out.subarray(12, 15)]).toEqual([1, 2, 3]);
  });
});

describe('packRoom', () => {
  it('applies the veil factor to ceiling, walls and floor', () => {
    const out = packRoom({ ceiling: 0.4, walls: 0.1, floor: 0.2, horizonDeg: 0 });
    expect(out.length).toBe(9);
    expect(out[0]).toBeCloseTo(0.4 * VEIL);
    expect(out[3]).toBeCloseTo(0.1 * VEIL);
    expect(out[6]).toBeCloseTo(0.2 * VEIL);
  });
});

describe('lightIrradiance', () => {
  const small = Math.tan((2 * Math.PI) / 180 / 2); // tan of a 2° light's half-angle

  it('small lights: mean radiance × their area on the tangent plane × sin(elevation)', () => {
    const l = light({ radiance: [3, 6, 9], sizeDeg: 2, elevationDeg: 90 });
    const rel = (a: number, b: number) => Math.abs(a / b - 1);
    expect(rel(lightIrradiance(l, 0), 6 * 4 * small ** 2)).toBeLessThan(1e-3);
    expect(rel(lightIrradiance({ ...l, elevationDeg: 30 }, 0), 3 * 4 * small ** 2)).toBeLessThan(1e-3);
    expect(rel(lightIrradiance({ ...l, shape: 'bulb' }, 0), 6 * Math.PI * small ** 2)).toBeLessThan(1e-3);
    // A ring is an annulus from 0.8 of its radius: 36% of the disc.
    expect(rel(lightIrradiance({ ...l, shape: 'ring' }, 0), 0.36 * 6 * Math.PI * small ** 2)).toBeLessThan(
      1e-3,
    );
  });

  it('large lights: the exact projected solid angle, never more than a uniform sky (π × radiance)', () => {
    const bulb = light({ shape: 'bulb', radiance: [1, 1, 1], sizeDeg: 90, elevationDeg: 90 });
    expect(lightIrradiance(bulb, 0)).toBeCloseTo(Math.PI * Math.sin(Math.PI / 4) ** 2, 12);
    for (const shape of ['softbox', 'window', 'ring', 'bulb'] as const) {
      const sizes = [20, 60, 120, 170].map((sizeDeg) => lightIrradiance({ ...bulb, shape, sizeDeg }, 0));
      // A ring's annulus thins towards the horizon as it grows, so only the filled shapes keep gaining.
      if (shape !== 'ring')
        for (let i = 1; i < sizes.length; i++) expect(sizes[i]).toBeGreaterThan(sizes[i - 1]!);
      for (const e of sizes) expect(e).toBeLessThan(Math.PI);
    }
    expect(lightIrradiance({ ...bulb, sizeDeg: 179 }, 0)).toBe(lightIrradiance({ ...bulb, sizeDeg: 170 }, 0));
  });

  it('directional: independent of the lift', () => {
    const l = light({ sizeDeg: 40 });
    expect(lightIrradiance(l, 500)).toBe(lightIrradiance(l, 0));
  });

  it('positional: like a directional light overhead with half-size / (height − lift), the distance floored at 1 mm', () => {
    const l = light({ type: 'positional', shape: 'bulb', radiance: [2, 2, 2], heightMm: 500, sizeMm: 100 });
    const t = 50 / 400;
    expect(lightIrradiance(l, 100)).toBeCloseTo((2 * Math.PI * t * t) / (1 + t * t), 12);
    expect(lightIrradiance(l, 300)).toBeGreaterThan(lightIrradiance(l, 100)); // nearer is brighter
    expect(lightIrradiance(l, 900)).toBe(lightIrradiance(l, 500));
    expect(lightIrradiance(l, 500)).toBeLessThan(2 * Math.PI);
  });

  it('scales with intensity and is 0 for a dark light', () => {
    for (const l of [light({}), light({ type: 'positional', heightMm: 400, sizeMm: 50 })]) {
      const e = lightIrradiance(l, 80);
      expect(e).toBeGreaterThan(0);
      const brighter = { ...l, radiance: l.radiance.map((c) => 2.5 * c) as ResolvedLight['radiance'] };
      expect(lightIrradiance(brighter, 80)).toBeCloseTo(2.5 * e, 9);
      expect(lightIrradiance({ ...l, radiance: [0, 0, 0] }, 80)).toBe(0);
    }
  });
});

describe('roomIrradiance', () => {
  it('π·(0.671·ceiling + 0.329·walls): a uniform room of radiance L gives πL, the floor adds nothing', () => {
    expect(roomIrradiance({ ceiling: 1, walls: 1, floor: 0, horizonDeg: 0 })).toBeCloseTo(Math.PI, 12);
    expect(roomIrradiance({ ceiling: 1, walls: 1, floor: 5, horizonDeg: 30 })).toBeCloseTo(Math.PI, 12);
    expect(roomIrradiance({ ceiling: 0.5, walls: 0, floor: 0, horizonDeg: 0 })).toBeCloseTo(
      Math.PI * 0.671 * 0.5,
      12,
    );
    expect(roomIrradiance({ ceiling: 0, walls: 0.5, floor: 1, horizonDeg: 0 })).toBeCloseTo(
      Math.PI * 0.329 * 0.5,
      12,
    );
    expect(roomIrradiance({ ceiling: 0, walls: 0, floor: 1, horizonDeg: 0 })).toBe(0);
  });
});

describe('dustBrightness', () => {
  const room = { ceiling: 0.3, walls: 0.08, floor: 0.2, horizonDeg: 0 };
  const lights = [
    light({ radiance: [12, 11, 10], elevationDeg: 68, sizeDeg: 34 }),
    light({ type: 'positional', heightMm: 400, sizeMm: 60, shape: 'bulb' }),
  ];

  it('0.35 × (every light + the room) / π', () => {
    const e = lights.reduce((a, l) => a + lightIrradiance(l, 80), 0) + roomIrradiance(room);
    expect(dustBrightness({ lights, room }, 80)).toBeCloseTo((0.35 * e) / Math.PI, 12);
  });

  it('only the room term without lights: 0.35 in a uniform white room, 0 in a black one', () => {
    expect(
      dustBrightness({ lights: [], room: { ceiling: 1, walls: 1, floor: 1, horizonDeg: 0 } }, 80),
    ).toBeCloseTo(0.35, 12);
    expect(dustBrightness({ lights: [], room: { ceiling: 0, walls: 0, floor: 1, horizonDeg: 0 } }, 80)).toBe(
      0,
    );
  });

  it('scales with intensity', () => {
    const env: ResolvedEnvironment = { lights, room };
    const doubled: ResolvedEnvironment = {
      lights: lights.map((l) => ({
        ...l,
        radiance: l.radiance.map((c) => 2 * c) as ResolvedLight['radiance'],
      })),
      room: { ...room, ceiling: 2 * room.ceiling, walls: 2 * room.walls },
    };
    expect(dustBrightness(doubled, 80)).toBeCloseTo(2 * dustBrightness(env, 80), 12);
  });

  it('is positive and finite for every built-in environment', () => {
    for (const name of Object.keys(environments) as EnvironmentName[]) {
      const b = dustBrightness(resolveParams({ environment: name }).params.environment, 80);
      expect(Number.isFinite(b)).toBe(true);
      expect(b).toBeGreaterThan(0);
    }
  });
});

describe('shaders', () => {
  it('ship without comments and declare every uniform the overlay sets', () => {
    for (const s of [VS, FS]) {
      expect(s.startsWith('#version 300 es\n')).toBe(true);
      expect(s).not.toMatch(/\/\/|\/\*/);
    }
    expect(FS).toMatch(/uniform vec4 G,M,L\[20\];/);
    expect(FS).toMatch(/uniform vec3 P,E\[3\],W;/);
    expect(FS).toMatch(/uniform highp sampler2D T;/);
  });
});
