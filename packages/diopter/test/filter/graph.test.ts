// @vitest-environment jsdom
/** The filter graph is plain DOM: jsdom can't paint it, but it can check the attribute writes. */
import { beforeEach, describe, expect, it } from 'vitest';
import { createFilterGraph, type FilterGraph } from '../../src/filter/graph';

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

let defs: SVGElement;
let graph: FilterGraph;

beforeEach(() => {
  document.body.innerHTML = '';
  const svg = document.createElementNS(SVG_NS, 'svg');
  defs = document.createElementNS(SVG_NS, 'defs');
  svg.append(defs);
  document.body.append(svg);
  graph = createFilterGraph(defs, { width: 300, height: 200 });
});

const byResult = (r: string) => graph.filter.querySelector(`[result="${r}"]`)!;
const lensIn = () => byResult('lens').getAttribute('in');
const href = (r: string) => {
  const e = byResult(r);
  const h = e.getAttribute('href');
  expect(e.getAttributeNS(XLINK_NS, 'href')).toBe(h); // both spellings, for older engines
  return h;
};
const matrix = (r: string) => (byResult(r).getAttribute('values') ?? '').trim().split(/\s+/).map(Number);

describe('createFilterGraph', () => {
  it('builds one filter in defs, addressable by cssUrl', () => {
    expect(defs.children).toHaveLength(1);
    expect(graph.filter.parentNode).toBe(defs);
    expect(graph.cssUrl).toBe(`url(#${graph.filter.id})`);
    expect(graph.filter.getAttribute('width')).toBe('300');
    // The last primitive composites the lens over the page.
    const last = graph.filter.lastElementChild!;
    expect([last.getAttribute('in'), last.getAttribute('in2')]).toEqual(['lens', 'SourceGraphic']);
  });

  it('setSoftness(null): the lens reads the sharp layer; the T map stands in for the S image', () => {
    expect(lensIn()).toBe('blurred'); // before any call too
    // Either order ends with a real image on the S feImage (WebKit drops a filter with an empty one).
    graph.setSoftness(null);
    graph.setTransmission('blob:t-map', 100);
    expect(href('smap')).toBe('blob:t-map');
    graph.setSoftness(null);
    graph.showSoft(true);
    expect(lensIn()).toBe('blurred');
    expect(href('smap')).toBe('blob:t-map');
  });

  it('setSoftness({url, sigmaCss}) sets the S map and soft blur; showSoft switches the lens to the mix', () => {
    graph.setTransmission('blob:t-map', 100);
    graph.setBlur(0.4);
    graph.setSoftness({ url: 'blob:s-map', sigmaCss: 3 });
    expect(href('smap')).toBe('blob:s-map');
    expect(byResult('soft').getAttribute('stdDeviation')).toBe('3');
    expect(byResult('blurred').getAttribute('stdDeviation')).toBe('0.4');
    expect(lensIn()).toBe('blurred'); // not shown until settled
    graph.showSoft(true);
    expect(lensIn()).toBe('mixed');
    graph.showSoft(false);
    expect(lensIn()).toBe('blurred');
    graph.showSoft(true);
    // A new T map leaves the S map alone.
    graph.setTransmission('blob:t-map-2', 100);
    expect(href('smap')).toBe('blob:s-map');
    // The mix: soft inside S, sharp outside it, summed.
    expect([byResult('softin').getAttribute('in'), byResult('softin').getAttribute('in2')]).toEqual([
      'soft',
      'smap',
    ]);
    expect(byResult('sharpout').getAttribute('operator')).toBe('out');

    // Removing it falls back to the sharp layer and the current T map: no stale S URL.
    graph.setSoftness(null);
    expect(lensIn()).toBe('blurred');
    expect(href('smap')).toBe('blob:t-map-2');
  });

  it('sizes the S map like T, centred on the map rectangle', () => {
    graph.setTransmission('blob:t-map', 100);
    graph.place({ x: 10, y: 20, width: 140, height: 140 });
    for (const r of ['tmap', 'smap']) {
      const e = byResult(r);
      expect(['x', 'y', 'width', 'height'].map((k) => e.getAttribute(k))).toEqual(['30', '40', '100', '100']);
    }
    expect(byResult('soft').getAttribute('width')).toBe('140');
  });

  it('setView rewrites the tview matrix and keeps the mask (alpha) row', () => {
    graph.setView(true, true);
    const tint = matrix('tview');
    graph.setView(true, false);
    const clear = matrix('tview');
    graph.setView(false, true);
    const black = matrix('tview');
    graph.setView(false, false);
    expect(matrix('tview')).toEqual(black);
    for (const m of [tint, clear, black]) {
      expect(m).toHaveLength(20);
      expect(m.slice(15)).toEqual([0, 0, 0, 1, 0]);
    }
    expect(tint).toEqual([1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0]);
    expect([clear[4], clear[9], clear[14]]).toEqual([1, 1, 1]); // RGB = 1: no tint
    expect(black.slice(0, 15).every((v) => v === 0)).toBe(true);
  });

  it('remint() swaps in a fresh filter that the setters still drive', () => {
    graph.setSoftness({ url: 'blob:before', sigmaCss: 3 });
    graph.showSoft(true);
    const old = graph.filter;
    const url = graph.remint();
    expect(url).toBe(graph.cssUrl);
    expect(graph.filter).not.toBe(old);
    expect(old.isConnected).toBe(false);
    expect(defs.children).toHaveLength(1);
    expect(lensIn()).toBe('mixed'); // state carried over in the clone
    graph.setSoftness({ url: 'blob:after', sigmaCss: 2 });
    graph.setView(false, true);
    expect(href('smap')).toBe('blob:after');
    expect(
      matrix('tview')
        .slice(0, 15)
        .every((v) => v === 0),
    ).toBe(true);
    graph.showSoft(false);
    expect(lensIn()).toBe('blurred');
    graph.destroy();
    expect(defs.children).toHaveLength(0);
  });
});
