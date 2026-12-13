# Diopter

A physically based magnifying glass for any web page. Diopter traces real lens optics (thick-lens refraction,
dispersion, Fresnel transmission, total internal reflection), turns them into SVG displacement maps, and adds
WebGL reflections and a caustic shadow on top. No screenshots, no canvas copies of the page: the lens refracts the
live DOM.

```sh
npm install @mohanyin/diopter
```

## Quick start

```js
import { createMagnifier } from '@mohanyin/diopter';

const lens = createMagnifier({
  preset: 'reading-glass',
  scope: document.querySelector('main'), // what the lens may refract; see "Scope"
});

// later
lens.destroy();
```

### React

```tsx
import { Magnifier, MagnifierScope } from '@mohanyin/diopter/react';

export function Page() {
  return (
    <MagnifierScope>
      <Article />
      <Magnifier preset="reading-glass" interaction="drag" />
    </MagnifierScope>
  );
}
```

`<Magnifier>` renders nothing on the server and works in React 18 and 19, StrictMode and the Next.js App Router
(the entry is marked `"use client"`).

## Presets

| Preset | Lens | Magnification |
| --- | --- | --- |
| `reading-glass` | 63 mm biconvex BK7 glass, held 75 mm above the page | ~2.6× |
| `jewelers-loupe` | 20 mm plano-convex achromat | ~4.5× |
| `plastic-magnifier` | 53 mm polycarbonate, strong colour fringes, a little wear | ~2.4× |
| `fresnel-sheet` | 80 mm PMMA Fresnel sheet, 0.5 mm ring pitch | ~2× |
| `water-droplet` | 10 mm droplet resting on the page | ~1.2× |
| `glass-marble` | 25 mm glass sphere | inverted, ~2× |
| `liquid-glass` | 60 mm flat fused-silica slab with a curved bezel (round for now) | 1× centre, bent bezel |

Every preset is a starting point: override any field.

```js
createMagnifier({
  preset: 'reading-glass',
  geometry: { diameter: 80, edge: { type: 'square' } },
  material: 'sf11', // or { ior: 1.6, abbe: 40 }
  placement: { height: '2in' },
  environment: 'desk-lamp',
});
```

Lengths are numbers in millimetres, or strings with a CSS absolute unit (`'40px'`, `'1.5in'`, `'3cm'`). Invalid or
impossible values are clamped to the closest valid lens, with a console warning in development.

Materials: `water`, `fused-silica`, `pmma`, `bk7`, `polycarbonate`, `sapphire`, `sf11`, `diamond`, `achromat`.
Environments: `studio`, `window`, `desk-lamp`, `ring-light`.

## Wear

`wear` adds fine polishing `scratches` and `dust` specks to the glass, each from 0 (pristine, the default for every
preset but `plastic-magnifier`) to 1. The reflection layer draws them, so they show where light catches them. Like
the other groups, it merges field by field over the preset's.

```js
createMagnifier({ preset: 'reading-glass', scope, wear: { scratches: 0.4, dust: 0.2 } });
```

## Interaction

- `interaction: 'follow'` (default): the lens follows the pointer (on touch screens, while a finger is down).
- `interaction: 'drag'`: drag the lens; it's focusable and moves with the arrow keys (Shift for bigger steps).
- `interaction: 'none'`: move it yourself with `lens.setPosition(x, y)`.

For a controlled lens, return `false` from `onMove` and call `setPosition` yourself. In React, pass `x` and `y`
with `onMove`.

Anything you render as `<Magnifier>` children (or append to `lens.slot`) moves with the lens: a frame, a handle, a
label.

## Scope

How the lens gets the page's pixels depends on the browser:

- **Chromium** can refract the whole page behind the lens (`backdrop-filter`).
- **Firefox and Safari** can only refract content inside one element, the **scope** (`filter` on that element).

Pass `scope` (or wrap content in `<MagnifierScope>`) and the lens works everywhere; in Chromium it is then clipped
to the scope too, so all browsers look the same. Without a scope, Firefox and Safari render nothing and call
`onUnsupported('needs-scope')`.

Limits of scope mode (Firefox and Safari):

- `position: fixed` content inside the scope breaks (the filter makes the scope its containing block).
- The refracted image can lag a frame behind fast scrolling.
- Safari's cost grows with the scope's size: Diopter is best suited to small regions there (an article column,
  a product image), not a whole long page.
- In Safari, a scrollable box inside the scope switches the effect off entirely.

Firefox also has an opt-in mirror mode, `rendering: { mode: 'mirror' }`, that keeps fixed content working. The
lens must sit outside the scope, the scope needs an opaque background, and the lens's shadow only shows outside
the glass.

`rendering.mode` is read when the lens is created; to change it, re-create the lens (`<Magnifier>` does this for
you).

## Browsers

| | Chromium | Firefox | Safari |
| --- | --- | --- | --- |
| Whole page (no scope) | yes | no | no |
| Inside a scope | yes | yes | yes |
| Mirror mode (opt-in) | no | yes | no |
| Reflections (WebGL2) | yes | yes | yes |

