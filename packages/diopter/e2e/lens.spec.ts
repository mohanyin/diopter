import { expect, type Page, test } from '@playwright/test';
import { decodePng } from '../test/util/png-decode';

// M2 render tests (02-core §9) on the calibration page: 1 px black lines every 8 CSS px.
declare global {
  interface Window {
    lens: import('../src/index').MagnifierInstance;
    __liveUrls(): number;
    __urlsCreated: number;
    __windowListeners(): number;
    createMagnifier: typeof import('../src/index').createMagnifier;
  }
}

const DPR = 2;
test.use({ deviceScaleFactor: DPR });

async function open(page: Page, query = '') {
  await page.goto(`/lens.html?x=400&y=300&${query}`);
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1');
  // Let the fine maps (two-pass) settle and swap in.
  await page.waitForFunction(() => window.lens.status.precision === 'two-pass', null, { timeout: 5000 });
  await page.waitForTimeout(100);
}

/**
 * Full-viewport screenshot. Clipped screenshots (`clip`) capture without backdrop-filter in Chromium, so
 * always grab the whole viewport and crop in code.
 */
async function viewport(page: Page) {
  return decodePng(await page.screenshot());
}

/** Centres (CSS px from x0) of dark runs along a row of a screenshot. */
async function darkRuns(page: Page, y: number, x0: number, x1: number) {
  const png = await viewport(page);
  const runs: number[] = [];
  let s = -1;
  for (let x = x0 * DPR; x < x1 * DPR; x++) {
    const dark = png.at(x, y * DPR)[1] < 128;
    if (dark && s < 0) s = x;
    if (!dark && s >= 0) {
      runs.push((s + x - 1) / 2 / DPR - x0);
      s = -1;
    }
  }
  return runs;
}

test('magnification matches the paraxial optics within 2%', async ({ page }) => {
  await open(page, 'overlay=0'); // reflections would wash out the calibration lines
  const m = await page.evaluate(() => window.lens.optics.magnification);
  const runs = await darkRuns(page, 290, 340, 460);
  const centre = 60;
  const near = runs.filter((x) => Math.abs(x - centre) < 45);
  const gaps = near.slice(1).map((x, i) => x - near[i]!);
  const mid = gaps.slice(Math.floor(gaps.length / 2) - 1, Math.floor(gaps.length / 2) + 1);
  const measured = mid.reduce((a, b) => a + b, 0) / mid.length / 8;
  expect(Math.abs(measured - m) / m).toBeLessThan(0.02);
});

test('nothing leaks outside the lens, and a moved lens leaves nothing behind', async ({ page }) => {
  await open(page, 'env=none');
  // Reference: the bare page in the same area, with the lens moved far away.
  const area = { x: 150, y: 50, width: 500, height: 500 };
  const withLens = await viewport(page);
  await page.evaluate(() => window.lens.setPosition(-1000, -1000));
  await page.waitForTimeout(100);
  const bare = await viewport(page);
  const diameterPx = 63 * (96 / 25.4);
  let leaked = 0;
  let behind = 0;
  let inside = 0;
  for (let y = area.y * DPR; y < (area.y + area.height) * DPR; y += 2) {
    for (let x = area.x * DPR; x < (area.x + area.width) * DPR; x += 2) {
      const dx = x / DPR - 400;
      const dy = y / DPR - 300;
      const outside = Math.hypot(dx, dy) > diameterPx / 2 + 2;
      const a = withLens.at(x, y);
      const b = bare.at(x, y);
      if (outside && Math.abs(a[1] - b[1]) > 2) leaked++;
      if (!outside && Math.abs(a[1] - b[1]) > 2) inside++;
      // The bare page must be exactly the line pattern: no residue of the lens.
      const lineX = Math.floor(x / DPR) % 8 === 0;
      if (!lineX && b[1] < 250) behind++;
    }
  }
  expect(inside).toBeGreaterThan(1000); // the lens really drew
  expect(leaked).toBe(0);
  expect(behind).toBe(0);
});

