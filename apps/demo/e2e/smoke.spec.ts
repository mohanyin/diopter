import { expect, type Page, test } from '@playwright/test';

/**
 * Playground smoke (04-demo §9) against the production build, under the deployment's CSP. Headless Firefox and
 * WebKit draw no backdrop-filter, but they do run scope mode (FACT-10), which is what they get here.
 */

// `window.__diopterDemo` is declared by src/playground/Lens.tsx.
declare global {
  interface Window {
    __cspViolations: string[];
  }
}

/** Records console errors, page errors and CSP violations. */
async function watch(page: Page): Promise<() => Promise<string[]>> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      window.__cspViolations.push(`${e.effectiveDirective} ${e.blockedURI}`),
    );
  });
  return async () => [
    ...errors,
    ...(await page.evaluate(() => window.__cspViolations)).map((v) => `csp: ${v}`),
  ];
}

const expectedMode = (browser: string) => (browser === 'chromium' ? 'backdrop' : 'scope');

async function lensMounted(page: Page) {
  await expect(page.locator('[data-diopter-root]')).toHaveCount(1);
  await expect
    .poll(async () => (await page.locator('[data-diopter-lens]').boundingBox())?.width ?? 0)
    .toBeGreaterThan(0);
}

const shared = (page: Page) => new URL(page.url()).searchParams.get('s');

/** Opens one of the sidebar's tabs (Parameters, Debug, Code). */
const openSidebar = (page: Page, name: 'Parameters' | 'Debug' | 'Code') =>
  page.getByRole('tablist', { name: 'Sidebar' }).getByRole('tab', { name }).click();

test('the playground loads under the CSP and mounts the lens in the expected mode', async ({
  page,
  browserName,
}) => {
  const problems = await watch(page);
  const response = await page.goto('/');
  expect(response?.headers()['content-security-policy']).toContain("img-src 'self' blob:");
  await lensMounted(page);
  await openSidebar(page, 'Debug');
  await expect(page.getByTestId('support')).toHaveAttribute('data-mode', expectedMode(browserName));
  const box = await page.locator('[data-diopter-lens]').boundingBox();
  const stage = await page.getByTestId('stage').boundingBox();
  // Starts centred on the stage.
  expect(Math.abs(box!.x + box!.width / 2 - (stage!.x + stage!.width / 2))).toBeLessThanOrEqual(2);
  // Give the fine maps (worker or main-thread fallback) time to run, then check nothing was blocked.
  await page.waitForTimeout(1000);
  expect(await problems()).toEqual([]);
});

test('a slider changes the optics and the URL', async ({ page }) => {
  await page.goto('/');
  await lensMounted(page);
  const magnification = page.getByTestId('magnification');
  const before = await magnification.textContent();
  const presetHeight = (
    (await page.evaluate(() => window.__diopterDemo?.resolved())) as { placement: { heightMm: number } }
  ).placement.heightMm;
  const slider = page.getByRole('slider', { name: 'Height above the page' });
  await slider.focus();
  for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowLeft');
  await expect(magnification).not.toHaveText(before ?? '');
  await expect.poll(() => shared(page)).not.toBeNull();
  const input = (await page.evaluate(() => window.__diopterDemo?.input())) as {
    placement?: { height?: number };
  };
  expect(input.placement?.height).toBeLessThan(presetHeight);
  await expect(page.getByTestId('preset')).toHaveValue('__custom');
  await expect(page.getByTestId('preset').locator('option:checked')).toHaveText(
    'Custom (from Reading glass)',
  );
});

test('a URL round trip restores identical resolved params', async ({ page, context }) => {
  await page.goto('/?preset=fresnel-sheet');
  await lensMounted(page);
  const controls = page.getByRole('tabpanel', { name: 'Parameters' });
  await controls.getByLabel('Material', { exact: true }).selectOption('sf11');
  await controls.getByRole('spinbutton', { name: 'Refractive index (n_d)' }).fill('1.7');
  await controls.getByRole('spinbutton', { name: 'Diameter' }).fill('72');
  await controls.getByLabel('Edge profile').selectOption('bevel');
  await controls.getByRole('button', { name: 'Add positional' }).click();
  await controls.getByLabel('Quality').selectOption('medium');
  await page.getByRole('tab', { name: 'Grid' }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('tab')).toBe('grid');
  await page.waitForTimeout(400); // the URL write is debounced 300 ms
  const resolved = await page.evaluate(() => window.__diopterDemo?.resolved());

  const other = await context.newPage();
  await other.goto(page.url());
  await lensMounted(other);
  expect(await other.evaluate(() => window.__diopterDemo?.resolved())).toEqual(resolved);
  await expect(other.getByRole('tab', { name: 'Grid' })).toHaveAttribute('aria-selected', 'true');
  await expect(other.getByTestId('link-notices')).toHaveCount(0);
  await expect(other.getByTestId('preset').locator('option:checked')).toHaveText(
    'Custom (from Fresnel sheet)',
  );
});