`detectSupport()` reports what the current browser can do. In DOM implementations that don't paint (jsdom,
happy-dom), the lens is inert and calls `onUnsupported('no-svg-filters')`, so your component tests keep working.

## Backdrop root

In Chromium's whole-page mode, an ancestor of the lens's container with `filter`, `opacity < 1`, `mask`,
`clip-path`, `mix-blend-mode` or `backdrop-filter` confines the lens to that ancestor's content. Diopter warns
about this in development. Mount the lens elsewhere with `container`, or remove the effect from the ancestor.

## CSP

The displacement maps are generated PNG images, loaded from `blob:` URLs, or `data:` URLs if blobs are blocked.
If your Content Security Policy allows neither in `img-src`, the lens unmounts and calls `onUnsupported('csp')`.
Add `blob:` to `img-src`.

The precise second pass of the maps runs in a Web Worker loaded from the package's own file, so it needs
`worker-src 'self'` (or `script-src 'self'` when `worker-src` isn't set). If the worker can't start, the same work
runs on the main thread in small slices: identical output, just a little slower to sharpen.

## Bundlers

- The worker is referenced as `new Worker(new URL('./fine-worker.js', import.meta.url))`, which Vite, webpack,
  Rollup, Parcel and Next.js ship automatically. esbuild doesn't copy it; the lens then uses the main-thread
  fallback.
- Development warnings live in a separate development build, picked through the `development` export condition
  (Vite, webpack and Next.js set it in dev). Production builds contain none of them. With esbuild, pass
  `--conditions=development` to see them.

## WebGL

Reflections, glints and the rim's total internal reflection are drawn with WebGL2. Without WebGL2 the lens still
refracts, without reflections (`lens.status.overlay` is `false`).

## Layers

`rendering.layers` switches the lens's layers on and off, for debug views or a "reflections only" look:
`refraction` (the refracted page), `tint` (absorption and Fresnel losses), `shadow` (shadow and caustic) and
`reflections` (the WebGL layer, scratches and dust included). All are `true` by default, and the object merges field
by field: `{ shadow: false }` turns off only the shadow. With `refraction: false` the glass is black, so the other
layers show alone.

```js
createMagnifier({ preset: 'reading-glass', scope, rendering: { layers: { refraction: false, shadow: false } } });
```

## Debug maps

`@mohanyin/diopter/debug` shows what the lens computes, as images. It's a separate entry, so the main bundle doesn't
include it, and it's pure: it runs on the server and in workers.

```js
import { debugMaps } from '@mohanyin/diopter/debug';

const maps = debugMaps({ preset: 'jewelers-loupe' }, { size: 256 });
const { width, height, data } = maps.displacement; // also: thickness, normals, transmission
ctx.putImageData(new ImageData(data, width, height), 0, 0);
```

Each map is a square RGBA image (`size` px a side, default 256) covering the lens; pixels outside the glass are
transparent.

## API

### `createMagnifier(options)`

Options: every lens parameter (`preset`, `geometry`, `material`, `placement`, `environment`, `wear`, `rendering`),
plus `scope`, `container` (default `document.body`), `position` (viewport CSS px; default the viewport centre),
`interaction`, `onMove`, `onReady(status)` and `onUnsupported(reason)`.

Returns a lens:

| Member | |
| --- | --- |
| `setPosition(x, y)` | Moves the lens centre (viewport CSS px). |
| `update(params)` | Replaces all lens parameters (removed fields fall back to the preset). |
| `setParams(patch)` | Merges a patch over the current parameters. |
| `position`, `optics`, `status` | Current position; derived optics (focal length, magnification, …); render mode and precision. |
| `sourcePointAt(x, y)` | The page point seen through the lens at (x, y). |
| `slot` | An element that moves with the lens. |
| `destroy()` | Removes everything the lens added. |

### React

`<Magnifier>` takes the same parameters as props, plus `x`/`y` (controlled) or `defaultX`/`defaultY`,
`interaction`, `container`, `onMove`, `onReady`, `onUnsupported` and `children`. Its ref is a stable handle with
`setPosition`, `setParams`, `position`, `optics`, `status`, `sourcePointAt` and `instance`.

`<MagnifierScope>` is a `<div>` that passes itself to every `<Magnifier>` inside it as the scope.

### Utilities

- `computeOptics(params)`: derived optics without mounting anything (works on the server).
- `traceMeridional(params, options)`: ray paths through the lens, for diagrams.
- `presets`, `materials`, `environments`: the built-in definitions.
- `resolveParams(params)`: the fully resolved parameters, with any issues.
- `detectSupport()`: what the current browser can do (see [Browsers](#browsers)).

### Debug

- `debugMaps(params, { size })` from `@mohanyin/diopter/debug`: displacement, thickness, normal and transmission
  maps as RGBA images (see [Debug maps](#debug-maps)).

## License

MIT
