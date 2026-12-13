# Demo QA checklist

A by-eye pass before each release, in **Safari** (scope mode) and **Firefox** (scope mode, plus mirror opt-in), with a
quick look in **Chrome** (backdrop mode). Playwright covers the mechanics (04-demo §9); this list covers what only a
person can judge: does the lens look right, and does the page around it behave.

Test the production build under the real headers, not the dev server:

```sh
pnpm --filter demo build
pnpm --filter demo preview   # http://localhost:4173, serves vercel.json's CSP and headers
```

Use a real GPU and a normal window. Check one retina and one 1× display if you can.

## Stage

- [ ] The page never scrolls. Only the parameters column scrolls, and the stage fills the rest of the viewport.
- [ ] Nothing spills out of the stage: the lens, its shadow and its rim stop at the stage edge (`overflow: clip`). In
      Safari, check all four edges and the corner nearest the controls.
- [ ] Below 820 px wide, the controls become a bottom sheet and the stage still fills one viewport.
- [ ] Switch every tab (Text, Photo, Grid, Video, Dark, Mixed). The lens keeps its position, and nothing on the stage
      fades or animates while switching.
- [ ] Text: the 8, 7 and 6 px fine print is legible under the reading glass and the jeweler's loupe.
- [ ] Photo: images are sharp under the lens (srcset picks the larger file on retina) and their captions are readable.
- [ ] Grid: the 1 px grid, the checkerboards and the Siemens star look magnified, not resampled into moiré, except
      where the optics call for it (near the focal point).
- [ ] Dark: the rim's reflections and highlights read clearly on black.

## Lens

- [ ] The lens starts at the centre of the stage and follows the pointer, with no lag you can see at 60 Hz.
- [ ] Drag mode: the lens moves only while dragged, and keeps its place when you switch tabs.
- [ ] Each preset looks like what it names. In particular:
  - [ ] Reading glass: upright, about 2.5×, faint colour fringes near the rim.
  - [ ] Glass marble: the image is flipped, and the readout says "Flipped".
  - [ ] Fresnel sheet: thin concentric seams; the image stays flat and sharp.
  - [ ] Water droplet: small, sitting on the page, a bright rim.
  - [ ] Liquid glass: no magnification in the middle; refraction and highlights only around the edge.
- [ ] Raise the height slowly through the focal point: the image grows, the "Near focus" chip appears, the image
      blurs, then flips and shrinks.
- [ ] Moving a slider updates the lens within a frame or two. No flash of an unmagnified or black lens.
- [ ] Chrome: the support line says "Backdrop mode". "Show the Firefox/Safari fallback" switches to scope mode and
      the lens looks the same (slightly softer is fine).
- [ ] Firefox: the support line says "Scope mode". "Mirror mode" switches modes without a reload, and the lens still
      tracks the pointer.
- [ ] Safari: the support line says "Scope mode", and there is no mirror toggle.

## Video (Safari and Firefox first)

- [ ] The Video tab plays while the lens is on, and the lens shows the current frame (not a frozen or stale one).
- [ ] Pause and Play work. Turning the lens off pauses the video; switching tabs pauses it.
- [ ] With "Reduce motion" on in the OS, the video does not autoplay. Play still works.

## Keyboard and accessibility

- [ ] Esc turns the lens off. The Lens switch turns it back on. Esc inside the code dialog closes the dialog and
      leaves the lens alone.
- [ ] Tab through the bars and the controls: every control has a visible focus ring and a label read out by VoiceOver.
- [ ] Sliders move with the arrow keys, and typing in a number box updates the lens as you type (a half-typed
      value like `1.` doesn't jump).

## Share and copy

- [ ] Change a few parameters, press Share, open the link in a new private window: same preset label ("Custom (from
      …)"), same values, same tab, same lens.
- [ ] Edit the `s=` parameter by hand into garbage: the page loads the preset and lists what it ignored.
- [ ] Copy code: React, cross-browser snippet pastes into a fresh Vite + React app and runs as-is. Repeat for
      Chromium-only and vanilla.
- [ ] Export a preset as JSON, reload, import it: the lens comes back identical.

## CSP and console

- [ ] DevTools console: no CSP violations, no errors, on the playground and every docs page.
- [ ] Network: the fine-map worker (`fine-worker-*.js`) loads from `/assets/`, and no request goes off-site.
- [ ] Response headers on `/` include the `Content-Security-Policy` from `vercel.json`.

## Docs

- [ ] `/docs`, `/docs/browsers` and `/docs/troubleshooting` render, code blocks are highlighted in light and dark
      themes, and each Copy button copies the block.
- [ ] Links between pages and to headings (`/docs/browsers#chromiums-backdrop-root`) land in the right place, and the
      browser's back button works.
- [ ] The presets table links open the playground on that preset.
- [ ] An unknown path (`/nope`, `/docs/nope`) shows "Page not found", and reloading any route works (SPA rewrite).

## Screenshots

To capture the reference screenshots (headless Chromium, real GPU on macOS):

```sh
cd apps/demo
SHOTS=../../.context/shots DIOPTER_GPU=1 pnpm exec playwright test --project=chromium e2e/screenshots.spec.ts
```

The spec only takes full-viewport shots: Chromium drops `backdrop-filter` from clipped and element screenshots.
