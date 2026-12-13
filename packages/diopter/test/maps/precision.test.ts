import { describe, expect, it } from 'vitest';
import type { Channel } from '../../src/internal';
import {
  applyRule,
  decodeByte,
  encodeByte,
  neutralOffset,
  type Rule,
  ruleCentre,
  ruleForEngine,
} from '../../src/maps/decode';
import {
  createFineSolver,
  type FineSolverInput,
  finePalette,
  fineScale,
  fineShifts,
  needsTwoPass,
  searchRadius,
  solveFine,
  stepPx,
} from '../../src/maps/precision';
import { computeMapSize, rasterizeCoarse } from '../../src/maps/rasterize';
import {
  bruteForceV1,
  type CoarsePair,
  coarseOffsets,
  DEFAULT_LENS,
  FOLDING_LENS,
  fineShiftsOf,
  idealField,
  PX_PER_MM,
  paletteShifts,
  type SyntheticLens,
  score,
  simulate,
  syntheticLut,
  v1FineCode,
} from './helpers';

const RULES: Rule[] = ['round', 'trunc', 'trunchalf'];
const CHANNELS: Channel[] = [0, 1, 2];

describe('step size and the two-pass decision', () => {
  it('step = 2·peak·DPR/255', () => {
    expect(stepPx(101, 2)).toBeCloseTo(1.584, 3); // REPORT: 300 px lens at 3×, DPR 2
    expect(stepPx(127.5, 1)).toBe(1);
  });

  it('two passes above 0.8 device px, never on low quality', () => {
    const peak08 = (0.8 * 255) / 2 / 2; // step exactly 0.8 at DPR 2
    expect(needsTwoPass([peak08, peak08, peak08], 2, 'high')).toBe(false);
    expect(needsTwoPass([1, peak08 * 1.01, 2], 2, 'medium')).toBe(true); // the largest channel decides
    expect(needsTwoPass([100, 100, 100], 2, 'low')).toBe(false);
    expect(needsTwoPass([50, 50, 50], 1, 'high')).toBe(false); // 300 px at 1.5×, DPR 1 (step 0.39)
    expect(needsTwoPass([101, 101, 101], 2, 'high')).toBe(true);
  });

  it('maps engines to rules', () => {
    expect(ruleForEngine('chromium')).toBe('round');
    expect(ruleForEngine('firefox')).toBe('trunc');
    expect(ruleForEngine('webkit')).toBe('trunchalf');
    expect(ruleForEngine('unknown')).toBe('round');
    expect(searchRadius('trunchalf')).toBe(9);
    expect(searchRadius('round')).toBe(5);
  });
});

describe('rule maths', () => {
  it('matches the measured engine rules', () => {
    expect([-1.5, -0.5, -0.49, 0.49, 0.5, 1.5].map((d) => applyRule('round', d))).toEqual([
      -1, 0, 0, 0, 1, 2,
    ]);
    expect([-1.9, -0.99, 0.99, 1].map((d) => applyRule('trunc', d))).toEqual([-1, 0, 0, 1]);
    expect([-1.6, -1.5, -1.4, -0.5, 0.49, 0.5].map((d) => applyRule('trunchalf', d))).toEqual([
      -1, -1, 0, 0, 0, 1,
    ]);
  });

  it('ruleCentre sits in the bucket of k with ≥ ½ px margin on both sides (except trunc 0: 1 px)', () => {
    for (const rule of RULES) {
      for (let k = -9; k <= 9; k++) {
        const c = ruleCentre(rule, k);
        expect(applyRule(rule, c)).toBe(k);
        expect(applyRule(rule, c - 0.499)).toBe(k);
        expect(applyRule(rule, c + 0.499)).toBe(k);
      }
    }
  });

  it('every fine code decodes back to its k', () => {
    for (const rule of RULES) {
      for (const dpr of [1, 1.25, 1.5, 2, 3]) {
        const K = searchRadius(rule);
        const s = fineScale(rule, dpr, K);
        for (let k = -K; k <= K; k++) {
          const v = encodeByte(ruleCentre(rule, k) / dpr, s);
          const d = decodeByte(v, s) * dpr;
          expect(applyRule(rule, d)).toBe(k);
          expect(Math.abs(d - ruleCentre(rule, k))).toBeLessThan(0.05);
        }
      }
    }
  });

  it('the neutral byte (128/255) moves nothing until scale·DPR reaches the rule’s first boundary', () => {
    expect(neutralOffset('round', 254, 1)).toBe(0); // d = 254/510 < ½
    expect(neutralOffset('round', 128, 2)).toBe(1); // d = ½
    expect(neutralOffset('trunchalf', 128, 2)).toBe(1);
    expect(neutralOffset('trunc', 128, 2)).toBe(0);
    expect(neutralOffset('trunc', 300, 2)).toBe(1); // d ≈ 1.18
  });
});

