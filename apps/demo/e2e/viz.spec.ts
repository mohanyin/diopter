import { expect, type Locator, type Page, test } from '@playwright/test';

/**
 * The playground tools (DEMO-S1…S3) and /docs/how-it-works: the sidebar tabs, the Layers panel, the map viewers,
 * the FPS meter, the ray diagram and the light editor. `window.__diopterDemo` is declared by
 * src/playground/Lens.tsx.
 */

async function lensMounted(page: Page) {
  await expect(page.locator('[data-diopter-root]')).toHaveCount(1);
  await expect
    .poll(async () => (await page.locator('[data-diopter-lens]').boundingBox())?.width ?? 0)
    .toBeGreaterThan(0);
}

/** Records console errors and page errors. */
function watch(page: Page): () => string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  return () => errors;
}

/** Opens one of the sidebar's tabs (Parameters, Debug, Code). */
const openSidebar = (page: Page, name: 'Parameters' | 'Debug' | 'Code') =>
  page.getByRole('tablist', { name: 'Sidebar' }).getByRole('tab', { name }).click();

const parameters = (page: Page) => page.getByRole('tabpanel', { name: 'Parameters' });

const input = (page: Page) =>
  page.evaluate(() => window.__diopterDemo?.input()) as Promise<{
    rendering?: { layers?: Record<string, boolean> };
    environment?: { lights?: Record<string, unknown>[] };
    placement?: { height?: number };
  }>;

interface DirectionalLight {
  azimuthDeg: number;
  elevationDeg: number;
}

const firstLight = async (page: Page): Promise<DirectionalLight> =>
  ((await input(page)).environment?.lights?.[0] ?? {
    azimuthDeg: Number.NaN,
    elevationDeg: Number.NaN,
  }) as unknown as DirectionalLight;

/**
 * The lens's DOM without map URLs (they change whenever an image is rebuilt) or generated filter ids (WebKit's scope
 * mode swaps the filter's id to make the engine pick up a change).
 */
const lensDom = (page: Page) =>
  page.locator('[data-diopter-root]').evaluate((el) =>
    el.innerHTML
      .replace(/(xlink:)?href="[^"]*"/g, '')
      .replace(/blob:[^"' )]+/g, '')
      .replace(/diopter-[\w-]+/g, 'diopter-id'),
  );

/** Distinct RGBA values in a canvas (a blank one has one). */
const canvasColours = (canvas: Locator) =>
  canvas.evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')?.getImageData(0, 0, c.width, c.height).data;
    if (!d) return 0;
    const seen = new Set<number>();
    for (let i = 0; i < d.length; i += 16)
      seen.add((d[i]! << 24) | (d[i + 1]! << 16) | (d[i + 2]! << 8) | d[i + 3]!);
    return seen.size;
  });

