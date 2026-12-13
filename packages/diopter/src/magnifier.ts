/**
 * createMagnifier: resolve → invalidate → schedule → apply (02-core §2, §4.6, §5).
 *
 * Construction is cheap and synchronous (resolve, paraxial optics, DOM). The first trace and maps are built on
 * the next animation frame, so a StrictMode throwaway instance is destroyed before it computes anything.
 *
 * Map kinds and what invalidates them (§5):
 *   lut     ← geometry, material
 *   coarse  ← lut, height, dpr, quality        (an x and a y map per channel, and the S map)
 *   T       ← lut, dpr                         (carries the lens mask; covers the disc only)
 *   fine    ← coarse, engine                    (solved in time slices after 150 ms of stillness)
 */

import { createFilterGraph, type FilterGraph } from './filter/graph';
import { attachInteraction, type InteractionMode } from './interaction';
import type { Bitmap, Lut, Paraxial, PerChannel, ResolvedParams } from './internal';
import { createLayers, type LayerDom } from './layers/dom';
import { createOverlay } from './layers/overlay';
import { createShadow } from './layers/shadow';
import { ruleForEngine } from './maps/decode';
import { createFineRunner } from './maps/fine';
import { CspError, type LoadedImage, loadWithFallback } from './maps/images';
import { encodeAlphaPng, encodePng } from './maps/png';
import { finePalette, needsTwoPass, searchRadius } from './maps/precision';
import {
  computeMapSize,
  maxSourceRadiusMm,
  rasterizeCoarse,
  rasterizeSoftness,
  rasterizeTransmission,
  SOFT_SIGMA_PX,
  softnessProfile,
  transmissionSize,
} from './maps/rasterize';
import { buildLut, type OpticsLut } from './optics/lut';
import { computeParaxial, deriveOptics } from './optics/paraxial';
import { mergeInput, paramsEqual, resolveParams } from './params/resolve';
import { mmToPx } from './params/units';
import { detectEngine, type Engine } from './sampling/engine';
import { createAdapter, pickMode } from './sampling/index';
import type { DerivedOptics, MagnifierStatus, ParamsInput, Point, UnsupportedReason } from './types';
import { MSG } from './util/messages';
import { frameCoalescer, settleTimer } from './util/schedule';
import { DEV, info, warn } from './util/warn';

export interface MagnifierOptions extends ParamsInput {
  /** Element whose content the lens may refract. Needed outside Chromium (DEC-A). */
  scope?: Element | null | undefined;
  /** Where the lens's layers are mounted. Default `document.body`. */
  container?: HTMLElement | null | undefined;
  /** Lens centre, viewport CSS px. Default: the viewport centre. */
  position?: Point | undefined;
  /** Default `'follow'`. */
  interaction?: InteractionMode | undefined;
  /** Called for every interaction move. Return `false` to stop the lens moving itself (controlled mode). */
  onMove?: ((p: Point) => boolean | undefined) | ((p: Point) => void) | undefined;
  /** Called once the first refraction frame is in place. */
  onReady?: ((status: MagnifierStatus) => void) | undefined;
  /** Called when nothing can render. */
  onUnsupported?: ((reason: UnsupportedReason) => void) | undefined;
}

export interface MagnifierInstance {
  setPosition(x: number, y: number): void;
  /** Replaces all param inputs (removed fields fall back to the preset). */
  update(input: ParamsInput): void;
  /** Merges a patch over the current param inputs. */
  setParams(patch: ParamsInput): void;
  readonly position: Point;
  readonly optics: DerivedOptics;
  readonly status: MagnifierStatus;
  /** The page point seen at viewport (x, y), green channel (DEC-E). */
  sourcePointAt(x: number, y: number): Point;
  /** Moves with the lens; mount a frame or handle here. `null` when nothing renders. */
  readonly slot: HTMLElement | null;
  destroy(): void;
}

const PX_PER_MM: number = mmToPx(1);
const SETTLE_MS = 150;

/**
 * Where the defocus layer (S map) is drawn, per engine (02-core §4.5):
 * - `element` (Chromium): a masked backdrop blur over the finished lens (dom.ts `setSoft`). It reads the refraction
 *   once, so it costs about one small blur and stays on while the lens moves.
 * - `filter` (Firefox): a second branch inside the filter, shown only while still, since a second reader doubles the
 *   filter's cost (FACT-15). The element would do here too, but headless Firefox draws no backdrop-filter
 *   (FACT-10), so it's unverified.
 * - `off` (WebKit): the in-filter branch doubled its displacement budget (FACT-12); the element is unverified too.
 */