test('a link with bad values lists what was adjusted', async ({ page }) => {
  const payload = Buffer.from(
    JSON.stringify({ o: { material: { ior: 9 }, geometry: { diameter: 'huge' } } }),
  ).toString('base64url');
  await page.goto(`/?preset=reading-glass&s=${payload}`);
  const notice = page.getByTestId('link-notices');
  await expect(notice).toContainText('material.ior: 9 clamped to 3');
  await expect(notice).toContainText('geometry.diameter');
  await notice.getByRole('button', { name: 'Dismiss' }).click();
  await expect(notice).toHaveCount(0);
});

test('the lens stays on: Esc does nothing, and switching sidebar tabs keeps it', async ({ page }) => {
  await page.goto('/');
  await lensMounted(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-diopter-root]')).toHaveCount(1);
  for (const name of ['Debug', 'Code', 'Parameters'] as const) {
    await openSidebar(page, name);
    await expect(page.locator('[data-diopter-root]')).toHaveCount(1);
  }
});

test('code tab: scoped React by default, Chromium-only and vanilla on request', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('spinbutton', { name: 'Height above the page' }).fill('40');
  await openSidebar(page, 'Code');
  const snippet = page.getByTestId('snippet');
  await expect(snippet).toContainText('<MagnifierScope>');
  await expect(snippet).toContainText('<Magnifier preset="reading-glass" placement={{ height: 40 }} />');
  await page.getByLabel('Chromium only').check();
  await expect(snippet).not.toContainText('MagnifierScope');
  await page.getByTestId('flavor-vanilla').check();
  await expect(snippet).toContainText(
    "createMagnifier({\n  preset: 'reading-glass',\n  placement: { height: 40 },",
  );
});

test('presets: picking one clears the overrides, including the liquid-glass preset', async ({ page }) => {
  await page.goto('/?preset=reading-glass');
  await page.getByRole('spinbutton', { name: 'Height above the page' }).fill('20');
  await expect(page.getByTestId('preset')).toHaveValue('__custom');
  await page.getByTestId('preset').selectOption('liquid-glass');
  await expect(page.getByTestId('preset')).toHaveValue('liquid-glass');
  await expect.poll(() => new URL(page.url()).search).toBe('?preset=liquid-glass');
  await lensMounted(page);
});

test.describe('fallback toggles', () => {
  test('Chromium can show scope mode, Firefox can opt into mirror mode', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'WebKit has scope mode only');
    await page.goto('/');
    await lensMounted(page);
    await openSidebar(page, 'Debug');
    const support = page.getByTestId('support');
    if (browserName === 'chromium') {
      await page.getByLabel('Show the Firefox/Safari fallback').check();
      await expect(support).toHaveAttribute('data-mode', 'scope');
    } else {
      await page.getByLabel(/Mirror mode/).check();
      await expect(support).toHaveAttribute('data-mode', 'mirror');
    }
    await lensMounted(page);
  });
});

test.describe('video', () => {
  test('plays only while its tab is shown', async ({ page }) => {
    await page.goto('/?tab=video');
    const video = page.getByTestId('stage-video');
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => !v.paused)).toBe(true);
    await page.getByRole('tab', { name: 'Grid' }).click();
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  });

  test.describe('with reduced motion', () => {
    test.use({ reducedMotion: 'reduce' });
    test("doesn't autoplay", async ({ page }) => {
      await page.goto('/?tab=video');
      await lensMounted(page);
      await page.waitForTimeout(1000);
      expect(await page.getByTestId('stage-video').evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
      await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
    });
  });
});

test('docs pages render', async ({ page }) => {
  const problems = await watch(page);
  for (const [path, title] of [
    ['/docs', 'Getting started'],
    ['/docs/browsers', 'Browser support'],
    ['/docs/troubleshooting', 'Troubleshooting'],
  ] as const) {
    await page.goto(path);
    await expect(page.locator('h1')).toHaveText(title);
  }
  await page.goto('/docs/nope');
  await expect(page.locator('h1')).toHaveText('Page not found');
  await page.goto('/nope');
  await expect(page.locator('h1')).toHaveText('Page not found');
  expect(await problems()).toEqual([]);
});
