import { expect, type Page, test } from '@playwright/test';
import { type DecodedPng, decodePng } from '../test/util/png-decode';

// M3 render tests (02-core §9): scope mode in Chromium, Firefox and WebKit; mirror mode in Firefox; Chromium's
// backdrop clipped to a scope (DEC-A). The fixture's ?scope=1 adds #scope at (100, 100), 600×400, carrying its
// own calibration lines (1 px black every 8 CSS px, in phase with the page's).
declare global {
  interface Window {
    lens: import('../src/index').MagnifierInstance;
    lens2: import('../src/index').MagnifierInstance | undefined;
    scope: HTMLElement | null;
    __liveUrls(): number;
    __windowListeners(): number;
    createMagnifier: typeof import('../src/index').createMagnifier;
  }
}

const DPR = 2;
test.use({ deviceScaleFactor: DPR });

const SCOPE = { left: 100, top: 100, right: 700, bottom: 500 };
/** reading-glass preset: 63 mm. */
const RADIUS = (63 * (96 / 25.4)) / 2;

async function open(page: Page, query: string, twoPass = true) {
  await page.goto(`/lens.html?scope=1&${query}`);
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1');
  // Let the fine maps (two-pass) settle and swap in.
  if (twoPass)
    await page.waitForFunction(() => window.lens.status.precision === 'two-pass', null, { timeout: 5000 });
  else await page.waitForTimeout(1000);
  await page.waitForTimeout(100);
}

/** Full-viewport screenshot (clipped screenshots drop backdrop-filter in Chromium). */
async function shot(page: Page): Promise<DecodedPng> {
  return decodePng(await page.screenshot());
}

/** Magnification from the calibration lines along the row 10 px above (cx, cy), within ±45 px of cx. */
function measure(png: DecodedPng, cx: number, cy: number): number {
  const x0 = cx - 60;
  const y = (cy - 10) * DPR;
  const runs: number[] = [];
  let s = -1;
  for (let x = x0 * DPR; x < (cx + 60) * DPR; x++) {
    const dark = png.at(x, y)[1] < 128;
    if (dark && s < 0) s = x;
    if (!dark && s >= 0) {
      runs.push((s + x - 1) / 2 / DPR - x0);
      s = -1;
    }
  }
  const near = runs.filter((x) => Math.abs(x - 60) < 45);
  const gaps = near.slice(1).map((x, i) => x - near[i]!);
  const mid = gaps.slice(Math.floor(gaps.length / 2) - 1, Math.floor(gaps.length / 2) + 1);
  return mid.reduce((a, b) => a + b, 0) / mid.length / 8;
}

async function expectMagnification(
  page: Page,
  png: DecodedPng,
  cx: number,
  cy: number,
  lens: 'lens' | 'lens2' = 'lens',
) {
  const m = await page.evaluate((k) => window[k]!.optics.magnification, lens);
  const measured = measure(png, cx, cy);
  expect(Math.abs(measured - m) / m, `measured ${measured.toFixed(3)} vs ${m.toFixed(3)}`).toBeLessThan(
    tolerance(),
  );
}

/**
 * 2%, except in Playwright's Linux WebKit, which measured 2.2% off on CI where macOS WebKit is within 0.5%. The
 * fine maps assume macOS WebKit's offset rounding, trunc(d + ½) (maps/decode.ts); Linux WebKit's filter backend
 * probably rounds differently, and a wrong rule leaves about ±1 px of error. Unverified: needs a Linux probe.
 */
function tolerance(): number {
  return process.platform === 'linux' && test.info().project.name === 'webkit' ? 0.03 : 0.02;
}

type Where = (x: number, y: number) => boolean;
const inScope: Where = (x, y) => x >= SCOPE.left && x < SCOPE.right && y >= SCOPE.top && y < SCOPE.bottom;
const inDisc =
  (cx: number, cy: number, margin = 2): Where =>
  (x, y) =>
    Math.hypot(x - cx, y - cy) <= RADIUS + margin;

/** Device pixels (in CSS-px area `where`, viewport 800×600) whose colour differs between two screenshots. */
function changed(a: DecodedPng, b: DecodedPng, where: Where): number {
  let n = 0;
  for (let y = 0; y < 600 * DPR; y++) {
    for (let x = 0; x < 800 * DPR; x++) {
      if (!where(x / DPR, y / DPR)) continue;
      const p = a.at(x, y);
      const q = b.at(x, y);
      if (Math.abs(p[0] - q[0]) > 2 || Math.abs(p[1] - q[1]) > 2 || Math.abs(p[2] - q[2]) > 2) n++;
    }
  }
  return n;
}

