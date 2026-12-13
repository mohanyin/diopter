/**
 * The refraction filter: one fixed graph shape for every mode (02-core §4.5). Precision, blur and maps change
 * through attribute writes only; the graph is never rebuilt.
 *
 *   per channel c ∈ {R,G,B}:
 *     feImage(X_c) ─► colour matrix (R = A, G = ½) ─► feDisplacementMap(SourceGraphic, scale_c)    x pass
 *     feImage(Y_c) ─► colour matrix (R = ½, G = A) ─► feDisplacementMap(x pass, scale_c)          y pass
 *     feImage(F_c) ─► colour matrix (R = G = A) ─► palette lookup ─► feDisplacementMap(y pass,    fine pass
 *                                                         fineScale; 0 = identity)               (DEC-K)
 *     feColorMatrix (keep channel c)
 *   sum (feComposite arithmetic ×2) ─► feGaussianBlur (σ 0 = off)
 *   ─► mixed with a softer blur by the S map's alpha (defocus at the rim, rasterize.ts `softnessProfile`):
 *      soft in S + sharp out S
 *   ─► × T map (feComposite arithmetic k1, premultiplied: T's alpha is the lens mask, so this tints and masks;
 *      a colour matrix on T can clear the tint or blacken the glass, for `rendering.layers`)
 *   ─► over SourceGraphic
 *
 * Every displacement map carries its value in alpha and reaches feDisplacementMap only through colour filters
 * (feColorMatrix, feComponentTransfer). On a wide-gamut display Chromium converts feImage RGB to the display's
 * colour space before the displacement reads it, and anything composited first along with it; alpha and colour
 * filters applied after the conversion come through exact (FACT-14). The palette lookup is a discrete table per
 * channel (precision.ts `finePalette`); "½" is 128/255 (decode.ts `NEUTRAL_BYTE`).
 *
 * Coordinates are CSS px in userSpaceOnUse, relative to the filtered box: the lens element in backdrop/mirror
 * mode, the scope element in scope mode. Every map-dependent primitive gets the map rectangle as its subregion,
 * except the x pass and its map, which reach `margin` further up and down (rasterize.ts), and the T and S maps,
 * which only cover the disc (so height changes, which resize the map rectangle, don't rebuild T); in scope mode
 * `place()` moves those rectangles with the lens. color-interpolation-filters="sRGB" keeps page colours
 * unconverted between primitives.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

const NEUTRAL = '0.5019608'; // 128/255
const X_IN = `0 0 0 1 0  0 0 0 0 ${NEUTRAL}  0 0 0 0 0  0 0 0 0 1`;
const Y_IN = `0 0 0 0 ${NEUTRAL}  0 0 0 1 0  0 0 0 0 0  0 0 0 0 1`;
const FINE_IN = '0 0 0 1 0  0 0 0 1 0  0 0 0 0 0  0 0 0 0 1';
/** T's colour matrix per view: as is, clear glass (no tint), black glass (no refraction). Alpha (the mask) kept. */
const T_VIEW = {
  tint: '1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0',
  clear: '0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 1 0',
  black: '0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0',
};
const KEEP: readonly [string, string, string] = [
  '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0',
  '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0',
  '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0',
];

/**
 * A discrete transfer function's tableValues for 256 bytes. Engines build an 8-bit table from it, Chromium and
 * WebKit truncating 255·v and Firefox rounding it: b + ¼ gives b under both.
 */
function tableValues(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => ((b + 0.25) / 255).toFixed(6)).join(' ');
}

type Three = readonly [string, string, string];

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FilterGraph {
  readonly filter: SVGFilterElement;
  /** `url(#id)` for CSS. Changes when `remint()` is called (WebKit workaround). */
  readonly cssUrl: string;
  /**
   * Coarse maps per channel, the rows (CSS px) the X maps reach beyond the map rectangle on each side, and the
   * passes' feDisplacementMap scales (CSS px).
   */
  setCoarse(maps: { x: Three; y: Three; margin: number }, scales: readonly [number, number, number]): void;
  /**
   * Fine maps (two-pass) with their scales and palette (bytes per index), or `null` for plain: the fine passes
   * then run with scale 0 (identity).
   */
  setFine(
    fine: {
      urls: Three;
      scales: readonly [number, number, number];
      palette: { x: Uint8Array; y: Uint8Array };
    } | null,
  ): void;
  /** The T map (RGB transmission, alpha the lens mask) and its side in CSS px; centred on the map rectangle. */
  setTransmission(url: string, sizeCss: number): void;
  /** Post-displacement blur in CSS px; 0 disables it. */
  setBlur(stdDeviationCss: number): void;
  /**
   * The S map (alpha = how much of the soft layer shows) and the soft layer's blur, CSS px. Sized like T.
   * `null` removes the soft branch. It is drawn only while `showSoft(true)`: a second reader of the displaced image
   * makes the engines evaluate all nine displacement passes twice (Chromium: twice the GPU time; WebKit: twice the
   * filter's displacement budget, FACT-12).
   */
  setSoftness(soft: { url: string; sigmaCss: number } | null): void;
  /** Draws the soft branch (if `setSoftness` gave it a map) or the sharp image alone. */
  showSoft(on: boolean): void;
  /** `rendering.layers`: refraction off blackens the glass; tint off makes it pass all light. */
  setView(refraction: boolean, tint: boolean): void;
  /** The filter region (the filtered box), CSS px. */
  setRegion(width: number, height: number): void;
  /** The map rectangle within the region, CSS px (the X maps' rectangle follows from it). */
  place(rect: Rect): void;
  /** Re-create the filter element under a fresh id (Safari doesn't re-run a filter when its images load). */
  remint(): string;
  destroy(): void;
}