describe('fine palette', () => {
  it('lists the window by |k|², dy, dx, cut at whole shells that fit a byte', () => {
    for (const K of [0, 1, 5, 7, 9]) {
      const { dx, dy } = fineShifts(K);
      expect(Array.from(dx, (x, i) => [x, dy[i]])).toEqual(paletteShifts(K));
    }
    expect(fineShifts(5).dx.length).toBe(121);
    expect(fineShifts(9).dx.length).toBe(253); // |k|² ≤ 81: the window's corners are dropped
  });

  it('holds each shift’s V1 code, k = 0 in the unused entries', () => {
    for (const rule of RULES) {
      for (const dpr of [1, 2, 3]) {
        const K = searchRadius(rule);
        const pal = finePalette(rule, dpr, K);
        const v1 = v1FineCode(rule, K, dpr);
        expect(pal.scale).toBeCloseTo(v1.scale, 5);
        const shifts = paletteShifts(K);
        for (let i = 0; i < 256; i++) {
          const [kx, ky] = shifts[i] ?? [0, 0];
          expect([pal.x[i], pal.y[i]]).toEqual([v1.code(kx), v1.code(ky)]);
        }
      }
    }
  });
});

interface Setup {
  lens: SyntheticLens;
  dpr: number;
  sigma: number;
  size: number;
  coarse: ReturnType<typeof rasterizeCoarse>;
  pair(c: Channel): CoarsePair;
  input(c: Channel): FineSolverInput;
}

function setup(rule: Rule, lens: SyntheticLens = DEFAULT_LENS, dpr = 2, margin = 0): Setup {
  const lut = syntheticLut(lens);
  const sigma = 0.4 * lens.m[1]; // post-blur σ = 0.4·m device px
  const size = computeMapSize({
    radiusMm: lut.radiusMm,
    pxPerMm: PX_PER_MM,
    dpr,
    reachPx: searchRadius(rule),
    blurSigmaPx: sigma,
  });
  const coarse = rasterizeCoarse(lut, {
    heightMm: lens.heightMm,
    dpr,
    mapSizePx: size,
    pxPerMm: PX_PER_MM,
    rule,
    marginPx: margin,
  });
  return {
    lens,
    dpr,
    sigma,
    size,
    coarse,
    pair: (c) => ({ x: coarse.x[c], y: coarse.y[c], margin: coarse.marginPx, scale: coarse.scale[c] }),
    input: (c) => ({
      lut,
      channel: c,
      heightMm: lens.heightMm,
      dpr,
      pxPerMm: PX_PER_MM,
      coarseX: coarse.x[c],
      coarseY: coarse.y[c],
      marginPx: coarse.marginPx,
      coarseScale: coarse.scale[c],
      rule,
    }),
  };
}

/** The fine map decoded through its palette to shifts, as the engine applies them. */
function shifts(s: Setup, rule: Rule, fine: ReturnType<typeof solveFine>) {
  return fineShiftsOf(fine.map, finePalette(rule, s.dpr, searchRadius(rule)), s.dpr, rule);
}

/** Disc plus the blur's reach: every pixel that can influence the visible lens. */
const scoredRadius = (s: Setup, radiusPx: number) => radiusPx + Math.ceil(3 * s.sigma);