test.describe('Debug tab', () => {
  test('layer toggles reach the lens, change it, and travel in the URL', async ({ page }) => {
    const errors = watch(page);
    await page.goto('/');
    await lensMounted(page);
    await openSidebar(page, 'Debug');
    const panel = page.getByTestId('layers-panel');
    await expect(panel).toBeVisible();
    await page.waitForTimeout(600); // let the first maps (and the settle timer) finish
    const before = await lensDom(page);

    await panel.getByRole('button', { name: 'Reflections only' }).click();
    await expect(panel.getByRole('button', { name: 'Reflections only' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByTestId('layer-refraction')).not.toBeChecked();
    expect((await input(page)).rendering?.layers).toEqual({ refraction: false, shadow: false });
    await expect.poll(() => lensDom(page)).not.toBe(before);
    await expect.poll(() => new URL(page.url()).searchParams.get('s')).not.toBeNull();

    // One layer back on, from its checkbox.
    await page.getByTestId('layer-shadow').check();
    expect((await input(page)).rendering?.layers).toEqual({ refraction: false });

    // A shared link restores the debug view.
    await page.waitForTimeout(400);
    const other = await page.context().newPage();
    await other.goto(page.url());
    await lensMounted(other);
    expect((await input(other)).rendering?.layers).toEqual({ refraction: false });
    await other.close();

    // Debug views don't fork the preset.
    await openSidebar(page, 'Parameters');
    await expect(page.getByTestId('preset')).toHaveValue('reading-glass');

    await openSidebar(page, 'Debug');
    await panel.getByRole('button', { name: 'All layers' }).click();
    expect((await input(page)).rendering).toBeUndefined();
    await expect.poll(() => lensDom(page)).toBe(before);
    expect(errors()).toEqual([]);
  });

  test('map viewers draw non-blank images and follow the params', async ({ page }) => {
    await page.goto('/');
    await openSidebar(page, 'Debug');
    const viewers = page.getByTestId('map-viewers');
    await expect(viewers).toHaveAttribute('data-ready', 'true');
    for (const kind of ['displacement', 'thickness', 'normals', 'transmission']) {
      const canvas = page.getByTestId(`map-${kind}`);
      await expect(canvas).toHaveAttribute('data-drawn', 'true');
      expect(await canvasColours(canvas), kind).toBeGreaterThan(8);
    }
    await expect(viewers).toContainText(/Thickness\s*0 – [\d.]+ mm/);
    const caption = await viewers.locator('figcaption').nth(1).textContent();
    await openSidebar(page, 'Parameters');
    await page.getByRole('spinbutton', { name: 'Diameter' }).fill('30');
    await openSidebar(page, 'Debug');
    await expect(viewers).toHaveAttribute('data-ready', 'true');
    await expect(viewers.locator('figcaption').nth(1)).not.toHaveText(caption ?? '');
  });

  test('the FPS meter runs', async ({ page }) => {
    await page.goto('/');
    await openSidebar(page, 'Debug');
    const meter = page.getByTestId('fps-meter');
    await expect.poll(async () => Number(await meter.getAttribute('data-frames'))).toBeGreaterThan(10);
    const p50 = Number(await meter.getAttribute('data-p50'));
    const p95 = Number(await meter.getAttribute('data-p95'));
    expect(p50).toBeGreaterThan(0);
    expect(p95).toBeGreaterThanOrEqual(p50);
    expect(Number(await meter.getAttribute('data-long'))).toBeGreaterThanOrEqual(0);
    await expect(meter).toHaveAttribute('aria-label', /median [\d.]+ ms/);
    // Leaving the tab unmounts it (no rAF loop left running).
    await openSidebar(page, 'Code');
    await expect(meter).toHaveCount(0);
  });

  test('switching sidebar tabs does not remount the stage', async ({ page }) => {
    await page.goto('/');
    await lensMounted(page);
    await page.getByTestId('stage').evaluate((el) => {
      (el as HTMLElement & { __marker?: number }).__marker = 42;
    });
    await openSidebar(page, 'Debug');
    await expect(page.getByTestId('layers-panel')).toBeVisible();
    await openSidebar(page, 'Code');
    await openSidebar(page, 'Parameters');
    await expect(page.getByTestId('ray-diagram')).toBeVisible();
    expect(
      await page.getByTestId('stage').evaluate((el) => (el as HTMLElement & { __marker?: number }).__marker),
    ).toBe(42);
    await lensMounted(page);
  });
});

test.describe('ray diagram', () => {
  test('tops the Parameters tab with red, green and blue rays and follows the params', async ({ page }) => {
    await page.goto('/');
    const panel = page.getByTestId('ray-panel');
    const svg = panel.getByTestId('ray-diagram');
    await expect(svg).toBeVisible();
    // Always all three channels, each in its own additive group.
    await expect(svg).toHaveAttribute('data-rays', '63');
    expect(await svg.locator('polyline').count()).toBeGreaterThanOrEqual(63);
    expect(
      await svg.evaluate((el) =>
        [...el.querySelectorAll('g')]
          .map((g) => getComputedStyle(g).mixBlendMode)
          .filter((m) => m !== 'normal'),
      ),
    ).toHaveLength(3);
    await expect(svg).toHaveAttribute('data-inverted', 'false');
    // The readouts sit under it, like Lightroom's exposure details under the histogram.
    await expect(panel.getByTestId('focal')).toHaveText(/mm$/);
    await expect(panel.getByTestId('magnification')).toHaveText(/×$/);
    // The ray panel comes first in the tab, above the parameter list.
    const order = await parameters(page).evaluate((el) => {
      const ray = el.querySelector('[data-testid="ray-panel"]');
      const list = el.querySelector('[data-testid="parameter-list"]');
      return ray && list ? ray.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING : 0;
    });
    expect(order).toBeTruthy();

    // Past the flip height the image inverts.
    await page.getByRole('spinbutton', { name: 'Height above the page' }).fill('200');
    await expect(svg).toHaveAttribute('data-inverted', 'true');
    await expect(panel.getByRole('status')).toContainText('Flipped');
  });

  test('groups come in order: preset, placement, material, surface wear, …', async ({ page }) => {
    await page.goto('/');
    const groups = await parameters(page)
      .locator('details[data-group]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-group')));
    expect(groups).toEqual([
      'Preset',
      'Placement',
      'Material',
      'Surface wear',
      'Geometry',
      'Environment',
      'Rendering',
    ]);
  });
});