const SOFT_BY_ENGINE: Record<Engine, 'element' | 'filter' | 'off'> = {
  chromium: 'element',
  firefox: 'filter',
  webkit: 'off',
  unknown: 'filter',
};
const SLICE_MS = 6;

const PARAM_KEYS = [
  'preset',
  'geometry',
  'material',
  'placement',
  'environment',
  'wear',
  'rendering',
] as const;

function paramsOf(o: ParamsInput): ParamsInput {
  const out: ParamsInput = {};
  for (const k of PARAM_KEYS) {
    if (o[k] !== undefined) (out as Record<string, unknown>)[k] = o[k];
  }
  return out;
}

const lutKey = (p: ResolvedParams) => JSON.stringify([p.geometry, p.material]);

/** An inert instance for the server or unsupported setups: every method is a no-op. */
function inert(optics: DerivedOptics, position: Point): MagnifierInstance {
  return {
    setPosition(x, y) {
      position = { x, y };
    },
    update() {},
    setParams() {},
    get position() {
      return position;
    },
    optics,
    status: { mode: 'none', overlay: false, precision: 'plain' },
    sourcePointAt: (x, y) => ({ x, y }),
    slot: null,
    destroy() {},
  };
}

export function createMagnifier(options: MagnifierOptions = {}): MagnifierInstance {
  let input = paramsOf(options);
  let { params, issues } = resolveParams(input);
  if (DEV) for (const i of issues) warn(MSG.param(i.path, i.message));
  let paraxial: Paraxial = computeParaxial(params);
  let optics = deriveOptics(params, paraxial);

  const win = typeof window === 'undefined' ? undefined : window;
  const position: Point = options.position
    ? { ...options.position }
    : { x: (win?.innerWidth ?? 0) / 2, y: (win?.innerHeight ?? 0) / 2 };
  if (!win) return inert(optics, position);
  if (!canRender(win)) {
    queueMicrotask(() => options.onUnsupported?.('no-svg-filters'));
    return inert(optics, position);
  }

  const doc = win.document;
  const engine = detectEngine(win.navigator);
  const scope = options.scope ?? null;
  const mode = pickMode(params.rendering.mode, engine, scope !== null);
  const status: MagnifierStatus = { mode, overlay: false, precision: 'plain' };

  const unsupported = (reason: UnsupportedReason) => {
    status.mode = 'none';
    queueMicrotask(() => options.onUnsupported?.(reason));
  };

  if (mode === 'none') {
    if (DEV) warn(MSG.needsScope);
    unsupported('needs-scope');
    return inert(optics, position);
  }

  if (DEV && engine === 'chromium' && !scope && input.rendering?.mode === undefined)
    info(MSG.chromiumNoScope);

  // ── DOM ──────────────────────────────────────────────────────────────────
  const container = options.container ?? doc.body;
  const layers: LayerDom = createLayers(container);
  const graph: FilterGraph = createFilterGraph(layers.defs, { width: 1, height: 1 });
  const adapter = createAdapter(mode, {
    win,
    container,
    layers,
    graph,
    scope,
    engine,
    requestPlace: () => setPosition(position.x, position.y),
    requestBuild: () => frame.request(),
  });
  if (!adapter) {
    graph.destroy();
    layers.destroy();
    if (DEV) warn(MSG.needsScope);
    unsupported('needs-scope');
    return inert(optics, position);
  }
  if (DEV && mode === 'backdrop') checkBackdropRoot(container);
  // In the container, not the adapter's clip box: see SamplingAdapter.mount.
  const overlay = createOverlay(container);
  const shadow = createShadow(layers.shadow);
  status.overlay = overlay !== null;

  // ── State ────────────────────────────────────────────────────────────────
  let destroyed = false;
  let version = 0; // bumped by every param change and by destroy; stale jobs drop their results
  let ready = false;
  let lut: Lut | null = null;
  let builtLutKey = '';
  let builtCoarseKey = '';
  let builtTKey = '';
  let builtOverlayKey = '';
  let coarse: {
    x: PerChannel<Bitmap>;
    y: PerChannel<Bitmap>;
    marginPx: number;
    scale: PerChannel<number>;
    peakPx: PerChannel<number>;
  } | null = null;
  let dpr = win.devicePixelRatio || 1;
  const images: { coarse: LoadedImage[]; fine: LoadedImage[]; t: LoadedImage | null } = {
    coarse: [],
    fine: [],
    t: null,
  };
  const revokeAll = (list: LoadedImage[]) => {
    for (const i of list) i.revoke();
  };
  const loadMaps = (pngs: readonly Uint8Array[]) => Promise.all(pngs.map((p) => loadWithFallback(p)));
  const urls = (imgs: LoadedImage[]) => imgs.map((i) => i.url) as [string, string, string];

  const rule = ruleForEngine(engine);
  const reach = searchRadius(rule);
  const blurSigmaDev = () => (params.rendering.quality === 'low' ? 0 : 0.4 * Math.abs(optics.magnification));

  // ── Build: maps for the current params ───────────────────────────────────
  const build = async () => {
    const v = version;
    const h = params.placement.heightMm;
    const lk = lutKey(params);
    if (!lut || lk !== builtLutKey) {
      lut = buildLut(params);
      builtLutKey = lk;
    }
    // Overlay and shadow: applied together with the maps they belong to (so reflections never show over an
    // unrefracted page or at the old size), or right away when only they changed.
    const l = lut;
    const overlayKey = JSON.stringify([
      lk,
      params.environment,
      params.placement,
      params.wear,
      params.rendering.quality,
      dpr,
    ]);
    const decorate = () => {
      if (overlay && overlayKey !== builtOverlayKey) {
        overlay.update(l as OpticsLut, params, { dpr, diameterPx: params.geometry.diameterMm * PX_PER_MM });
        builtOverlayKey = overlayKey;
      }
      shadow.update(params, optics, l);
      const show = params.rendering.layers;
      graph.setView(show.refraction, show.tint);
      layers.shadow.style.display = show.shadow ? '' : 'none';
      if (overlay) overlay.canvas.style.display = show.reflections ? '' : 'none';
    };
    const sigma = blurSigmaDev();
    const radiusMm = params.geometry.diameterMm / 2;
    // Rim rays can come from far away (|d| ≫ R): beyond 2R they are clamped, which keeps the 8-bit step small
    // and the source inside the lens box's margin. The adapter may bound it further (WebKit scope mode).
    const maxPeakPx = Math.floor(Math.min(2 * radiusMm * PX_PER_MM, adapter.maxPeakPx()));
    const coarseKey = JSON.stringify([lk, h, dpr, params.rendering.quality, sigma.toFixed(2), maxPeakPx]);
    const mapSizePx = computeMapSize({
      radiusMm,
      pxPerMm: PX_PER_MM,
      dpr,
      reachPx: reach,
      blurSigmaPx: sigma,
    });
    // The T map only covers the disc, so height (which resizes the map rectangle) doesn't touch it.
    const tKey = JSON.stringify([lk, dpr]);
    const geom = { dpr, mapSizePx, pxPerMm: PX_PER_MM };

    const needCoarse = coarseKey !== builtCoarseKey;
    // The defocus layer (S map): off at low quality; where it's drawn depends on the engine (SOFT_BY_ENGINE).
    const softMode = params.rendering.quality === 'low' ? 'off' : SOFT_BY_ENGINE[engine];
    const needT = tKey !== builtTKey;
    if (!needCoarse && !needT) {
      if (!ready) return;
      decorate();
      // update() cancelled any pending fine solve; the maps it would refine are still current.
      if (status.precision === 'plain') settle.poke();
      return;
    }

    // Geometry: lens box = map + source margin (capped at half the diameter, 02-core §6.3). The X maps reach
    // into the margin too (rasterize.ts).
    const diameterPx = params.geometry.diameterMm * PX_PER_MM;
    const marginMm = Math.min(
      Math.max(0, maxSourceRadiusMm(lut, h, maxPeakPx / PX_PER_MM) - radiusMm),
      radiusMm,
    );
    const extraDev = Math.max(0, Math.ceil(marginMm * PX_PER_MM * dpr - (mapSizePx - diameterPx * dpr) / 2));

    const nextCoarse = needCoarse
      ? rasterizeCoarse(lut, { ...geom, heightMm: h, maxPeakPx, rule, marginPx: extraDev })
      : null;
    const discGeom = { dpr, pxPerMm: PX_PER_MM };
    const nextS =
      needCoarse && softMode !== 'off'
        ? rasterizeSoftness(lut, softnessProfile(lut, h, PX_PER_MM), discGeom)
        : null;
    const nextT = needT ? rasterizeTransmission(lut, discGeom) : null;
    try {
      const [coarseImgs, tImg] = await Promise.all([
        nextCoarse
          ? loadMaps([...nextCoarse.x, ...nextCoarse.y, ...(nextS ? [nextS] : [])].map(encodeAlphaPng))
          : null,
        nextT ? loadWithFallback(encodePng(nextT)) : null,
      ]);
      if (destroyed || v !== version) {
        if (coarseImgs) revokeAll(coarseImgs);
        tImg?.revoke();
        return;
      }
      layers.setGeometry({ dpr, diameterPx, mapDev: mapSizePx, marginDev: extraDev });
      adapter.layout();
      decorate();
      setPosition(position.x, position.y);
      if (nextCoarse && coarseImgs) {
        coarse = nextCoarse;
        graph.setCoarse(
          {
            x: urls(coarseImgs.slice(0, 3)),
            y: urls(coarseImgs.slice(3, 6)),
            margin: nextCoarse.marginPx / dpr,
          },
          nextCoarse.scale,
        );
        graph.setFine(null);
        const sUrl = coarseImgs[6]?.url;
        graph.setSoftness(softMode === 'filter' && sUrl ? { url: sUrl, sigmaCss: SOFT_SIGMA_PX } : null);
        layers.setSoft(
          softMode === 'element' && sUrl
            ? {
                url: sUrl,
                sizeCss: transmissionSize(l.radiusMm, PX_PER_MM, dpr) / dpr,
                sigmaCss: SOFT_SIGMA_PX,
              }
            : null,
        );
        moved();
        revokeAll(images.coarse);
        revokeAll(images.fine);
        images.coarse = coarseImgs;
        images.fine = [];
        builtCoarseKey = coarseKey;
        status.precision = 'plain';
      }
      if (tImg) {
        graph.setTransmission(tImg.url, transmissionSize(l.radiusMm, PX_PER_MM, dpr) / dpr);
        images.t?.revoke();
        images.t = tImg;
        builtTKey = tKey;
      }
      graph.setBlur(sigma / dpr);
      adapter.mapsSwapped();
      if (!ready) {
        ready = true;
        options.onReady?.({ ...status });
      }
      settle.poke();
    } catch (e) {
      if (e instanceof CspError) {
        if (DEV) warn(MSG.csp);
        teardown();
        unsupported('csp');
        return;
      }
      throw e;
    }
  };

  // ── Fine maps (DEC-K): after the lens has been still for SETTLE_MS, in a worker when one can run ─────
  const fine = createFineRunner(win, SLICE_MS);
  const solveFine = async () => {
    if (!coarse || !lut || destroyed) return;
    if (!needsTwoPass(coarse.peakPx, dpr, params.rendering.quality)) return;
    const v = version;
    const c0 = coarse;
    const stale = () => destroyed || v !== version || coarse !== c0;
    const out = await fine.solve(
      {
        lut,
        heightMm: params.placement.heightMm,
        dpr,
        pxPerMm: PX_PER_MM,
        coarseX: c0.x,
        coarseY: c0.y,
        marginPx: c0.marginPx,
        coarseScale: c0.scale,
        rule,
      },
      stale,
    );
    if (!out || stale()) return;
    const imgs = await loadMaps(out.pngs).catch(() => null);
    if (!imgs) return;
    if (stale()) return revokeAll(imgs);
    graph.setFine({ urls: urls(imgs), scales: out.scales, palette: finePalette(rule, dpr, reach) });
    revokeAll(images.fine);
    images.fine = imgs;
    status.precision = 'two-pass';
  };

  const frame = frameCoalescer(() => {
    void build();
  });
  const settle = settleTimer(SETTLE_MS, () => {
    void solveFine();
  });
  // Firefox's in-filter defocus branch doubles the filter's cost (FilterGraph.setSoftness), so it only shows once the
  // lens, the page under it and the maps have been still for SETTLE_MS; a still filter isn't re-run. (Chromium's
  // soft element is always on; with no branch in the filter these calls change nothing.)
  const still = settleTimer(SETTLE_MS, () => graph.showSoft(true));
  const moved = () => {
    graph.showSoft(false);
    still.poke();
  };
  win.addEventListener('scroll', moved, { capture: true, passive: true });

  // ── DPR changes (zoom, moving between screens) ───────────────────────────
  let dprQuery: MediaQueryList | null = null;
  const watchDpr = () => {
    dprQuery?.removeEventListener('change', onDpr);
    dprQuery = win.matchMedia(`(resolution: ${dpr}dppx)`);
    dprQuery.addEventListener('change', onDpr);
  };
  const onDpr = () => {
    dpr = win.devicePixelRatio || 1;
    watchDpr();
    version++;
    frame.request();
  };
  watchDpr();

  // ── Interaction ──────────────────────────────────────────────────────────
  const setPosition = (x: number, y: number) => {
    position.x = x;
    position.y = y;
    moved();
    adapter.place(x, y);
    shadow.place(x, y);
    overlay?.place(position, adapter.clipRect());
  };
  const detachInteraction = attachInteraction(options.interaction ?? 'follow', {
    slot: layers.slot,
    scope,
    diameterPx: () => params.geometry.diameterMm * PX_PER_MM,
    position: () => ({ ...position }),
    propose: (p) => {
      if (options.onMove?.(p) === false) return;
      setPosition(p.x, p.y);
    },
  });

  // ── Params ───────────────────────────────────────────────────────────────
  const update = (next: ParamsInput) => {
    if (destroyed) return;
    input = paramsOf(next);
    const res = resolveParams(input);
    if (DEV) for (const i of res.issues) warn(MSG.param(i.path, i.message));
    if (paramsEqual(res.params, params)) return;
    if (DEV && res.params.rendering.mode !== params.rendering.mode) warn(MSG.modeFixed);
    params = res.params;
    paraxial = computeParaxial(params);
    optics = deriveOptics(params, paraxial);
    version++;
    settle.cancel();
    frame.request();
  };

  const teardown = () => {
    if (destroyed) return;
    destroyed = true;
    version++;
    frame.cancel();
    settle.cancel();
    still.cancel();
    win.removeEventListener('scroll', moved, { capture: true });
    dprQuery?.removeEventListener('change', onDpr);
    detachInteraction();
    fine.destroy();
    overlay?.destroy();
    adapter.destroy();
    graph.destroy();
    layers.destroy();
    revokeAll(images.coarse);
    revokeAll(images.fine);
    images.t?.revoke();
    images.coarse = [];
    images.fine = [];
    images.t = null;
  };

  setPosition(position.x, position.y);
  frame.request();

  return {
    setPosition,
    update,
    setParams(patch) {
      update(mergeInput(input, patch));
    },
    get position() {
      return { ...position };
    },
    get optics() {
      return optics;
    },
    get status() {
      return { ...status };
    },
    sourcePointAt(x, y) {
      return sourcePoint(lut, params, position, x, y);
    },
    get slot() {
      return destroyed ? null : layers.slot;
    },
    destroy: teardown,
  };
}

