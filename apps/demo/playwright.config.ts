import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test';

// Smoke tests (04-demo §9) against the production build served by `vite preview`, which sends the same headers
// as Vercel (CSP included; see vite.config.ts). Chromium runs in CI; Firefox and WebKit run locally.
// On macOS, DIOPTER_GPU=1 launches Chrome with --use-angle=metal (otherwise SwiftShader, as in CI; FACT-10).
const gpuArgs = process.env.DIOPTER_GPU ? ['--use-angle=metal'] : [];

// Firefox on macOS exits with "Could not find profile folder" when it can't create its app-data folder in
// sandboxed shells; point it at a scratch folder (same workaround as packages/diopter).
const ffData = join(tmpdir(), 'diopter-demo-playwright-firefox');
mkdirSync(join(ffData, 'local'), { recursive: true });
const ffEnv = { ...process.env, MOZ_APP_DATA: ffData, MOZ_LOCAL_APP_DATA: join(ffData, 'local') } as Record<
  string,
  string
>;

// DEMO_PORT / DEMO_OUT let parallel runs (or a running preview server) use their own port and build folder.
const PORT = Number(process.env.DEMO_PORT ?? 4320);
const OUT = process.env.DEMO_OUT ?? 'dist';
const viewport = { width: 1280, height: 800 };

const config: PlaywrightTestConfig = defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: true,
  reporter: process.env.CI ? 'github' : 'list',
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  webServer: {
    command: `pnpm exec vite build --outDir ${OUT} && pnpm exec vite preview --outDir ${OUT} --port ${PORT} --strictPort --host 127.0.0.1 --bypass-lock`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport, launchOptions: { args: gpuArgs } } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport, launchOptions: { env: ffEnv } } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport } },
  ],
});

export default config;
