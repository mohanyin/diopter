import { expect, type Page, test } from '@playwright/test';

/**
 * Packed-tarball smoke (03-react §5 "Bundlers"), run by scripts/packed-fixtures.mjs against each fixture's
 * production build. Checks the package as an app installs it: exports, "use client", the shared core chunk.
 */
async function centre(page: Page, selector: string) {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`${selector} has no box`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Within 1 CSS px: the lens snaps to device pixels. */
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1);

async function mounted(page: Page) {
  await expect(page.locator('[data-diopter-root]')).toHaveCount(1);
  // The lens box gets its size once the first maps are built.
  await expect
    .poll(async () => (await page.locator('[data-diopter-lens]').boundingBox())?.width ?? 0)
    .toBeGreaterThan(0);
}

test('mounts one lens with the children frame in its slot', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  await mounted(page);
  await expect(page.locator('[data-diopter-slot] .frame')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("the app's bundler shipped the fine-map worker, and it runs", async ({ page }) => {
  const worker = page.waitForEvent('worker', { timeout: 10_000 });
  await page.goto('/');
  await mounted(page);
  const w = await worker;
  const failed: string[] = [];
  page.on('requestfailed', (r) => failed.push(r.url()));
  // A worker that failed to load would have fired its error event; give the job time to come back.
  await page.waitForTimeout(500);
  expect(failed.filter((u) => u.includes('worker'))).toEqual([]);
  expect(w.url()).toMatch(/worker/);
});

test('follow: the lens and its frame track the pointer', async ({ page }) => {
  await page.goto('/');
  await mounted(page);
  for (const p of [
    { x: 420, y: 300 },
    { x: 600, y: 380 },
  ]) {
    await page.mouse.move(p.x, p.y, { steps: 4 });
    await expect
      .poll(async () => Math.abs((await centre(page, '[data-diopter-lens]')).x - p.x))
      .toBeLessThanOrEqual(1);
    const lens = await centre(page, '[data-diopter-lens]');
    const frame = await centre(page, '[data-diopter-slot] .frame');
    near(lens.y, p.y);
    near(frame.x, lens.x);
    near(frame.y, lens.y);
  }
});

test('drag: grabbing the lens moves it by the drag distance', async ({ page }) => {
  await page.goto('/drag');
  await mounted(page);
  const start = await centre(page, '[data-diopter-lens]');
  await page.mouse.move(start.x + 10, start.y + 10);
  await page.mouse.down();
  await page.mouse.move(start.x + 130, start.y + 70, { steps: 6 });
  await page.mouse.up();
  const end = await centre(page, '[data-diopter-lens]');
  near(end.x - start.x, 120);
  near(end.y - start.y, 60);
  const frame = await centre(page, '[data-diopter-slot] .frame');
  near(frame.x, end.x);
  near(frame.y, end.y);
});
