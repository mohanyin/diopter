// Config for the packed-tarball smoke; scripts/packed-fixtures.mjs sets PACKED_DIR / PACKED_PORT per fixture.
import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.PACKED_PORT ?? 4318);
export default defineConfig({
  testDir: '.',
  testMatch: 'smoke.packed.ts',
  reporter: 'line',
  use: { ...devices['Desktop Chrome'], baseURL: `http://127.0.0.1:${port}` },
  webServer: {
    command: 'npm run start',
    cwd: process.env.PACKED_DIR,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
