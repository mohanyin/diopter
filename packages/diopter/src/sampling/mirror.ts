/**
 * Mirror adapter (02-core §6.2; Firefox, opt-in with `rendering.mode: 'mirror'`, DEC-L): the lens element paints
 * a live copy of the scope with `background: -moz-element(#scope)`, aligned to the page from the cached scope
 * rect (track.ts), and refracts it with the same lens-local filter as backdrop mode.
 *
 * - Unlike scope mode, `position: fixed` content on the page keeps working, but it isn't in the copy.
 * - The lens must not be inside the scope (it would mirror itself: Firefox renders it blank). `createAdapter`
 *   returns null in that case, and in any engine without `-moz-element`.
 * - The copy swims under compositor scrolling like scope mode (harness report).
 * - The copy covers the lens box, so the scope should have an opaque background, and the shadow (under the lens
 *   element in the root) only shows outside the lens box.
 */
import { createScopeClip, snapper, type TrackedRect, trackRect } from './track';
import type { AdapterContext, SamplingAdapter } from './types';

/** Ids this module gave to scope elements, ref-counted so several mirror lenses can share one scope. */
const ids = new WeakMap<Element, { id: string; added: boolean; count: number }>();
let counter = 0;

function acquireId(el: Element): string {
  let e = ids.get(el);
  if (!e) {
    let id = el.id;
    const added = !id;
    if (added) {
      do id = `diopter-scope-${++counter}`;
      while (el.ownerDocument.getElementById(id));
      el.id = id;
    }
    e = { id, added, count: 0 };
    ids.set(el, e);
  }
  e.count++;
  return e.id;
}

function releaseId(el: Element): void {
  const e = ids.get(el);
  if (!e || --e.count > 0) return;
  ids.delete(el);
  if (e.added && el.id === e.id) el.removeAttribute('id');
}

const BACKGROUND = ['background-image', 'background-size', 'background-position', 'background-repeat'];

export function createMirrorAdapter(ctx: AdapterContext): SamplingAdapter | null {
  const { win, layers, graph, scope } = ctx;
  if (!scope || scope.contains(ctx.container)) return null;
  const css = (win as Window & typeof globalThis).CSS;
  if (!css?.supports?.('background-image', '-moz-element(#a)')) return null;

  const lens = layers.lens;
  const id = acquireId(scope);
  lens.style.setProperty('background-image', `-moz-element(#${css.escape(id)})`);
  lens.style.setProperty('background-repeat', 'no-repeat');
  lens.style.setProperty('filter', graph.cssUrl);

  const size = () => lens.style.setProperty('background-size', `${rect.width}px ${rect.height}px`);
  const rect: TrackedRect = trackRect(win, scope, (resized) => {
    if (resized) size();
    clip.sync();
    ctx.requestPlace();
  });
  size();
  const clip = createScopeClip(ctx, rect);

  return {
    mount: clip.box,
    clipRect: () => clip.rect,
    layout() {
      graph.setRegion(layers.boxPx, layers.boxPx);
      graph.place(layers.mapRect);
    },
    place(x, y) {
      layers.place(x - clip.rect.x, y - clip.rect.y);
      const snap = snapper(win);
      const half = layers.boxPx / 2;
      // Same rounding as layers.place, so the copy lines up with the lens box's real position.
      const bx = snap(x - half);
      const by = snap(y - half);
      lens.style.setProperty('background-position', `${snap(rect.left - bx)}px ${snap(rect.top - by)}px`);
    },
    mapsSwapped() {},
    maxPeakPx: () => Number.POSITIVE_INFINITY,
    destroy() {
      rect.destroy();
      clip.destroy();
      for (const p of BACKGROUND) lens.style.removeProperty(p);
      lens.style.removeProperty('filter');
      releaseId(scope);
    },
  };
}