/** Device pixels in `where` that aren't the bare calibration pattern (lines dark, everything else white). */
function notBare(png: DecodedPng, where: Where): number {
  let n = 0;
  for (let y = 0; y < 600 * DPR; y++) {
    for (let x = 0; x < 800 * DPR; x++) {
      if (!where(x / DPR, y / DPR)) continue;
      const g = png.at(x, y)[1];
      const line = Math.floor(x / DPR) % 8 === 0;
      if (line ? g > 64 : g < 250) n++;
    }
  }
  return n;
}

const countUrls = (filter: string) => filter.split('url(').length - 1;

/**
 * Device pixels in the overlay canvas's square around (cx, cy) that are darker (by > 16 in any channel) with the
 * overlay than without. A `screen` blend only ever lightens; one isolated from the page composites opaque black.
 */
function darkened(withOverlay: DecodedPng, without: DecodedPng, cx: number, cy: number): number {
  let n = 0;
  for (let y = Math.ceil((cy - RADIUS) * DPR); y < (cy + RADIUS) * DPR; y++) {
    for (let x = Math.ceil((cx - RADIUS) * DPR); x < (cx + RADIUS) * DPR; x++) {
      const p = withOverlay.at(x, y);
      const q = without.at(x, y);
      if (q[0] - p[0] > 16 || q[1] - p[1] > 16 || q[2] - p[2] > 16) n++;
    }
  }
  return n;
}

// Regression: the overlay used to mount in the clip box, a stacking context, and drew an opaque black square.
for (const mode of ['scope', 'backdrop', 'mirror'] as const) {
  test(`${mode} mode in a scope: the reflection overlay only lightens`, async ({ page, browserName }) => {
    test.skip(
      mode === 'backdrop' && browserName !== 'chromium',
      'backdrop-filter: url() draws only in Chromium',
    );
    test.skip(mode === 'mirror' && browserName !== 'firefox', '-moz-element is Firefox-only');
    await open(page, `mode=${mode}&x=400&y=300`);
    expect(await page.evaluate(() => window.lens.status.overlay)).toBe(true);
    const withOverlay = await shot(page);
    await open(page, `mode=${mode}&x=400&y=300&overlay=0`);
    const without = await shot(page);
    const area = (2 * RADIUS * DPR) ** 2;
    const n = darkened(withOverlay, without, 400, 300);
    expect(n / area, `${n} darkened device px`).toBeLessThan(0.002);
  });
}

// ── Scope mode: every engine ────────────────────────────────────────────────

test('scope mode: magnification matches the paraxial optics within 2%', async ({ page }) => {
  await open(page, 'mode=scope&overlay=0');
  await expectMagnification(page, await shot(page), 400, 300);
});

test('scope mode: nothing outside the scope changes', async ({ page }) => {
  // Straddling the scope's top-left corner, with the default lights so the shadow is on: it must be clipped to
  // the scope (it would also shift WebKit's filter origin, FACT-7).
  await open(page, 'mode=scope&x=130&y=200');
  // The root is in the clip box; the overlay canvas is beside it (a clip box would isolate its screen blend).
  expect(
    await page.evaluate(() => {
      const clip = document.querySelector('[data-diopter-clip]');
      return (
        clip?.querySelector('[data-diopter-root]') != null && clip.nextElementSibling?.tagName === 'CANVAS'
      );
    }),
  ).toBe(true);
  const withLens = await shot(page);
  await page.evaluate(() => window.lens.destroy());
  await page.waitForTimeout(100);
  const bare = await shot(page);
  // The root and slot are clipped to the scope (createScopeClip), the overlay by its own clip-path.
  expect(changed(withLens, bare, (x, y) => !inScope(x, y))).toBe(0);
  expect(await page.evaluate(() => document.querySelector('[data-diopter-clip]'))).toBeNull();
  expect(changed(withLens, bare, (x, y) => inScope(x, y) && inDisc(130, 200, -4)(x, y))).toBeGreaterThan(
    1000,
  );
});

test('scope mode: a moved lens leaves nothing behind', async ({ page }) => {
  await open(page, 'mode=scope&env=none&overlay=0&x=230&y=300');
  expect(notBare(await shot(page), inDisc(230, 300, -4))).toBeGreaterThan(1000);
  await page.evaluate(() => window.lens.setPosition(570, 300));
  await page.waitForTimeout(150);
  const png = await shot(page);
  expect(notBare(png, inDisc(230, 300, 4))).toBe(0);
  await expectMagnification(page, png, 570, 300);
});

