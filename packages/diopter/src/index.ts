/**
 * @mohanyin/diopter: a physically based magnifying glass for any web page.
 * Public exports only. See docs/plans/02-core.md §2.
 */
import { computeParaxial, deriveOptics } from './optics/paraxial';
import { type MeridionalTrace, traceMeridional as traceResolved } from './optics/trace-meridional';
import { resolveParams } from './params/resolve';
import { detectEngine, type Engine } from './sampling/engine';
import type { DerivedOptics, ParamsInput } from './types';

export { createMagnifier, type MagnifierInstance, type MagnifierOptions } from './magnifier';
export { environments, materials, presets } from './params/presets';
export type * from './types';
export type { MeridionalTrace };
export { resolveParams };

/** Paraxial optics for a lens, without building it (SSR-safe, no trace). */
export function computeOptics(input: ParamsInput = {}): DerivedOptics {
  const { params } = resolveParams(input);
  return deriveOptics(params, computeParaxial(params));
}

/** Lens profile and a fan of traced rays in mm, for ray diagrams (SSR-safe). */
export function traceMeridional(
  input: ParamsInput = {},
  opts: { rays: number } = { rays: 15 },
): MeridionalTrace {
  return traceResolved(resolveParams(input).params, opts);
}

export interface Support {
  engine: Engine;
  /** Whole-page refraction (`backdrop-filter: url()`): Chromium only (FACT-1). */
  backdrop: boolean;
  /** Refraction inside a scope element (`filter: url()`): every engine with SVG filters. */
  scope: boolean;
  /** Firefox's `-moz-element()` mirror mode. */
  mirror: boolean;
  webgl2: boolean;
}

/** What this browser supports. Returns all-false with engine 'unknown' on the server. */
export function detectSupport(): Support {
  if (typeof window === 'undefined') {
    return { engine: 'unknown', backdrop: false, scope: false, mirror: false, webgl2: false };
  }
  const engine = detectEngine(window.navigator);
  const scope = typeof CSS !== 'undefined' && CSS.supports('filter', 'url(#a)');
  let webgl2 = false;
  try {
    webgl2 = !!document.createElement('canvas').getContext('webgl2');
  } catch {
    webgl2 = false;
  }
  return {
    engine,
    backdrop: engine === 'chromium',
    scope,
    mirror: engine === 'firefox' && CSS.supports('background-image', '-moz-element(#a)'),
    webgl2,
  };
}
