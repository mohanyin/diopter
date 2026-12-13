import { type PresetName, presets } from '@mohanyin/diopter';
import { expect, type Page, test } from '@playwright/test';

/**
 * Smoke for the M9 docs pages (DEMO-S4): /docs/api, /docs/presets and /docs/how-it-works render without errors,
 * and the presets page mounts its lenses lazily, keeps them on their cards and unmounts the ones off-screen.
 */

const NAMES = Object.keys(presets) as PresetName[];

/** Records page errors and console errors. */
function watch(page: Page): () => string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  return () => errors;
}

interface Offset {
  dx: number;
  dy: number;
}

interface Snapshot {
  /** Lenses on the page. */
  count: number;
  /** Per preset card: its lens state, and where each lens centred over its stage sits relative to the stage centre. */
  cards: Record<string, { state: string; lenses: Offset[] }>;
}

/** One consistent read of every lens and card (a single evaluate, so nothing scrolls in between). */
function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(() => {
    const lenses = [...document.querySelectorAll('[data-diopter-lens]')].map((e) => {
      const b = e.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    });
    const cards: Snapshot['cards'] = {};
    for (const card of document.querySelectorAll<HTMLElement>('[data-preset]')) {
      const s = card.querySelector('[role="img"]')!.getBoundingClientRect();
      const cx = s.left + s.width / 2;
      const cy = s.top + s.height / 2;
      cards[card.dataset.preset!] = {
        state: card.dataset.lens!,
        lenses: lenses
          .map((l) => ({ dx: l.x - cx, dy: l.y - cy }))
          .filter((o) => Math.abs(o.dx) <= s.width / 2 && Math.abs(o.dy) <= s.height / 2),
      };
    }
    return { count: lenses.length, cards };
  });
}

/** How far the lens over `name`'s card is from `want` (offset from the stage centre), px; Infinity if none is. */
async function miss(page: Page, name: string, want: Offset = { dx: 0, dy: 0 }): Promise<number> {
  const card = (await snapshot(page)).cards[name];
  const d = (card?.lenses ?? []).map((o) => Math.max(Math.abs(o.dx - want.dx), Math.abs(o.dy - want.dy)));
  return d.length ? Math.min(...d) : Number.POSITIVE_INFINITY;
}

test('the API reference renders the generated parameter tables', async ({ page }) => {
  const problems = watch(page);
  await page.goto('/docs/api');
  await expect(page.locator('h1')).toHaveText('API reference');
  for (const path of [
    'material.ior',
    'wear.scratches',
    'geometry.edge',
    'placement.height',
    'environment.room.ceiling',
    'rendering.quality',
    'rendering.layers.refraction',
  ]) {
    await expect(page.locator(`tr[data-path="${path}"]`)).toHaveCount(1);
  }
  await expect(page.locator('tr[data-path="geometry.diameter"]')).toContainText('63 mm');
  await expect(page.getByRole('heading', { name: /@mohanyin\/diopter\/debug/ })).toBeVisible();
  expect(problems()).toEqual([]);
});

test('how it works renders', async ({ page }) => {
  const problems = watch(page);
  await page.goto('/docs/how-it-works');
  await expect(page.locator('h1')).toHaveText('How it works');
  expect(problems()).toEqual([]);
});

test('the presets page mounts lenses near the viewport only, centred on their cards', async ({ page }) => {
  const problems = watch(page);
  await page.goto('/docs/presets');
  await expect(page.locator('h1')).toHaveText('Presets');
  await expect(page.locator('[data-preset]')).toHaveCount(NAMES.length);

  const first = page.locator(`[data-preset="${NAMES[0]}"]`);
  await expect(first).toHaveAttribute('data-lens', /mounted|ready/);
  await expect.poll(() => page.locator('[data-diopter-root]').count()).toBeGreaterThan(0);

  for (const name of NAMES) {
    const card = page.locator(`[data-preset="${name}"]`);
    await card.scrollIntoViewIfNeeded();
    await expect(card).toHaveAttribute('data-lens', /mounted|ready/);
    await expect
      .poll(() => miss(page, name), { message: `${name}: lens centred on its card` })
      .toBeLessThanOrEqual(2);
  }

  // At the bottom of the page, the first cards' lenses are gone again, and every live lens sits on its own card.
  await expect(first).toHaveAttribute('data-lens', 'idle');
  const snap = await snapshot(page);
  const live = Object.values(snap.cards).filter((c) => c.state !== 'idle');
  expect(live.length).toBeGreaterThan(0);
  expect(live.length).toBeLessThan(NAMES.length);
  expect(snap.count).toBe(live.length);
  for (const c of live) expect(c.lenses).toHaveLength(1);
  await page.waitForTimeout(500);
  expect(problems()).toEqual([]);
});

test('a preset lens can be dragged, and stays put on its card while the page scrolls', async ({ page }) => {
  const problems = watch(page);
  await page.goto('/docs/presets');
  const card = page.locator('[data-preset="jewelers-loupe"]');
  await card.scrollIntoViewIfNeeded();
  await expect(card).toHaveAttribute('data-lens', /mounted|ready/);
  await expect.poll(() => miss(page, 'jewelers-loupe')).toBeLessThanOrEqual(2);

  const stage = card.getByRole('img');
  const box = (await stage.boundingBox())!;
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 40, start.y + 25, { steps: 5 });
  await page.mouse.up();
  const dragged = { dx: 40, dy: 25 };
  await expect.poll(() => miss(page, 'jewelers-loupe', dragged)).toBeLessThanOrEqual(2);

  await page.mouse.wheel(0, 120);
  await expect.poll(async () => (await stage.boundingBox())!.y).toBeLessThan(box.y - 60);
  await expect.poll(() => miss(page, 'jewelers-loupe', dragged)).toBeLessThanOrEqual(2);
  expect(problems()).toEqual([]);
});
