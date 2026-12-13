import { expect, test } from '@playwright/test';

/**
 * M2 benchmark (02-core §9 "Perf"): time from a param change to the new maps being in the filter.
 * Local only, since timings on shared CI runners are noise: `DIOPTER_BENCH=1 pnpm e2e bench`.
 *
 * Measured from `update()` to the coarse map's `href` changing (decode happens before the swap, so this is the
 * full LUT → raster → PNG → decode path plus the frame coalescing).
 */
test.skip(!process.env.DIOPTER_BENCH, 'set DIOPTER_BENCH=1 to run the benchmark');
test.use({ deviceScaleFactor: 2 });

const CASES = [
  { name: 'diameter (LUT + maps)', patch: (i: number) => ({ geometry: { diameter: i % 2 ? 60 : 66 } }) },
  { name: 'height (maps only)', patch: (i: number) => ({ placement: { height: i % 2 ? 50 : 58 } }) },
] as const;

for (const c of CASES) {
  test(`change → swap: ${c.name}`, async ({ page }, info) => {
    await page.goto('/lens.html?x=400&y=300&preset=reading-glass');
    await page.waitForFunction(() => document.documentElement.dataset.ready === '1');

    const runs = 30;
    const patches = Array.from({ length: runs + 3 }, (_, i) => c.patch(i));
    const times = await page.evaluate(async (patches) => {
      const href = () => document.querySelector('feImage[result="cy1"]')?.getAttribute('href');
      const swapped = (before: string | null | undefined) =>
        new Promise<void>((resolve) => {
          const mo = new MutationObserver(() => {
            if (href() !== before) {
              mo.disconnect();
              resolve();
            }
          });
          mo.observe(document, { subtree: true, attributes: true, attributeFilter: ['href'] });
        });
      const out: number[] = [];
      for (const [i, patch] of patches.entries()) {
        const done = swapped(href());
        const t0 = performance.now();
        window.lens.update({ preset: 'reading-glass', ...patch });
        await done;
        if (i >= 3) out.push(performance.now() - t0); // first few warm up the JIT
      }
      return out;
    }, patches);

    const sorted = [...times].sort((a, b) => a - b);
    const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? Number.NaN;
    const summary = `p50 ${q(0.5).toFixed(1)} ms, p95 ${q(0.95).toFixed(1)} ms, max ${q(1).toFixed(1)} ms (n=${runs})`;
    info.annotations.push({ type: 'bench', description: summary });
    console.log(`[bench] ${c.name}: ${summary}`);
    expect(times).toHaveLength(runs);
  });
}