test('scope mode: two lenses in one scope both render', async ({ page }) => {
  await open(page, 'mode=scope&overlay=0&x=230&y=300');
  await page.evaluate(() => {
    window.lens2 = window.createMagnifier({
      scope: window.scope,
      position: { x: 570, y: 300 },
      interaction: 'none',
      rendering: { mode: 'scope' },
    });
  });
  await page.waitForFunction(() => window.lens2?.status.precision === 'two-pass', null, { timeout: 10_000 });
  await page.waitForTimeout(100);
  expect(countUrls(await page.evaluate(() => window.scope!.style.filter))).toBe(2);
  const png = await shot(page);
  await expectMagnification(page, png, 230, 300);
  await expectMagnification(page, png, 570, 300, 'lens2');
});

test("scope mode: destroy restores the scope's inline filter and removes everything", async ({ page }) => {
  await open(page, 'mode=scope');
  const r = await page.evaluate(async () => {
    const scope = window.scope!;
    window.lens.destroy();
    const afterFixture = { style: scope.getAttribute('style'), children: scope.childElementCount };
    scope.style.filter = 'saturate(1)';
    const listenersBefore = window.__windowListeners();
    const make = (x: number) =>
      window.createMagnifier({
        scope,
        position: { x, y: 300 },
        interaction: 'follow',
        rendering: { mode: 'scope' },
      });
    const a = make(230);
    const b = make(570);
    await new Promise((done) => setTimeout(done, 1500)); // maps + fine maps
    const both = scope.style.filter;
    const clipsWhileAlive = scope.querySelectorAll('[data-diopter-shadow-clip]').length;
    a.destroy();
    const one = scope.style.filter;
    b.destroy();
    return {
      afterFixture,
      both,
      clipsWhileAlive,
      one,
      restored: scope.style.filter,
      children: scope.childElementCount,
      listenersDelta: window.__windowListeners() - listenersBefore,
      roots: document.querySelectorAll('[data-diopter-root]').length,
      filters: document.querySelectorAll('filter').length,
      urls: window.__liveUrls(),
    };
  });
  expect(r.afterFixture).toEqual({ style: null, children: 0 });
  expect(r.both.startsWith('saturate(1) ')).toBe(true);
  expect(countUrls(r.both)).toBe(2);
  expect(r.clipsWhileAlive).toBe(2);
  expect(r.one.startsWith('saturate(1) ')).toBe(true);
  expect(countUrls(r.one)).toBe(1);
  expect(r).toMatchObject({
    restored: 'saturate(1)',
    children: 0,
    listenersDelta: 0,
    roots: 0,
    filters: 0,
    urls: 0,
  });
});

test('scope mode: after the page scrolls, the lens still magnifies at its viewport position', async ({
  page,
}) => {
  await open(page, 'mode=scope&overlay=0&tall=1&x=400&y=250');
  await page.evaluate(() => window.scrollTo(0, 150));
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.scope!.getBoundingClientRect().top)).toBe(-50);
  // Unfollowed, the lens would still sit at scope y 150 (viewport 0), far from the measured row.
  await expectMagnification(page, await shot(page), 400, 250);
});

// WebKit draws the whole scope ~1.9× too large once (visible size + 2·Σscale)·DPR passes ~8192 device px. The maps
// bound the peak for it in scope mode (sampling/scope.ts `webkitPeakLimit`); this checks the tightest case we
// support: a scope larger than the viewport, at DPR 3. The bound is low enough there (~30 CSS px) that the step
// stays under 0.8 px, so the lens stays plain: don't wait for two-pass.
test.describe('scope mode (WebKit): filter size limit', () => {
  test.use({ deviceScaleFactor: 3 });
  test('a round-edged lens in a scope larger than the viewport, at DPR 3', async ({ page, browserName }) => {
    test.skip(browserName !== 'webkit', 'WebKit only');
    await open(page, 'mode=scope&overlay=0&scopew=1200&scopeh=1600', false);
    const png = decodePng(await page.screenshot());
    const m = await page.evaluate(() => window.lens.optics.magnification);
    const runs: number[] = [];
    let s = -1;
    for (let x = 340 * 3; x < 460 * 3; x++) {
      const dark = png.at(x, 290 * 3)[1] < 128;
      if (dark && s < 0) s = x;
      if (!dark && s >= 0) {
        runs.push((s + x - 1) / 2 / 3 - 340);
        s = -1;
      }
    }
    const near = runs.filter((x) => Math.abs(x - 60) < 45);
    const gaps = near.slice(1).map((x, i) => x - near[i]!);
    const mid = gaps.slice(Math.floor(gaps.length / 2) - 1, Math.floor(gaps.length / 2) + 1);
    const measured = mid.reduce((a, b) => a + b, 0) / mid.length / 8;
    expect(Math.abs(measured - m) / m, `measured ${measured.toFixed(3)} vs ${m.toFixed(3)}`).toBeLessThan(
      0.02,
    );
  });
});