test.describe('light editor', () => {
  test('dragging a light in the top view edits the lights and forks the preset', async ({ page }) => {
    await page.goto('/');
    await lensMounted(page);
    const top = page.getByTestId('light-top-view');
    await top.scrollIntoViewIfNeeded();
    const handle = page.getByTestId('light-handle-0');
    const before = (await page.evaluate(() => window.__diopterDemo?.resolved())) as {
      environment: { lights: { azimuthDeg: number; elevationDeg: number }[] };
    };
    const box = (await top.boundingBox())!;
    const h = (await handle.locator('circle').last().boundingBox())!;
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    // Towards the right edge of the disc: azimuth ~90°, low elevation.
    await page.mouse.move(box.x + box.width * 0.85, box.y + box.height / 2, { steps: 6 });
    await page.mouse.up();

    await expect(page.getByTestId('preset')).toHaveValue('__custom');
    await expect.poll(() => new URL(page.url()).searchParams.get('s')).not.toBeNull();
    const light = await firstLight(page);
    expect(light.azimuthDeg).toBeGreaterThan(70);
    expect(light.azimuthDeg).toBeLessThan(110);
    expect(light.elevationDeg).toBeLessThan(before.environment.lights[0]!.elevationDeg);

    // The numeric list shows the same values.
    const controls = parameters(page);
    await expect(controls.getByRole('spinbutton', { name: 'Azimuth' }).first()).toHaveValue(
      String(light.azimuthDeg),
    );

    // Keyboard: right arrow turns it 5°.
    await handle.focus();
    await page.keyboard.press('ArrowRight');
    expect((await firstLight(page)).azimuthDeg).toBe(light.azimuthDeg + 5);
  });

  test('the side view sets the elevation', async ({ page }) => {
    await page.goto('/');
    const side = page.getByTestId('light-side-view');
    await side.scrollIntoViewIfNeeded();
    const box = (await side.boundingBox())!;
    // Near the ground on the right: a low light.
    await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.8);
    await page.mouse.down();
    await page.mouse.up();
    const light = await firstLight(page);
    expect(light.elevationDeg).toBeLessThan(25);
  });

  test('Alt-drag on the stage moves a positional light', async ({ page }) => {
    await page.goto('/');
    await lensMounted(page);
    const controls = parameters(page);
    await controls.getByRole('button', { name: 'Add positional' }).click();
    const stage = (await page.getByTestId('stage').boundingBox())!;
    const at = { x: stage.x + stage.width * 0.25, y: stage.y + stage.height * 0.5 };
    await page.keyboard.down('Alt');
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + 40, at.y + 10, { steps: 3 });
    await page.mouse.up();
    await page.keyboard.up('Alt');
    const lights = (await input(page)).environment?.lights ?? [];
    const positional = lights.find((l) => l.type === 'positional') as { x: string; y: string };
    const vw = await page.evaluate(() => innerWidth);
    const vh = await page.evaluate(() => innerHeight);
    expect(Number.parseFloat(positional.x)).toBeCloseTo(((at.x + 40) / vw) * 100, 0);
    expect(Number.parseFloat(positional.y)).toBeCloseTo(((at.y + 10) / vh) * 100, 0);
  });
});

test('/docs/how-it-works shows the live ray diagram and map viewers', async ({ page }) => {
  const errors = watch(page);
  await page.goto('/docs/how-it-works');
  await expect(page.locator('h1')).toHaveText('How it works');
  const figure = page.getByTestId('ray-figure');
  await expect(figure.getByTestId('ray-diagram')).toBeVisible();
  await expect(figure.getByTestId('ray-diagram')).toHaveAttribute('data-rays', '63');
  const viewers = page.getByTestId('map-viewers');
  await expect(viewers).toHaveCount(3);
  for (const kind of ['displacement', 'thickness', 'transmission', 'normals']) {
    const canvas = page.getByTestId(`map-${kind}`);
    await canvas.scrollIntoViewIfNeeded();
    await expect(canvas).toHaveAttribute('data-drawn', 'true');
    expect(await canvasColours(canvas), kind).toBeGreaterThan(8);
  }
  // One picker drives every figure.
  await figure.getByLabel('Example lens').selectOption('glass-marble');
  await expect(figure.getByTestId('ray-diagram')).toHaveAttribute('data-inverted', 'true');
  await expect(page.getByTestId('map-figure').first().getByLabel('Example lens')).toHaveValue('glass-marble');
  expect(errors()).toEqual([]);
});

test('the demo frame renders in the lens slot and moves with the lens', async ({ page }) => {
  await page.goto('/');
  await lensMounted(page);
  await expect(page.locator('[data-testid="lens-frame"]')).toHaveCount(0);
  await page.getByTestId('frame').selectOption('black');
  const frame = page.locator('[data-diopter-slot] [data-testid="lens-frame"]');
  await expect(frame).toHaveAttribute('data-frame', 'black');
  const ring = (await frame.boundingBox())!;
  const lens = (await page.locator('[data-diopter-slot]').boundingBox())!;
  expect(Math.abs(ring.width - lens.width)).toBeLessThanOrEqual(1);
  await page.getByTestId('frame').selectOption('chrome');
  await expect(frame).toHaveAttribute('data-frame', 'chrome');
  // It doesn't fork the preset or reach the copied code.
  await expect(page.getByTestId('preset')).toHaveValue('reading-glass');
  await page.getByTestId('frame').selectOption('none');
  await expect(frame).toHaveCount(0);
});
