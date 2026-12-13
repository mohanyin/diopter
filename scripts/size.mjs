// Checks the built package: min+gzip budgets per entry (01-overview) and the "use client" directive.
// Each entry is bundled (minified) with esbuild so the number reflects what an app actually pays.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

const pkg = 'packages/diopter/dist';
// The React entry imports core from a shared chunk (../src-*.js); mark it external so only the bindings count.
const parentExternal = {
  name: 'parent-external',
  setup: (b) => b.onResolve({ filter: /^\.\.\// }, (a) => ({ path: a.path, external: true })),
};
const budgets = [
  { entry: `${pkg}/index.js`, label: 'core', limit: 28_000, external: [], plugins: [] },
  // Loaded lazily, after the first frame (src/maps/fine.ts), so it has its own budget.
  { entry: `${pkg}/fine-worker.js`, label: 'worker', limit: 5_000, external: [], plugins: [] },
  // Debug views only (separate entry): counts what it adds on top of core.
  { entry: `${pkg}/debug/index.js`, label: 'debug', limit: 3_000, external: [], plugins: [parentExternal] },
  {
    entry: `${pkg}/react/index.js`,
    label: 'react',
    limit: 2_000,
    external: ['react', 'react-dom', 'react/*'],
    plugins: [parentExternal],
  },
];

let failed = false;
for (const b of budgets) {
  const out = await build({
    entryPoints: [b.entry],
    bundle: true,
    minify: true,
    format: 'esm',
    write: false,
    external: b.external,
    plugins: b.plugins,
    logLevel: 'silent',
    legalComments: 'none',
  });
  const bytes = gzipSync(out.outputFiles[0].contents, { level: 9 }).length;
  const ok = bytes <= b.limit;
  failed ||= !ok;
  console.log(
    `${ok ? 'ok  ' : 'FAIL'} ${b.label.padEnd(6)} ${(bytes / 1000).toFixed(2)} kB min+gzip (limit ${b.limit / 1000} kB)`,
  );
}

const check = (ok, pass, fail) => {
  console.log(ok ? `ok   ${pass}` : `FAIL ${fail}`);
  failed ||= !ok;
};
const read = (f) => readFileSync(f, 'utf8');
const useClient = (f) => /^["']use client["'];?/.test(read(f));
check(
  useClient(`${pkg}/react/index.js`),
  'react entry starts with "use client"',
  'react entry lacks "use client"',
);

// Development build (the `development` export condition; src/util/warn.ts).
const devOk = existsSync(`${pkg}/dev/index.js`) && existsSync(`${pkg}/dev/react/index.js`);
check(devOk, 'development build present', 'dist/dev is missing');
if (devOk)
  check(
    useClient(`${pkg}/dev/react/index.js`),
    'dev react entry starts with "use client"',
    'dev react entry lacks "use client"',
  );
const prodJs = readdirSync(pkg, { recursive: true })
  .filter((f) => f.endsWith('.js') && !f.startsWith('dev'))
  .map((f) => read(`${pkg}/${f}`))
  .join('\n');
check(
  !prodJs.includes('[diopter]'),
  'production build has no dev messages',
  'production build contains dev messages',
);
process.exit(failed ? 1 : 0);