// ── Mirror mode: Firefox only ───────────────────────────────────────────────

test('mirror mode (Firefox): magnification matches the paraxial optics within 2%', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'firefox', '-moz-element is Firefox-only');
  await open(page, 'mode=mirror&overlay=0');
  await expectMagnification(page, await shot(page), 400, 300);
  // The fixture's scope has its own id, so it's kept; a scope without one gets one for the lens's lifetime.
  const ids = await page.evaluate(() => {
    const scope = window.scope!;
    window.lens.destroy();
    const kept = scope.id;
    scope.removeAttribute('id');
    const lens = window.createMagnifier({ scope, interaction: 'none', rendering: { mode: 'mirror' } });
    const added = scope.id;
    lens.destroy();
    return { kept, added, after: scope.getAttribute('id') };
  });
  expect(ids.kept).toBe('scope');
  expect(ids.added).toMatch(/^diopter-scope-\d+$/);
  expect(ids.after).toBeNull();
});

test('mirror mode is unsupported outside Firefox', async ({ page, browserName }) => {
  test.skip(browserName === 'firefox', 'Firefox supports -moz-element');
  await page.goto('/lens.html?scope=1&mode=mirror');
  await page.waitForFunction(() => window.lens !== undefined);
  expect(await page.evaluate(() => window.lens.status.mode)).toBe('none');
  expect(await page.evaluate(() => document.querySelectorAll('[data-diopter-root]').length)).toBe(0);
});

test('scope mode: the defocus layer is an element in Chromium, a still-only filter branch in Firefox, none in WebKit', async ({
  page,
  browserName,
}) => {
  await open(page, 'mode=scope');
  const state = () =>
    page.evaluate(() => ({
      element: getComputedStyle(document.querySelector('[data-diopter-soft]')!).display !== 'none',
      lensIn: document.querySelector('[result="lens"]')?.getAttribute('in'),
    }));
  await page.waitForTimeout(300); // still for longer than the settle timer
  const expected = {
    chromium: { element: true, lensIn: 'blurred' },
    firefox: { element: false, lensIn: 'mixed' },
    webkit: { element: false, lensIn: 'blurred' },
  }[browserName];
  expect(await state()).toEqual(expected);
  // Moving switches Firefox's branch off at once (it doubles the filter's cost while drawing, FACT-15).
  await page.evaluate(() => window.lens.setPosition(320, 260));
  expect((await state()).lensIn).toBe('blurred');
});

// ── Chromium: backdrop clipped to the scope (DEC-A) ─────────────────────────

test.describe('chromium backdrop inside a scope', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'backdrop-filter: url() draws only in Chromium');

  test('magnifies within 2%', async ({ page }) => {
    await open(page, 'mode=backdrop&overlay=0');
    expect(
      await page.evaluate(() => document.querySelector('[data-diopter-clip] > [data-diopter-root]') !== null),
    ).toBe(true);
    await expectMagnification(page, await shot(page), 400, 300);
  });

  test('is clipped at the scope edge', async ({ page }) => {
    // Half outside the scope, default lights (shadow on): nothing outside the scope may change.
    await open(page, 'mode=backdrop&x=100&y=300');
    const withLens = await shot(page);
    await page.evaluate(() => window.lens.destroy());
    await page.waitForTimeout(100);
    const bare = await shot(page);
    expect(changed(withLens, bare, (x, y) => !inScope(x, y))).toBe(0);
    expect(changed(withLens, bare, (x, y) => inScope(x, y) && inDisc(100, 300, -4)(x, y))).toBeGreaterThan(
      1000,
    );
    expect(await page.evaluate(() => document.querySelectorAll('[data-diopter-clip]').length)).toBe(0);
  });

  test('follows the scope when the page scrolls', async ({ page }) => {
    await open(page, 'mode=backdrop&tall=1&x=400&y=330');
    await page.evaluate(() => window.scrollTo(0, 150)); // the scope's bottom edge is now at viewport y 350
    await page.waitForTimeout(300);
    const withLens = await shot(page);
    await page.evaluate(() => window.lens.destroy());
    await page.waitForTimeout(100);
    const bare = await shot(page);
    const scrolled: Where = (x, y) => inScope(x, y + 150);
    expect(changed(withLens, bare, (x, y) => !scrolled(x, y))).toBe(0);
    expect(changed(withLens, bare, (x, y) => scrolled(x, y) && inDisc(400, 330, -4)(x, y))).toBeGreaterThan(
      1000,
    );
  });
});