test('setPosition never starts a map job', async ({ page }) => {
  await open(page);
  const before = await page.evaluate(() => window.__urlsCreated);
  await page.evaluate(async () => {
    for (let i = 0; i < 60; i++) {
      window.lens.setPosition(200 + i * 6, 200 + i * 3);
      await new Promise(requestAnimationFrame);
    }
  });
  await page.waitForTimeout(400); // longer than the settle timer
  const after = await page.evaluate(() => window.__urlsCreated);
  expect(after).toBe(before);
});

test('the defocus layer is a masked backdrop blur that stays on while the lens moves', async ({ page }) => {
  await open(page);
  const state = () =>
    page.evaluate(() => {
      const soft = document.querySelector<HTMLElement>('[data-diopter-soft]')!;
      const cs = getComputedStyle(soft);
      return {
        shown: cs.display !== 'none',
        blur: cs.backdropFilter,
        mask: soft.style.getPropertyValue('mask-image').startsWith('url("blob:'),
        // The filter itself never grows a second reader of the refraction (FACT-15).
        lensIn: document.querySelector('[result="lens"]')?.getAttribute('in'),
      };
    });
  const still = { shown: true, blur: 'blur(3px)', mask: true, lensIn: 'blurred' };
  expect(await state()).toEqual(still);
  const during = await page.evaluate(async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 20; i++) {
      window.lens.setPosition(300 + i * 6, 250 + i * 3);
      await new Promise(requestAnimationFrame);
      const soft = document.querySelector<HTMLElement>('[data-diopter-soft]')!;
      seen.add(getComputedStyle(soft).display);
    }
    return [...seen];
  });
  expect(during).toEqual(['block']);
  await page.waitForTimeout(300); // past the settle timer: nothing switches
  expect(await state()).toEqual(still);

  // Low quality has no defocus layer.
  await page.evaluate(() => window.lens.update({ preset: 'reading-glass', rendering: { quality: 'low' } }));
  await expect.poll(async () => (await state()).shown).toBe(false);
});

test('destroy removes every node, listener and object URL', async ({ page }) => {
  await open(page);
  const counts = await page.evaluate(async () => {
    window.lens.destroy();
    const listenersBefore = window.__windowListeners();
    const lens = window.createMagnifier({ interaction: 'follow', rendering: { mode: 'backdrop' } });
    await new Promise((r) => setTimeout(r, 1500)); // maps + fine maps
    lens.destroy();
    return {
      listenersDelta: window.__windowListeners() - listenersBefore,
      roots: document.querySelectorAll('[data-diopter-root]').length,
      filters: document.querySelectorAll('filter').length,
      urls: window.__liveUrls(),
    };
  });
  expect(counts).toEqual({ listenersDelta: 0, roots: 0, filters: 0, urls: 0 });
});

test('fine maps are solved in a worker, which destroy stops', async ({ page }) => {
  const created = page.waitForEvent('worker');
  await open(page);
  const worker = await created;
  expect(worker.url()).toMatch(/fine-worker/);
  const closed = new Promise<void>((resolve) => worker.on('close', () => resolve()));
  await page.evaluate(() => window.lens.destroy());
  await closed;
});

test('follow mode tracks the pointer; drag mode moves by the drag delta', async ({ page }) => {
  await page.goto('/lens.html?x=400&y=300&interaction=follow');
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1');
  await page.mouse.move(250, 200);
  await expect.poll(() => page.evaluate(() => window.lens.position)).toEqual({ x: 250, y: 200 });

  await page.goto('/lens.html?x=400&y=300&interaction=drag');
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1');
  await page.mouse.move(420, 310);
  await page.mouse.down();
  await page.mouse.move(480, 350, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.lens.position)).toEqual({ x: 460, y: 340 });
  // Keyboard: the drag target is focusable and arrow keys nudge it.
  await page.focus('[data-diopter-drag]');
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => page.evaluate(() => window.lens.position)).toEqual({ x: 452, y: 340 });
});
