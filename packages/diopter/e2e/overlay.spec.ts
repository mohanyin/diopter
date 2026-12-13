import { expect, type Page, test } from '@playwright/test';
import { type DecodedPng, decodePng } from '../test/util/png-decode';

// M5 render tests for the WebGL reflection overlay (02-core §6.5), Chromium only (backdrop mode).
declare global {
  interface Window {
    lens: import('../src/index').MagnifierInstance;
  }
}

const DPR = 2;
const CX = 400;
const CY = 300;
/** Reading glass radius, CSS px. */
const R = (63 / 2) * (96 / 25.4);

test.use({ deviceScaleFactor: DPR });
test.skip(({ browserName }) => browserName !== 'chromium', 'backdrop-filter refraction is Chromium-only');

const renders = (page: Page) =>
  page.evaluate(() =>
    Number(document.querySelector('[data-diopter-overlay]')?.getAttribute('data-diopter-renders') ?? 0),
  );

async function open(page: Page, query = '') {
  await page.goto(`/lens.html?x=${CX}&y=${CY}&${query}`);
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1');
  await page.waitForFunction(() => window.lens.status.precision === 'two-pass', null, { timeout: 5000 });
  if (!query.includes('overlay=0')) await expect.poll(() => renders(page)).toBeGreaterThan(0);
  await page.waitForTimeout(100);
}

/** Full-viewport screenshot: clipped screenshots capture without backdrop-filter in Chromium. */
async function viewport(page: Page): Promise<DecodedPng> {
  return decodePng(await page.screenshot());
}

const luma = (p: [number, number, number, number]) => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];

test('the overlay brightens the rim and leaves every pixel outside the disc unchanged', async ({ page }) => {
  await open(page, 'overlay=0');
  const bare = await viewport(page);
  expect(await page.locator('[data-diopter-overlay]').count()).toBe(0);
  await open(page);
  const lit = await viewport(page);
  expect(await page.evaluate(() => window.lens.status.overlay)).toBe(true);

  let rimLit = 0;
  let rimBare = 0;
  let rimN = 0;
  let outsideDiffs = 0;
  for (let y = 0; y < lit.height; y++) {
    for (let x = 0; x < lit.width; x++) {
      const r = Math.hypot((x + 0.5) / DPR - CX, (y + 0.5) / DPR - CY);
      const a = lit.at(x, y);
      const b = bare.at(x, y);
      if (r > R + 1) {
        if (a[0] !== b[0] || a[1] !== b[1] || a[2] !== b[2]) outsideDiffs++;
      } else if (r > R - 6 && r < R - 0.5) {
        rimLit += luma(a);
        rimBare += luma(b);
        rimN++;
      }
    }
  }
  // Screen with black is the identity, and the canvas is black outside the disc.
  expect(outsideDiffs).toBe(0);
  expect(rimLit / rimN).toBeGreaterThan(rimBare / rimN + 4);
});

test('the overlay box sits inside the lens box, on the same centre', async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.lens.setPosition(333.3, 271.7));
  const [canvas, lens] = await page.evaluate(() =>
    ['[data-diopter-overlay]', '[data-diopter-lens]'].map((s) =>
      document.querySelector(s)!.getBoundingClientRect().toJSON(),
    ),
  );
  expect(canvas.left).toBeGreaterThanOrEqual(lens.left);
  expect(canvas.top).toBeGreaterThanOrEqual(lens.top);
  expect(canvas.right).toBeLessThanOrEqual(lens.right);
  expect(canvas.bottom).toBeLessThanOrEqual(lens.bottom);
  expect(canvas.left + canvas.width / 2).toBeCloseTo(lens.left + lens.width / 2, 5);
  expect(canvas.top + canvas.height / 2).toBeCloseTo(lens.top + lens.height / 2, 5);
  expect(canvas.width).toBeGreaterThanOrEqual(2 * R);
  expect(canvas.width).toBeLessThan(2 * R + 1);
});

test('moving the lens with directional lights never re-renders the overlay', async ({ page }) => {
  await open(page);
  const before = await renders(page);
  await page.evaluate(async () => {
    for (let i = 0; i < 30; i++) {
      window.lens.setPosition(300 + i * 5, 250 + i * 3);
      await new Promise(requestAnimationFrame);
    }
  });
  await page.waitForTimeout(300); // longer than the settle timer
  expect(await renders(page)).toBe(before);
});

test('a positional light re-renders on every move, at full quality, with no catch-up render after', async ({
  page,
}) => {
  await open(page, 'light=positional');
  await page.waitForTimeout(250);
  const before = await renders(page);
  await page.evaluate(async () => {
    for (let i = 0; i < 20; i++) {
      window.lens.setPosition(300 + i * 5, 250 + i * 3);
      await new Promise(requestAnimationFrame);
    }
    await new Promise(requestAnimationFrame);
  });
  const during = await renders(page);
  expect(during - before).toBeGreaterThanOrEqual(15);
  // Every move already drew the full-quality look, so stopping changes nothing.
  await page.waitForTimeout(400);
  expect(await renders(page)).toBe(during);
});

test('recovers from a lost context, and destroy removes the canvas', async ({ page }) => {
  await open(page);
  const before = await renders(page);
  await page.evaluate(async () => {
    const c = document.querySelector('canvas[data-diopter-overlay]') as HTMLCanvasElement;
    const ext = c.getContext('webgl2')!.getExtension('WEBGL_lose_context')!;
    ext.loseContext();
    await new Promise((r) => setTimeout(r, 50));
    ext.restoreContext();
  });
  await expect.poll(() => renders(page)).toBeGreaterThan(before);
  await page.evaluate(() => window.lens.destroy());
  expect(await page.locator('[data-diopter-overlay]').count()).toBe(0);
});
