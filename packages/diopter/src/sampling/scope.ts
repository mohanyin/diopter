/**
 * Scope adapter (02-core §6.2; non-Chromium engines with a scope, or `rendering.mode: 'scope'`):
 * `filter: url(#id)` on the scope element (FACT-2). The filter region is the scope's border box, and `place()`
 * moves the map rectangle to the lens's scope-local position, computed from a cached scope rect (track.ts).
 *
 * - Several lenses in one scope compose as `filter: url(#a) url(#b)` (the later lens refracts the earlier one).
 *   The scope's own inline `filter`, if any, stays first in the list and is restored when the last lens leaves.
 * - The lens root stays in the container: it still holds the slot (frame, drag target) in viewport space, in a
 *   clip box at the scope's rect (`createScopeClip`). Only the shadow moves into the scope, so the lens refracts
 *   it (DEC-D).
 * - WebKit measures filter coordinates from the nearest transformed ancestor, so the scope gets an identity
 *   `translate` there (see `join`).
 * - WebKit doesn't re-run a filter when its images load: the filter is re-minted under a fresh id after each map
 *   swap (not on every move; FACT-2 showed no benefit there).
 *
 * Documented limits: fixed descendants of the scope break; the image lags one frame behind compositor scrolling;
 * Safari's cost grows with the scope's size (DEC-L); a scroll container inside the scope kills the effect in
 * Safari (FACT-3).
 */
import { createScopeClip, snapper, type TrackedRect, trackRect } from './track';
import type { AdapterContext, SamplingAdapter } from './types';

type Styled = Element & ElementCSSInlineStyle;

/** An inline declaration as it was before the first lens arrived. */
interface Saved {
  value: string;
  priority: string;
}

interface ScopeState {
  filter: Saved;
  /** Set when the scope was given `translate: 0px` to pin WebKit's filter origin (see `join`). */
  translate: Saved | null;
  hadStyle: boolean;
  lenses: Entry[];
}

/** One lens in a scope's filter list. `rebuild` asks it to re-check its map budget (WebKit). */
interface Entry {
  url: string;
  rebuild: () => void;
}

/** One entry per scope element with at least one lens; module-level so lenses compose. Holds no DOM at import. */
const registry = new WeakMap<Element, ScopeState>();

/**
 * WebKit renders the whole filtered scope too large (5% at the threshold, ~1.9× far past it) once a filter's
 * working buffer passes ~47 M device px². Fitted to 21 Playwright WebKit runs (DPR 2–3, scopes from 600×400 to
 * 6000×600 and 3200², Σ from 450 to 3400; M3 follow-up): buffer = (w + 2Σ)(h + 2Σ)·DPR², where w × h is the
 * filter region clipped to the viewport grown by Σ, and Σ sums |scale| over every feDisplacementMap in the
 * scope's filter list. Bounding the clipped size by min(region, viewport + 2Σ) makes the budget independent of
 * scrolling. One lens's Σ = six coarse displacements (an x and a y pass per channel, 2·peak each) + three fine
 * ones (≤ 12 CSS px each); the scope's lenses share the budget. 15% safety margin.
 */
const WEBKIT_MAX_BUFFER_DEV2 = 47e6;
const MIN_PEAK_PX = 16;

function webkitPeakLimit(win: Window, rect: TrackedRect, lenses: number): number {
  const dpr = win.devicePixelRatio || 1;
  const maxArea = (0.85 * WEBKIT_MAX_BUFFER_DEV2) / (dpr * dpr);
  const area = (sigma: number) =>
    (Math.min(rect.width, win.innerWidth + 2 * sigma) + 2 * sigma) *
    (Math.min(rect.height, win.innerHeight + 2 * sigma) + 2 * sigma);
  // area() grows with Σ: bisect for the largest Σ that fits.
  let lo = 0;
  let hi = 8192;
  for (let k = 0; k < 24; k++) {
    const mid = (lo + hi) / 2;
    if (area(mid) <= maxArea) lo = mid;
    else hi = mid;
  }
  return Math.max(MIN_PEAK_PX, (lo / lenses - 36) / 12);
}

const save = (el: Styled, prop: string): Saved => ({
  value: el.style.getPropertyValue(prop),
  priority: el.style.getPropertyPriority(prop),
});

function restore(el: Styled, prop: string, s: Saved): void {
  if (s.value) el.style.setProperty(prop, s.value, s.priority);
  else el.style.removeProperty(prop);
}

function compose(el: Styled, s: ScopeState): void {
  const own = s.filter.value && s.filter.value !== 'none' ? [s.filter.value] : [];
  el.style.setProperty('filter', [...own, ...s.lenses.map((l) => l.url)].join(' '), s.filter.priority);
}

/**
 * Adds a lens to the scope's filter list. With `pinOrigin` (WebKit), the scope also gets an identity
 * `translate: 0px` unless it already has a translate: WebKit measures `userSpaceOnUse` coordinates for a CSS
 * `filter: url()` from the nearest *transformed* ancestor (else the document origin, scroll included), not from
 * the filtered element's border box like Chromium and Firefox. A transform on the scope itself makes it the
 * origin. The `translate` property composes with any `transform`, and a filtered element is already a stacking
 * context and the containing block of its positioned descendants, so this changes nothing else.
 */