describe('fine-map solver: CPU simulation of the engine (ported verify-compose)', () => {
  for (const rule of RULES) {
    it(`${rule}: 100% of pixels land on round(D), 300 px lens, m ≈ 2.5 + steep rim, DPR 2, all channels`, () => {
      const s = setup(rule);
      expect(s.coarse.peakPx.some((p) => stepPx(p, s.dpr) > 1.4)).toBe(true); // well into two-pass territory
      const lines: string[] = [];
      for (const c of CHANNELS) {
        const fine = solveFine(s.input(c));
        const field = idealField(s.input(c).lut, c, s.lens.heightMm, s.dpr, s.size, s.coarse.peakPx[c]);
        const R = scoredRadius(s, field.radiusPx);
        const v1 = score(field, simulate(s.pair(c), shifts(s, rule, fine), s.dpr, rule), R);
        const v0 = score(field, simulate(s.pair(c), null, s.dpr, rule), R);
        lines.push(
          `ch${c}: V1 ${v1.exactPct.toFixed(2)}% (${v1.backstepsPer1k.toFixed(0)}‰ backsteps) vs plain ${v0.exactPct.toFixed(1)}% (${v0.backstepsPer1k.toFixed(0)}‰)`,
        );
        expect(v1.exact).toBe(v1.pixels);
        expect(v1.backstepsPer1k).toBe(0);
        expect(fine.stats.exactInDisc).toBe(fine.stats.discPixels);
      }
      console.log(`[sim] ${rule.padEnd(9)} ${lines.join(' | ')}`);
    });
  }

  // trunc(d + ½) (WebKit) searches K = 9, but a byte indexes 253 of the 361 shifts (|k|² ≤ 81): at DPR 1 and m = 5
  // about 0.3% of pixels needed a corner shift, (7, 6) … (8, 8). Every other rule and case is exact.
  it('stays exact at DPR 3 and DPR 1 (m = 5, no rim band); WebKit ≥ 99.5% at DPR 1', () => {
    const cases: [SyntheticLens, number][] = [
      [DEFAULT_LENS, 3],
      [{ ...DEFAULT_LENS, m: [4.9, 5, 5.1], rimMm: 0 }, 1],
    ];
    for (const [lens, dpr] of cases) {
      for (const rule of RULES) {
        const s = setup(rule, lens, dpr);
        const fine = solveFine(s.input(2));
        const field = idealField(s.input(2).lut, 2, lens.heightMm, dpr, s.size, s.coarse.peakPx[2]);
        const sim = simulate(s.pair(2), shifts(s, rule, fine), dpr, rule);
        const v1 = score(field, sim, scoredRadius(s, field.radiusPx));
        if (rule === 'trunchalf' && dpr === 1) expect(v1.exactPct).toBeGreaterThan(99.5);
        else expect(v1.exact, `${rule} DPR ${dpr} m ${lens.m[1]}`).toBe(v1.pixels);
      }
    }
  });

  it('documents the limit: a folding rim (1 + d′ < 0) misses a few px in the band, exact everywhere else', () => {
    const lines: string[] = [];
    for (const rule of RULES) {
      const s = setup(rule, FOLDING_LENS);
      const fine = solveFine(s.input(1));
      const field = idealField(s.input(1).lut, 1, FOLDING_LENS.heightMm, s.dpr, s.size, s.coarse.peakPx[1]);
      const sim = simulate(s.pair(1), shifts(s, rule, fine), s.dpr, rule);
      const bandStart = field.radiusPx * (1 - FOLDING_LENS.rimFrac);
      const inner = score(field, sim, bandStart);
      const all = score(field, sim, scoredRadius(s, field.radiusPx));
      lines.push(`${rule} ${all.exactPct.toFixed(2)}% (${all.pixels - all.exact} px off)`);
      expect(inner.exact).toBe(inner.pixels);
      // The band loses a little more than with one 2D coarse map (99.65% round, 98.7% trunc, 98.6% trunchalf):
      // the x map is read where the y pass lands, and the fold sends band pixels onto rows the interior owns.
      expect(all.exactPct).toBeGreaterThan(98.5);
    }
    console.log(`[sim] folding rim, disc + 3σ: ${lines.join(' | ')}`);
  });
});

