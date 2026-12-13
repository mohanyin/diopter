/**
 * Cached viewport rect of the scope element (02-core §6.2). `SamplingAdapter.place()` must not read layout, so
 * the scope, mirror and Chromium-in-scope adapters read this cache instead. It is refreshed from:
 * - a ResizeObserver on the element (its size, and the first layout after mounting);
 * - a passive, capture-phase `scroll` listener on the window (the document and every nested scroller);
 * - window `resize` (the element can move without changing size, e.g. a centred column).
 *
 * Layout shifts that move the element without any of these (content inserted above it) aren't seen until the
 * next scroll or resize.
 */
import type { AdapterContext, ClipRect } from './types';

export interface TrackedRect {
  /** Border-box rect in viewport CSS px, as of the last refresh. */
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  /** Border widths: the padding box (containing block of positioned descendants) starts here. */
  readonly clientLeft: number;
  readonly clientTop: number;
  destroy(): void;
}

/**
 * Measures `el` now (one layout read) and calls `changed` from async callbacks only, never synchronously, so it is
 * safe to call `AdapterContext.requestPlace` from it.
 */
export function trackRect(win: Window, el: Element, changed: (resized: boolean) => void): TrackedRect {
  const r = { left: 0, top: 0, width: 0, height: 0, clientLeft: 0, clientTop: 0 };
  let destroyed = false;

  const measure = (): { moved: boolean; resized: boolean } => {
    const b = el.getBoundingClientRect();
    const moved =
      b.left !== r.left || b.top !== r.top || el.clientLeft !== r.clientLeft || el.clientTop !== r.clientTop;
    const resized = b.width !== r.width || b.height !== r.height;
    r.left = b.left;
    r.top = b.top;
    r.width = b.width;
    r.height = b.height;
    r.clientLeft = el.clientLeft;
    r.clientTop = el.clientTop;
    return { moved, resized };
  };
  measure();

  const refresh = () => {
    if (destroyed) return;
    const { moved, resized } = measure();
    if (moved || resized) changed(resized);
  };

  win.addEventListener('scroll', refresh, { passive: true, capture: true });
  win.addEventListener('resize', refresh, { passive: true });
  const RO = (win as Window & typeof globalThis).ResizeObserver;
  const ro = typeof RO === 'function' ? new RO(refresh) : null;
  ro?.observe(el, { box: 'border-box' });

  return {
    get left() {
      return r.left;
    },
    get top() {
      return r.top;
    },
    get width() {
      return r.width;
    },
    get height() {
      return r.height;
    },
    get clientLeft() {
      return r.clientLeft;
    },
    get clientTop() {
      return r.clientTop;
    },
    destroy() {
      destroyed = true;
      win.removeEventListener('scroll', refresh, { capture: true });
      win.removeEventListener('resize', refresh);
      ro?.disconnect();
    },
  };
}

/** Rounds CSS px to the device-pixel grid (DEC-K). */
export function snapper(win: Window): (v: number) => number {
  const dpr = win.devicePixelRatio || 1;
  return (v) => Math.round(v * dpr) / dpr;
}

export interface ScopeClip {
  readonly box: HTMLDivElement;
  /** Viewport rect of the box (the snapped scope rect); `x`/`y` are the origin layers are placed from. */
  readonly rect: ClipRect;
  /** Re-reads the tracked rect; call it from the tracker's `changed` callback. */
  sync(): void;
  destroy(): void;
}

/**
 * Clips the lens (root and slot; the overlay clips itself to `rect`) to the scope's viewport rect, in every mode that has a scope, so the glass,
 * its reflections and its frame end at the scope's edge together (DEC-A). A `position: fixed; overflow: hidden`
 * box sized to the scope's rect and moved by a transform; adapters return it as `mount` and place layers relative
 * to `origin`. No `clip-path`: it creates a backdrop root (FACT-11). The transform makes the box the containing
 * block of the fixed root. It follows the tracked rect, so under compositor scrolling it can lag a frame, which
 * only shows at the scope's edge.
 */
export function createScopeClip(ctx: AdapterContext, rect: TrackedRect): ScopeClip {
  const { win, layers } = ctx;
  const box = ctx.container.ownerDocument.createElement('div');
  box.setAttribute('data-diopter-clip', '');
  Object.assign(box.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    overflow: 'hidden',
    pointerEvents: 'none',
    zIndex: layers.root.style.zIndex,
  } satisfies Partial<CSSStyleDeclaration>);
  ctx.container.append(box);
  box.append(layers.root);

  const r: ClipRect = { x: 0, y: 0, width: 0, height: 0 };
  const sync = () => {
    // Snap the origin so layers placed relative to it stay on the device grid (DEC-K).
    const snap = snapper(win);
    r.x = snap(rect.left);
    r.y = snap(rect.top);
    r.width = snap(rect.left + rect.width) - r.x;
    r.height = snap(rect.top + rect.height) - r.y;
    box.style.width = `${r.width}px`;
    box.style.height = `${r.height}px`;
    box.style.transform = `translate(${r.x}px, ${r.y}px)`;
  };
  sync();
  return {
    box,
    rect: r,
    sync,
    destroy() {
      // Hand the root back to the container so layers.destroy() finds it where it was created.
      ctx.container.append(layers.root);
      box.remove();
    },
  };
}