function join(el: Styled, lens: Entry, pinOrigin: boolean): void {
  let s = registry.get(el);
  if (!s) {
    s = { filter: save(el, 'filter'), translate: null, hadStyle: el.hasAttribute('style'), lenses: [] };
    if (pinOrigin && el.ownerDocument.defaultView?.getComputedStyle(el).translate === 'none') {
      s.translate = save(el, 'translate');
      el.style.setProperty('translate', '0px');
    }
    registry.set(el, s);
  }
  s.lenses.push(lens);
  compose(el, s);
  // The others now share the budget with this one (which builds its first maps anyway).
  for (const l of s.lenses) if (l !== lens) l.rebuild();
}

function leave(el: Styled, lens: Entry): void {
  const s = registry.get(el);
  if (!s) return;
  const i = s.lenses.indexOf(lens);
  if (i >= 0) s.lenses.splice(i, 1);
  if (s.lenses.length) {
    compose(el, s);
    for (const l of s.lenses) l.rebuild();
    return;
  }
  registry.delete(el);
  restore(el, 'filter', s.filter);
  if (s.translate) restore(el, 'translate', s.translate);
  if (!s.hadStyle && el.getAttribute('style') === '') el.removeAttribute('style');
}

export function createScopeAdapter(ctx: AdapterContext): SamplingAdapter | null {
  const { win, layers, graph, scope } = ctx;
  if (!scope || !('style' in scope)) return null;
  const el = scope as Styled;
  const doc = el.ownerDocument;

  const rect: TrackedRect = trackRect(win, el, (resized) => {
    if (resized) {
      graph.setRegion(rect.width, rect.height);
      if (webkit) ctx.requestBuild();
    }
    lensClip.sync();
    ctx.requestPlace();
  });
  // The root and slot stay in the container (viewport space), clipped to the scope like the filter.
  const lensClip = createScopeClip(ctx, rect);
  // The graph starts with a 1×1 region: size it before the filter applies, or the scope would vanish.
  graph.setRegion(rect.width, rect.height);
  const webkit = ctx.engine === 'webkit';
  const entry: Entry = { url: graph.cssUrl, rebuild: webkit ? ctx.requestBuild : () => {} };
  join(el, entry, webkit);
  // The WebKit budget depends on the viewport too.
  if (webkit) win.addEventListener('resize', ctx.requestBuild, { passive: true });

  // Shadow clip box. The filtered scope is the containing block of its fixed descendants, so `fixed; inset: 0`
  // covers the scope's padding box whatever its own positioning. `overflow: clip` (not `hidden`, which makes a
  // scroll container: FACT-3) keeps the shadow from painting outside the scope (FACT-7). The filter region clips
  // the pixels anyway; this keeps the boxes inside too. The z-index is local to the scope (a stacking context).
  const clip = doc.createElement('div');
  clip.setAttribute('data-diopter-shadow-clip', '');
  clip.setAttribute('aria-hidden', 'true');
  Object.assign(clip.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    right: '0',
    bottom: '0',
    overflow: 'clip',
    pointerEvents: 'none',
    zIndex: layers.root.style.zIndex,
  } satisfies Partial<CSSStyleDeclaration>);
  clip.append(layers.shadow);
  el.append(clip);

  return {
    mount: lensClip.box,
    clipRect: () => lensClip.rect,
    layout() {
      graph.setRegion(rect.width, rect.height);
      // setGeometry puts the shadow at the lens centre within the root; here it's positioned by place() instead.
      layers.shadow.style.left = layers.shadow.style.top = '0';
    },
    place(x, y) {
      layers.place(x - lensClip.rect.x, y - lensClip.rect.y);
      const snap = snapper(win);
      const half = layers.boxPx / 2;
      // Lens box top-left in scope-local (border-box) coordinates, on the device grid.
      const bx = snap(x - half - rect.left);
      const by = snap(y - half - rect.top);
      const m = layers.mapRect;
      if (m.width > 0) graph.place({ x: bx + m.x, y: by + m.y, width: m.width, height: m.height });
      // The clip box starts at the padding box.
      const sx = bx + half - rect.clientLeft;
      const sy = by + half - rect.clientTop;
      layers.shadow.style.transform = `translate3d(${sx}px, ${sy}px, 0)`;
    },
    maxPeakPx: () =>
      webkit ? webkitPeakLimit(win, rect, registry.get(el)?.lenses.length ?? 1) : Number.POSITIVE_INFINITY,
    mapsSwapped() {
      if (!webkit) return;
      entry.url = graph.remint();
      const s = registry.get(el);
      if (s) compose(el, s);
    },
    destroy() {
      if (webkit) win.removeEventListener('resize', ctx.requestBuild);
      rect.destroy();
      lensClip.destroy();
      leave(el, entry);
      clip.remove();
    },
  };
}