/**
 * A browser engine that paints, as opposed to a DOM implementation for tests (jsdom, happy-dom), where mounting
 * would throw or hang on the first missing API. Apps that render <Magnifier> in such test suites get an inert lens.
 */
function canRender(w: Window): boolean {
  const win = w as Window & typeof globalThis;
  return (
    typeof win.matchMedia === 'function' &&
    typeof win.requestAnimationFrame === 'function' &&
    typeof win.URL?.createObjectURL === 'function' &&
    typeof win.HTMLImageElement?.prototype.decode === 'function'
  );
}

/** Viewport point seen through the lens at (x, y), green channel. Identity outside the disc. */
function sourcePoint(lut: Lut | null, params: ResolvedParams, centre: Point, x: number, y: number): Point {
  if (!lut) return { x, y };
  const dx = x - centre.x;
  const dy = y - centre.y;
  const rPx = Math.hypot(dx, dy);
  const rMm = rPx / PX_PER_MM;
  if (rMm > lut.radiusMm || rPx === 0) return { x, y };
  const t = (rMm / lut.radiusMm) * (lut.n - 1);
  const k = Math.min(Math.floor(t), lut.n - 2);
  const f = t - k;
  const at = (a: Float32Array) => a[k]! + (a[k + 1]! - a[k]!) * f;
  const dMm = at(lut.offsetMm[1]) + at(lut.slope[1]) * params.placement.heightMm;
  const s = (rMm + dMm) / rMm;
  return { x: centre.x + dx * s, y: centre.y + dy * s };
}

/** Dev check (FACT-11): an ancestor that creates a backdrop root confines backdrop-filter to itself. */
function checkBackdropRoot(container: HTMLElement): void {
  const view = container.ownerDocument.defaultView;
  if (!view) return;
  for (
    let el: Element | null = container;
    el && el !== container.ownerDocument.documentElement;
    el = el.parentElement
  ) {
    const cs = view.getComputedStyle(el);
    const what =
      cs.filter !== 'none'
        ? 'a CSS filter'
        : Number(cs.opacity) < 1
          ? 'opacity below 1'
          : cs.maskImage && cs.maskImage !== 'none'
            ? 'a mask'
            : cs.clipPath !== 'none'
              ? 'a clip-path'
              : cs.mixBlendMode !== 'normal'
                ? 'a blend mode'
                : cs.backdropFilter && cs.backdropFilter !== 'none'
                  ? 'a backdrop-filter'
                  : '';
    if (what) {
      warn(MSG.backdropRoot(what));
      return;
    }
  }
}
