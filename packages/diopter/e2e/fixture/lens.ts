// Drives the library from URL params so Playwright tests can set up a lens and read its state.
//   ?preset=reading-glass&x=400&y=300&height=10&mode=backdrop&interaction=none
//   ?scope=1   a #scope element (100,100, 600×400, its own calibration lines) is passed as `scope`
//   ?tall=1    the page is 2400 px tall, so it scrolls
//   ?edge=square  square lens edge: small displacement scales (WebKit scope mode, see e2e/scope.spec.ts)
//   ?overlay=0 hides the reflection overlay, so optics tests see refraction only
//   ?scopew=1200&scopeh=900  scope size in CSS px (default 600×400)
//   ?light=positional  one positional bulb instead of the preset's lights
import { createMagnifier } from '../../src/index';
import { setOverlayEnabled } from '../../src/layers/overlay';

Object.assign(window, { createMagnifier });

const q = new URLSearchParams(location.search);
if (q.get('overlay') === '0') setOverlayEnabled(false);
if (q.get('page') === 'text') {
  const page = document.getElementById('page')!;
  page.className = 'text';
  const p =
    'Magnifying glasses bend light twice: once entering the curved front surface and again leaving the back. The page appears larger, slightly coloured at the edges, and the rim shows a compressed, mirrored world. ';
  page.innerHTML = [10, 12, 14, 16, 20, 28]
    .map((s) => `<p style="font-size:${s}px;margin:0 0 12px">${p.repeat(3)}</p>`)
    .join('');
}
if (q.get('tall') === '1') document.getElementById('page')!.classList.add('tall');
let scope: HTMLElement | null = null;
if (q.get('scope') === '1') {
  scope = document.createElement('div');
  scope.id = 'scope';
  if (q.has('scopew')) scope.style.width = `${q.get('scopew')}px`;
  if (q.has('scopeh')) scope.style.height = `${q.get('scopeh')}px`;
  document.body.append(scope);
}
Object.assign(window, { scope });

const num = (k: string) => (q.has(k) ? Number(q.get(k)) : undefined);
const height = num('height');
const diameter = num('diameter');

const lens = createMagnifier({
  preset: (q.get('preset') as 'reading-glass' | null) ?? 'reading-glass',
  geometry: {
    ...(diameter !== undefined ? { diameter } : {}),
    ...(q.get('edge') === 'square' ? { edge: { type: 'square' as const } } : {}),
  },
  ...(height !== undefined ? { placement: { height } } : {}),
  // ?env=none: no lights, so no shadow outside the lens (leak tests).
  ...(q.get('env') === 'none' ? { environment: { lights: [] } } : {}),
  ...(q.get('light') === 'positional'
    ? {
        environment: {
          lights: [
            {
              type: 'positional',
              x: '50%',
              y: '20%',
              height: 300,
              size: 60,
              shape: 'bulb',
              intensity: 400,
            } as const,
          ],
        },
      }
    : {}),
  scope,
  position: { x: num('x') ?? 400, y: num('y') ?? 300 },
  interaction: (q.get('interaction') as 'none' | null) ?? 'none',
  rendering: { mode: (q.get('mode') as 'backdrop' | null) ?? 'backdrop' },
  onReady: () => {
    document.documentElement.dataset.ready = '1';
  },
});

Object.assign(window, { lens });
