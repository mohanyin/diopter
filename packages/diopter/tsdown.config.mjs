import { defineConfig } from 'tsdown';

// Two builds of the same entries (see src/util/warn.ts): production in dist/ (with the .d.ts files) and development
// in dist/dev/, selected by the `development` export condition. Each gets the fine-map worker as its own
// self-contained file next to the core chunk (src/maps/fine.ts). `pnpm build` empties dist/ first.
const base = {
  format: 'esm',
  target: 'es2022',
  sourcemap: true,
  clean: false,
};

/**
 * Source references the worker as ./fine-worker.ts (so Vite serves it in tests); the build ships ./fine-worker.js.
 * Same length, so nothing moves and the existing sourcemap stays valid (`map: null`).
 */
const workerUrl = {
  name: 'diopter-worker-url',
  renderChunk: (code) =>
    code.includes('"./fine-worker.ts"')
      ? { code: code.replaceAll('"./fine-worker.ts"', '"./fine-worker.js"'), map: null }
      : null,
};

const lib = (outDir, dev) => ({
  ...base,
  entry: { index: 'src/index.ts', 'react/index': 'src/react/index.tsx', 'debug/index': 'src/debug.ts' },
  platform: 'neutral',
  outDir,
  dts: !dev,
  define: { __DIOPTER_DEV__: String(dev) },
  deps: { neverBundle: ['react', 'react-dom', 'react/jsx-runtime'] },
  plugins: [workerUrl],
});

const worker = (outDir) => ({
  ...base,
  entry: { 'fine-worker': 'src/maps/fine-worker.ts' },
  platform: 'browser',
  outDir,
  dts: false,
  define: { __DIOPTER_DEV__: 'false' },
});

export default defineConfig([lib('dist', false), lib('dist/dev', true), worker('dist'), worker('dist/dev')]);
