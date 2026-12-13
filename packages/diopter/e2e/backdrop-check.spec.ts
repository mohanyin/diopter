import { expect, test } from '@playwright/test';
import { decodePng } from '../test/util/png-decode';

// M0: does this Chromium (SwiftShader in CI, or Metal locally) draw backdrop-filter: url(#svg)?
// If not, CI can only run scope-mode render tests (02-core §9).
test('chromium draws backdrop-filter: url()', async ({ page }) => {
  await page.goto('/backdrop-check.html');
  const shot = await page.screenshot({ clip: { x: 140, y: 140, width: 20, height: 20 } });
  const px = decodePng(shot);
  // White page inverted by the probe's filter → black.
  expect(px.at(10, 10)[0]).toBeLessThan(16);
});
