/**
 * Sampling adapters (02-core §6.2): how the lens gets the page's pixels. One interface, three implementations:
 * `backdrop` (Chromium; backdrop-filter on the lens element), `scope` (filter on the scope element) and
 * `mirror` (Firefox -moz-element, opt-in).
 */
import type { FilterGraph } from '../filter/graph';
import type { LayerDom } from '../layers/dom';
import type { Engine } from './engine';

export interface ClipRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AdapterContext {
  win: Window;
  /** Where the caller asked the lens to be mounted (default document.body). */
  container: HTMLElement;
  layers: LayerDom;
  graph: FilterGraph;
  scope: Element | null;
  engine: Engine;
  /** Ask the magnifier to re-place every layer at the current position (after a scroll or resize). */
  requestPlace: () => void;
  /** Ask the magnifier to rebuild the maps if anything they depend on changed (e.g. `maxPeakPx`). */
  requestBuild: () => void;
}

export interface SamplingAdapter {
  /**
   * Element that holds the lens root: the container, or a clip box at the scope's rect (`createScopeClip`). The
   * overlay canvas is never put here: a clip box is a stacking context, which would isolate the canvas's
   * `mix-blend-mode: screen` from the page (it would composite as opaque black).
   */
  readonly mount: HTMLElement;
  /** Viewport rect (CSS px) the lens's layers are clipped to; null when unclipped (no scope). */
  clipRect(): ClipRect | null;
  /** The lens box or map rectangle changed (called after `layers.setGeometry`). */
  layout(): void;
  /**
   * The lens moved: (x, y) is the lens centre in viewport CSS px. Must not read layout (use cached rects).
   * Positions the lens root (`layers.place`, relative to the mount) and, in scope mode, the shadow.
   */
  place(x: number, y: number): void;
  /** New map images were swapped into the filter (WebKit re-mints the filter id here). */
  mapsSwapped(): void;
  /** This mode's bound on the coarse maps' peak displacement, CSS px (`Infinity` when it has none). */
  maxPeakPx(): number;
  destroy(): void;
}