describe('early-exit search vs brute force (V1 solveK port)', () => {
  for (const [name, lens] of [
    ['realistic lens', DEFAULT_LENS],
    ['folding rim (exercises the no-exact-hit fallback)', FOLDING_LENS],
  ] as const) {
    for (const rule of RULES) {
      it(`${rule}, ${name}: same sampled pixel everywhere (and the same k)`, { timeout: 30_000 }, () => {
        const s = setup(rule, lens);
        const c: Channel = 2;
        const input = s.input(c);
        const early = solveFine(input);
        const field = idealField(input.lut, c, lens.heightMm, s.dpr, s.size, s.coarse.peakPx[c]);
        const brute = bruteForceV1(field, coarseOffsets(s.pair(c), s.dpr, rule), searchRadius(rule));
        const k = shifts(s, rule, early);
        const a = simulate(s.pair(c), k, s.dpr, rule);
        const b = simulate(s.pair(c), brute, s.dpr, rule);
        // The claim: identical final sample at every pixel of the map, exact or not.
        let differ = 0;
        for (let p = 0; p < a.sx.length; p++) if (a.sx[p] !== b.sx[p] || a.sy[p] !== b.sy[p]) differ++;
        expect(differ).toBe(0);
        // Stronger, because the visiting order reproduces V1's tie-break: the same k at every pixel.
        let kDiffer = 0;
        for (let p = 0; p < k.kx.length; p++)
          if (k.kx[p] !== brute.kx[p] || k.ky[p] !== brute.ky[p]) kDiffer++;
        expect(kDiffer).toBe(0);
        expect(early.stats.candidates).toBeLessThan(brute.candidates);
      });
    }
  }
});

describe('time slicing', () => {
  it('processes at least one row per step, reports done once, and matches solveFine', () => {
    const s = setup('trunchalf');
    const input = s.input(0);
    const solver = createFineSolver(input);
    expect(() => solver.result()).toThrow();
    let calls = 0;
    while (!solver.step(0)) calls++;
    expect(calls + 1).toBe(s.size); // budget 0 → exactly one row per call
    expect(solver.step(0)).toBe(true); // idempotent once done
    const sliced = solver.result();
    expect(sliced.stats.slices).toBe(s.size);
    const whole = solveFine(input);
    expect(Buffer.from(sliced.map.data).equals(Buffer.from(whole.map.data))).toBe(true);
    expect(sliced.scale).toBe(whole.scale);
  });

  it('respects a millisecond budget (coarsely) and can be abandoned mid-way', () => {
    const s = setup('trunchalf');
    const solver = createFineSolver(s.input(1));
    const t0 = performance.now();
    const done = solver.step(1);
    const dt = performance.now() - t0;
    expect(done).toBe(false);
    expect(dt).toBeLessThan(50); // one row overshoots the budget by well under a millisecond
    // Abandoning = not calling step again; nothing else to clean up.
  });
});

describe('benchmark (printed): 300 CSS px lens, DPR 2', () => {
  it('early exit vs brute force, all rules, ms per channel', () => {
    const rows: string[] = [];
    let worst = 0;
    for (const rule of RULES) {
      const s = setup(rule);
      solveFine(s.input(1)); // warm up the JIT
      let early = 0;
      let brute = 0;
      let le1 = 0;
      let pixels = 0;
      let candidates = 0;
      for (const c of CHANNELS) {
        const t0 = performance.now();
        const res = solveFine(s.input(c));
        early += performance.now() - t0;
        le1 += res.stats.byRing[0]! + res.stats.byRing[1]!;
        pixels += res.stats.pixels;
        candidates += res.stats.candidates;
        const field = idealField(s.input(c).lut, c, s.lens.heightMm, s.dpr, s.size, s.coarse.peakPx[c]);
        const t1 = performance.now();
        bruteForceV1(field, coarseOffsets(s.pair(c), s.dpr, rule), searchRadius(rule));
        brute += performance.now() - t1;
      }
      worst = Math.max(worst, early / 3);
      rows.push(
        `${rule.padEnd(9)} map ${s.size}²  early exit ${(early / 3).toFixed(1).padStart(5)} ms/ch  brute force ${(brute / 3).toFixed(0).padStart(4)} ms/ch  ` +
          `|k|∞ ≤ 1: ${((100 * le1) / pixels).toFixed(1)}%  candidates/px ${(candidates / pixels).toFixed(1)} (brute ${paletteShifts(searchRadius(rule)).length})`,
      );
    }
    console.log(`[bench] fine solver\n  ${rows.join('\n  ')}`);
    expect(worst).toBeLessThan(5000);
  }, 60_000);
});
