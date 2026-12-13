import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

/**
 * By-eye screenshots for QA (QA.md), not assertions: `SHOTS=<dir> pnpm e2e --project=chromium e2e/screenshots.spec.ts`.
 * Full-viewport shots only: Chromium drops backdrop-filter from clipped or element screenshots (FACT-10).
 */
const dir = process.env.SHOTS;

const CASES: { name: string; query: string; at?: { x: number; y: number } }[] = [
  { name: 'reading-glass-text', query: '?preset=reading-glass', at: { x: 420, y: 420 } },
  { name: 'jewelers-loupe-grid', query: '?preset=jewelers-loupe&tab=grid', at: { x: 560, y: 300 } },
  { name: 'plastic-magnifier-photo', query: '?preset=plastic-magnifier&tab=photo', at: { x: 300, y: 420 } },
  { name: 'fresnel-sheet-mixed', query: '?preset=fresnel-sheet&tab=mixed', at: { x: 520, y: 430 } },
  { name: 'water-droplet-text', query: '?preset=water-droplet', at: { x: 300, y: 560 } },
  { name: 'glass-marble-dark', query: '?preset=glass-marble&tab=dark', at: { x: 300, y: 330 } },
  { name: 'liquid-glass-photo', query: '?preset=liquid-glass&tab=photo', at: { x: 700, y: 400 } },
  { name: 'liquid-glass-text', query: '?preset=liquid-glass', at: { x: 330, y: 330 } },
  { name: 'reading-glass-video', query: '?preset=reading-glass&tab=video', at: { x: 470, y: 420 } },
];

test.describe('screenshots', () => {
  test.skip(!dir, 'set SHOTS=<dir> to write screenshots');

  for (const c of CASES) {
    test(c.name, async ({ page }, info) => {
      const out = join(dir!, info.project.name);
      mkdirSync(out, { recursive: true });
      await page.goto(`/${c.query}`);
      await expect(page.locator('[data-diopter-root]')).toHaveCount(1);
      if (c.at) await page.mouse.move(c.at.x, c.at.y, { steps: 3 });
      // Let the maps build (and the fine maps settle) before the shot.
      await expect
        .poll(async () => (await page.locator('[data-diopter-lens]').boundingBox())?.width ?? 0)
        .toBeGreaterThan(0);
      await page.waitForTimeout(1200);
      await page.screenshot({ path: join(out, `${c.name}.png`) });
    });
  }

  for (const tab of ['Debug', 'Code'] as const) {
    test(`sidebar-${tab.toLowerCase()}`, async ({ page }, info) => {
      const out = join(dir!, info.project.name);
      mkdirSync(out, { recursive: true });
      await page.goto('/?preset=reading-glass');
      await page.getByRole('spinbutton', { name: 'Height above the page' }).fill('40');
      await page.getByRole('tablist', { name: 'Sidebar' }).getByRole('tab', { name: tab }).click();
      await page.waitForTimeout(tab === 'Debug' ? 1500 : 300);
      await page.screenshot({ path: join(out, `sidebar-${tab.toLowerCase()}.png`) });
    });
  }

  test('docs', async ({ page }, info) => {
    const out = join(dir!, info.project.name);
    mkdirSync(out, { recursive: true });
    for (const path of ['/docs', '/docs/browsers', '/docs/troubleshooting']) {
      await page.goto(path);
      await expect(page.locator('h1')).toBeVisible();
      await page.screenshot({
        path: join(out, `docs${path.slice(5).replace(/\//g, '-') || '-index'}.png`),
        fullPage: true,
      });
    }
  });
});
