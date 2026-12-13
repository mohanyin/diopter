/**
 * Backdrop adapter (Chromium, FACT-1): `backdrop-filter: url(#id)` on the lens element. The filter works in
 * lens-local coordinates, so moving the lens is a transform write only (FACT-4).
 *
 * Inside a scope (DEC-A), the lens is clipped to the scope's viewport rect (`createScopeClip`), so it behaves like
 * scope mode in other engines.
 */
import { createScopeClip, type TrackedRect, trackRect } from './track';
import type { AdapterContext, SamplingAdapter } from './types';

export function createBackdropAdapter(ctx: AdapterContext): SamplingAdapter {
  const { layers, graph } = ctx;
  layers.lens.style.setProperty('backdrop-filter', graph.cssUrl);
  const rect: TrackedRect | null = ctx.scope
    ? trackRect(ctx.win, ctx.scope, () => {
        clip?.sync();
        ctx.requestPlace();
      })
    : null;
  const clip = rect ? createScopeClip(ctx, rect) : null;
  return {
    mount: clip?.box ?? ctx.container,
    clipRect: () => clip?.rect ?? null,
    layout() {
      graph.setRegion(layers.boxPx, layers.boxPx);
      graph.place(layers.mapRect);
    },
    place(x, y) {
      if (clip) layers.place(x - clip.rect.x, y - clip.rect.y);
      else layers.place(x, y);
    },
    mapsSwapped() {},
    maxPeakPx: () => Number.POSITIVE_INFINITY,
    destroy() {
      rect?.destroy();
      clip?.destroy();
      layers.lens.style.removeProperty('backdrop-filter');
    },
  };
}
