/**
 * The lens's DOM layers (02-core §6.3) and their placement.
 *
 *   container
 *   ├─ div[data-diopter-root]   fixed; transform; will-change: transform; pointer-events: none
 *   │   ├─ svg                  this lens's defs (filter). 0×0, never display:none
 *   │   ├─ div.shadow           shadow + caustic (normal compositing)
 *   │   ├─ div.lens             backdrop-filter target; box = disc + source margin
 *   │   ├─ div.soft             defocus (Chromium): backdrop blur of the finished lens, masked by the S map
 *   │   └─ div.slot             user children = lens.slot
 *   └─ (overlay canvas, M5)
 *
 * Never put opacity / filter / mask / clip-path / blend modes on the root: they create a backdrop root.
 *
 * Sizes are chosen in device pixels so the lens box, the map rectangle and the disc centre all land on the
 * device-pixel grid (DEC-K: snap to whole device px). `boxDev = mapDev + 2·marginDev`, all integers.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const Z_INDEX = '2147483000';

export interface LayerGeometry {
  dpr: number;
  /** Lens diameter, CSS px. */
  diameterPx: number;
  /** Map square side, device px (disc + fine reach + blur support). */
  mapDev: number;
  /** Extra source margin around the map, device px (how far outside the disc the lens samples). */
  marginDev: number;
}

export interface LayerDom {
  readonly root: HTMLDivElement;
  readonly defs: SVGSVGElement;
  readonly shadow: HTMLDivElement;
  readonly lens: HTMLDivElement;
  readonly soft: HTMLDivElement;
  readonly slot: HTMLDivElement;
  /** Lens box side in CSS px. */
  readonly boxPx: number;
  /** Map rectangle within the lens box, CSS px. */
  readonly mapRect: { x: number; y: number; width: number; height: number };
  setGeometry(g: LayerGeometry): void;
  /**
   * The defocus layer as its own element (Chromium): `backdrop-filter: blur()` over the lens element, masked by the
   * S map and centred on the disc. Its backdrop is the finished refraction, so the nine displacement passes run
   * once; as a second branch inside the filter they ran twice (FACT-15). `null` hides it.
   */
  setSoft(s: SoftLayer | null): void;
  /** Moves the lens centre to viewport (x, y) CSS px, snapped to device pixels. */
  place(x: number, y: number): void;
  destroy(): void;
}

export interface SoftLayer {
  /** The S map (alpha = how much of the blurred copy shows). */
  url: string;
  /** Its side, CSS px (centred on the lens box, like the T map). */
  sizeCss: number;
  /** Blur, CSS px. */
  sigmaCss: number;
}

function div(doc: Document, attr: string, style: Partial<CSSStyleDeclaration>): HTMLDivElement {
  const e = doc.createElement('div');
  e.setAttribute(attr, '');
  Object.assign(e.style, style);
  return e;
}

export function createLayers(container: HTMLElement): LayerDom {
  const doc = container.ownerDocument;
  const root = div(doc, 'data-diopter-root', {
    position: 'fixed',
    left: '0',
    top: '0',
    width: '0',
    height: '0',
    pointerEvents: 'none',
    zIndex: Z_INDEX,
    willChange: 'transform',
    contain: 'layout style',
  });
  const defs = doc.createElementNS(SVG_NS, 'svg');
  defs.setAttribute('width', '0');
  defs.setAttribute('height', '0');
  defs.setAttribute('aria-hidden', 'true');
  defs.style.position = 'absolute';
  const shadow = div(doc, 'data-diopter-shadow', { position: 'absolute', pointerEvents: 'none' });
  const lens = div(doc, 'data-diopter-lens', { position: 'absolute', left: '0', top: '0' });
  const soft = div(doc, 'data-diopter-soft', {
    position: 'absolute',
    pointerEvents: 'none',
    display: 'none',
  });
  const slot = div(doc, 'data-diopter-slot', { position: 'absolute', pointerEvents: 'none' });
  root.append(defs, shadow, lens, soft, slot);
  container.append(root);

  let g: LayerGeometry = { dpr: 1, diameterPx: 0, mapDev: 0, marginDev: 0 };
  let boxPx = 0;
  const mapRect = { x: 0, y: 0, width: 0, height: 0 };
  let last = { x: Number.NaN, y: Number.NaN };
  let softLayer: SoftLayer | null = null;

  const layoutSoft = () => {
    const st = soft.style;
    if (!softLayer) {
      st.display = 'none';
      for (const p of ['backdrop-filter', 'mask-image', '-webkit-mask-image']) st.removeProperty(p);
      return;
    }
    const { url, sizeCss, sigmaCss } = softLayer;
    const off = (boxPx - sizeCss) / 2;
    Object.assign(st, {
      display: '',
      left: `${off}px`,
      top: `${off}px`,
      width: `${sizeCss}px`,
      height: `${sizeCss}px`,
    });
    st.setProperty('backdrop-filter', `blur(${sigmaCss}px)`);
    for (const p of ['mask-image', '-webkit-mask-image']) st.setProperty(p, `url("${url}")`);
    for (const p of ['mask-size', '-webkit-mask-size']) st.setProperty(p, '100% 100%');
  };

  const api: LayerDom = {
    root,
    defs,
    shadow,
    lens,
    soft,
    slot,
    get boxPx() {
      return boxPx;
    },
    get mapRect() {
      return mapRect;
    },
    setGeometry(next) {
      g = next;
      const boxDev = g.mapDev + 2 * g.marginDev;
      boxPx = boxDev / g.dpr;
      mapRect.x = mapRect.y = g.marginDev / g.dpr;
      mapRect.width = mapRect.height = g.mapDev / g.dpr;
      lens.style.width = lens.style.height = `${boxPx}px`;
      const d = g.diameterPx;
      const off = (boxPx - d) / 2;
      Object.assign(slot.style, { left: `${off}px`, top: `${off}px`, width: `${d}px`, height: `${d}px` });
      slot.style.setProperty('--diopter-diameter', `${d}px`);
      // The shadow's outer box sits at the lens centre; its content is offset by layers/shadow.ts.
      shadow.style.left = shadow.style.top = `${boxPx / 2}px`;
      layoutSoft();
      if (Number.isFinite(last.x)) api.place(last.x, last.y);
    },
    setSoft(s) {
      softLayer = s;
      layoutSoft();
    },
    place(x, y) {
      last = { x, y };
      const half = boxPx / 2;
      const tx = Math.round((x - half) * g.dpr) / g.dpr;
      const ty = Math.round((y - half) * g.dpr) / g.dpr;
      root.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
    },
    destroy() {
      root.remove();
    },
  };
  return api;
}
