import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// Render tests run against the Vite fixture in e2e/fixture. Locally on macOS, set DIOPTER_GPU=1 to launch
// Chrome with --use-angle=metal (otherwise it falls back to SwiftShader, which is what CI uses; FACT-10).
const gpuArgs = process.env.DIOPTER_GPU ? ['--use-angle=metal'] : [];

// Firefox on macOS exits with "Could not find profile folder" when it can't create its app-data folder
// (sandboxed shells; harness report). Point it at a scratch folder instead.
const ffData = join(tmpdir(), 'diopter-playwright-firefox');
mkdirSync(join(ffData, 'local'), { recursive: true });
const ffEnv = { ...process.env, MOZ_APP_DATA: ffData, MOZ_LOCAL_APP_DATA: join(ffData, 'local') } as Record<
  string,
  string
>;

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: true,
  reporter: process.env.CI ? 'github' : 'list',
  use: { baseURL: 'http://127.0.0.1:4317', viewport: { width: 800, height: 600 } },
  webServer: {
    command: 'pnpm exec vite e2e/fixture --port 4317 --strictPort --host 127.0.0.1',
    url: 'http://127.0.0.1:4317',
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], launchOptions: { args: gpuArgs } } },
    // Wide-gamut displays (FACT-14): Chromium converts feImage RGB to the display's colour space, which would
    // corrupt map values carried in RGB. Playwright forces sRGB by default, and only the full browser (not the
    // headless shell) honours another profile.
    {
      name: 'chromium-p3',
      use: {
        ...devices['Desktop Chrome'],
        channel: 'chromium',
        launchOptions: {
          ignoreDefaultArgs: ['--force-color-profile=srgb'],
          args: ['--force-color-profile=display-p3-d65', ...gpuArgs],
        },
      },
      testMatch: ['lens.spec.ts', 'scope.spec.ts'],
    },
    // Headless Firefox and WebKit draw no backdrop-filter at all, but they do draw `filter: url()` (FACT-10),
    // so they run the scope/mirror spec only.
    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'], launchOptions: { env: ffEnv } },
      testMatch: 'scope.spec.ts',
    },
    { name: 'webkit', use: { ...devices['Desktop Safari'] }, testMatch: 'scope.spec.ts' },
  ],
});