let counter = 0;

function svg<K extends keyof SVGElementTagNameMap>(
  doc: Document,
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const e = doc.createElementNS(SVG_NS, tag) as SVGElementTagNameMap[K];
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  return e;
}

export function setHref(e: Element, url: string): void {
  e.setAttribute('href', url);
  e.setAttributeNS(XLINK_NS, 'xlink:href', url);
}

/**
 * Builds the graph inside `defs` (an <svg> or <defs> element owned by the lens). Maps start unset; nothing
 * renders correctly until `setCoarse` and `setTransmission` have been called.
 */
export function createFilterGraph(defs: SVGElement, region: { width: number; height: number }): FilterGraph {
  const doc = defs.ownerDocument;
  const base = `diopter-${++counter}`;
  let generation = 0;
  let id = base;

  let filter = svg(doc, 'filter', {
    id,
    filterUnits: 'userSpaceOnUse',
    primitiveUnits: 'userSpaceOnUse',
    'color-interpolation-filters': 'sRGB',
    x: 0,
    y: 0,
    width: region.width,
    height: region.height,
  });
  const add = (tag: keyof SVGElementTagNameMap, attrs: Record<string, string | number>): void => {
    filter.appendChild(svg(doc, tag, attrs));
  };
  const disp = { scale: 0, xChannelSelector: 'R', yChannelSelector: 'G' };
  const sum = { operator: 'arithmetic', k1: 0, k2: 1, k3: 1, k4: 0 };
  const img = { preserveAspectRatio: 'none' };
  for (let c = 0; c < 3; c++) {
    add('feImage', { ...img, result: `cx${c}` });
    add('feColorMatrix', { in: `cx${c}`, type: 'matrix', values: X_IN, result: `xi${c}` });
    add('feDisplacementMap', { in: 'SourceGraphic', in2: `xi${c}`, ...disp, result: `xd${c}` });
    add('feImage', { ...img, result: `cy${c}` });
    add('feColorMatrix', { in: `cy${c}`, type: 'matrix', values: Y_IN, result: `yi${c}` });
    add('feDisplacementMap', { in: `xd${c}`, in2: `yi${c}`, ...disp, result: `yd${c}` });
    add('feImage', { ...img, result: `fm${c}` });
    add('feColorMatrix', { in: `fm${c}`, type: 'matrix', values: FINE_IN, result: `fa${c}` });
    const lookup = svg(doc, 'feComponentTransfer', { in: `fa${c}`, result: `fi${c}` });
    lookup.append(svg(doc, 'feFuncR', { type: 'discrete' }), svg(doc, 'feFuncG', { type: 'discrete' }));
    filter.appendChild(lookup);
    add('feDisplacementMap', { in: `yd${c}`, in2: `fi${c}`, ...disp, result: `fd${c}` });
    add('feColorMatrix', { in: `fd${c}`, type: 'matrix', values: KEEP[c] ?? '', result: `k${c}` });
  }
  add('feComposite', { in: 'k0', in2: 'k1', ...sum, result: 'rg' });
  add('feComposite', { in: 'rg', in2: 'k2', ...sum, result: 'rgb' });
  add('feGaussianBlur', { in: 'rgb', stdDeviation: 0, result: 'blurred' });
  add('feGaussianBlur', { in: 'rgb', stdDeviation: 0, result: 'soft' });
  add('feImage', { ...img, result: 'smap' });
  add('feComposite', { in: 'soft', in2: 'smap', operator: 'in', result: 'softin' });
  add('feComposite', { in: 'blurred', in2: 'smap', operator: 'out', result: 'sharpout' });
  add('feComposite', { in: 'softin', in2: 'sharpout', ...sum, result: 'mixed' });
  add('feImage', { ...img, result: 'tmap' });
  add('feColorMatrix', { in: 'tmap', type: 'matrix', values: T_VIEW.tint, result: 'tview' });
  add('feComposite', {
    in: 'blurred', // 'mixed' while the soft branch shows (showSoft)
    in2: 'tview',
    operator: 'arithmetic',
    k1: 1,
    k2: 0,
    k3: 0,
    k4: 0,
    result: 'lens',
  });
  // Last primitive: no subregion, so it covers the whole region and passes the page through outside the lens.
  add('feComposite', { in: 'lens', in2: 'SourceGraphic', operator: 'over', result: 'out' });
  defs.appendChild(filter);

  // Handles are looked up by `result` name so remint() can re-collect them from a clone.
  const collect = (f: SVGFilterElement) => {
    const byResult = (r: string) => f.querySelector(`[result="${r}"]`) as SVGElement;
    const three = (p: string) => [0, 1, 2].map((c) => byResult(`${p}${c}`));
    const xPass = new Set(['cx', 'xi', 'xd'].flatMap(three));
    return {
      xImg: three('cx'),
      yImg: three('cy'),
      fineImg: three('fm'),
      xDisp: three('xd'),
      yDisp: three('yd'),
      fineDisp: three('fd'),
      fineFuncs: three('fi').map((e) => [e.children[0] as Element, e.children[1] as Element] as const),
      blur: byResult('blurred'),
      tImg: byResult('tmap'),
      tView: byResult('tview'),
      sImg: byResult('smap'),
      soft: byResult('soft'),
      lens: byResult('lens'),
      xPass: [...xPass],
      positioned: Array.from(f.children).filter(
        (e) => !/^(out|tmap|smap)$/.test(e.getAttribute('result') ?? '') && !xPass.has(e as SVGElement),
      ),
    };
  };
  let h = collect(filter);
  let yUrls: readonly string[] = ['', '', ''];
  let margin = 0;
  let tSize = 0;
  let rect: Rect | null = null;
  let hasSoft = false;
  let tUrl = '';
  let softOn = false;
  let lensIn = 'blurred';
  const applySoft = () => {
    const next = hasSoft && softOn ? 'mixed' : 'blurred';
    if (next === lensIn) return;
    lensIn = next;
    h.lens.setAttribute('in', next);
  };
  const setRect = (els: readonly Element[], x: number, y: number, w: number, hh: number) => {
    for (const e of els) {
      e.setAttribute('x', String(x));
      e.setAttribute('y', String(y));
      e.setAttribute('width', String(w));
      e.setAttribute('height', String(hh));
    }
  };
  const applyRect = () => {
    if (!rect) return;
    setRect(h.positioned, rect.x, rect.y, rect.width, rect.height);
    setRect(h.xPass, rect.x, rect.y - margin, rect.width, rect.height + 2 * margin);
    const inset = (rect.width - tSize) / 2;
    setRect([h.tImg, h.sImg], rect.x + inset, rect.y + inset, tSize, tSize);
  };

  return {
    get filter() {
      return filter;
    },
    get cssUrl() {
      return `url(#${id})`;
    },
    setCoarse(maps, scales) {
      yUrls = maps.y;
      for (let c = 0; c < 3; c++) {
        setHref(h.xImg[c]!, maps.x[c]!);
        setHref(h.yImg[c]!, maps.y[c]!);
        h.xDisp[c]!.setAttribute('scale', String(scales[c]));
        h.yDisp[c]!.setAttribute('scale', String(scales[c]));
      }
      if (maps.margin !== margin) {
        margin = maps.margin;
        applyRect();
      }
    },
    setFine(fine) {
      const tx = fine ? tableValues(fine.palette.x) : null;
      const ty = fine ? tableValues(fine.palette.y) : null;
      for (let c = 0; c < 3; c++) {
        // Plain mode still needs a valid in2: reuse the (already decoded) Y map; scale 0 ignores it.
        setHref(h.fineImg[c]!, fine ? fine.urls[c]! : yUrls[c]!);
        h.fineDisp[c]!.setAttribute('scale', String(fine ? fine.scales[c] : 0));
        if (tx && ty) {
          h.fineFuncs[c]![0].setAttribute('tableValues', tx);
          h.fineFuncs[c]![1].setAttribute('tableValues', ty);
        }
      }
    },
    setTransmission(url, sizeCss) {
      setHref(h.tImg, url);
      tUrl = url;
      if (!hasSoft) setHref(h.sImg, url);
      if (sizeCss !== tSize) {
        tSize = sizeCss;
        applyRect();
      }
    },
    setBlur(sigma) {
      h.blur.setAttribute('stdDeviation', String(Math.max(0, sigma)));
    },
    setSoftness(soft) {
      hasSoft = soft !== null;
      // WebKit drops a filter whose feImage has no image, even an unused one; the T map stands in (a blob: URL,
      // which CSPs that allow the maps allow, unlike a data: placeholder).
      setHref(h.sImg, soft?.url ?? tUrl);
      if (soft) h.soft.setAttribute('stdDeviation', String(soft.sigmaCss));
      applySoft();
    },
    showSoft(on) {
      softOn = on;
      applySoft();
    },
    setView(refraction, tint) {
      h.tView.setAttribute('values', T_VIEW[refraction ? (tint ? 'tint' : 'clear') : 'black']);
    },
    setRegion(width, height) {
      filter.setAttribute('width', String(width));
      filter.setAttribute('height', String(height));
    },
    place(r) {
      rect = { x: r.x, y: r.y, width: r.width, height: r.height };
      applyRect();
    },
    remint() {
      const clone = filter.cloneNode(true) as SVGFilterElement;
      id = `${base}-${++generation}`;
      clone.id = id;
      filter.replaceWith(clone);
      filter = clone;
      h = collect(clone);
      return `url(#${id})`;
    },
    destroy() {
      filter.remove();
    },
  };
}
