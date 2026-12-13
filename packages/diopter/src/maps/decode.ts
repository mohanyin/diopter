/**
 * How an engine turns a displacement-map byte into a whole-pixel offset (02-core §4.4). Shared by the coarse
 * rasterizer and the fine solver, which must both predict the engine exactly.
 *
 * feDisplacementMap samples nearest-neighbour at a whole device-pixel offset o = F(d), where d (device px) is
 * decoded from the map value v as d = scale · (v/255 − ½) · DPR, and F is the engine's rounding rule:
 *   Chromium round(d) = floor(d + ½) · Firefox trunc(d) · WebKit/Safari trunc(d + ½).
 */
import type { Engine } from '../sampling/engine';

export type Rule = 'round' | 'trunc' | 'trunchalf';

/** The engine's offset rounding. 'unknown' gets Chromium's rule; a wrong rule degrades to about plain-map quality. */
export function ruleForEngine(engine: Engine): Rule {
  return engine === 'firefox' ? 'trunc' : engine === 'webkit' ? 'trunchalf' : 'round';
}

/** Whole-pixel offset an engine applies for a decoded offset d (device px). */
export function applyRule(rule: Rule, d: number): number {
  if (rule === 'round') return Math.floor(d + 0.5);
  // `+ 0` turns trunc's −0 into 0
  if (rule === 'trunc') return Math.trunc(d) + 0;
  return Math.trunc(d + 0.5) + 0;
}

/** The decoded offset (device px) with the widest margin that still yields whole offset k under `rule`. */
export function ruleCentre(rule: Rule, k: number): number {
  if (rule === 'round') return k;
  if (rule === 'trunc') return k === 0 ? 0 : k + 0.5 * Math.sign(k);
  return k > 0 ? k : k === 0 ? -0.5 : k - 1; // trunc(d + ½) = k ⇔ d ∈ (k − 1.5, k − ½] for k < 0
}

/** feDisplacementMap decode: the offset (in `scale`'s units) for map byte v. */
export function decodeByte(v: number, scale: number): number {
  return scale * (v / 255 - 0.5);
}

/** Inverse of `decodeByte`, rounded and clamped to a byte. */
export function encodeByte(d: number, scale: number): number {
  const v = Math.round(255 * (d / scale + 0.5));
  return v < 0 ? 0 : Math.min(v, 255);
}

/**
 * The byte a coarse pass's other axis reads: a feColorMatrix constant of 128/255. Chromium evaluates that
 * constant in float and WebKit rounds it to a byte; 128/255 decodes the same either way, where ½ would not.
 */
export const NEUTRAL_BYTE = 128;

/** Whole-pixel offset (device px) the neutral byte gives at this scale: 0 until scale·DPR reaches ~255. */
export function neutralOffset(rule: Rule, scale: number, dpr: number): number {
  return applyRule(rule, decodeByte(NEUTRAL_BYTE, scale) * dpr);
}
