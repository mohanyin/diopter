import type { UserConfig } from 'vite';
import { defineConfig } from 'vitest/config';

const config: UserConfig = defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});

export default config;
