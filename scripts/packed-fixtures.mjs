// Packed-tarball fixtures (03-react §5 "Bundlers"): packs @mohanyin/diopter, installs the tarball into a Vite +
// React app and a Next.js App Router app in temp dirs, builds each for production, and runs the Playwright smoke
// (packages/diopter/e2e/packed/smoke.packed.ts) against it. `workspace:*` would hide packaging mistakes.
//
// Usage: pnpm build && node scripts/packed-fixtures.mjs [vite] [next]     KEEP=1 keeps the temp dirs.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const pkgDir = join(root, 'packages/diopter');
const packed = join(pkgDir, 'e2e/packed');
const dev = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')).devDependencies;

const FIXTURES = {
  vite: { port: 4318, srcDir: 'src', deps: { vite: dev.vite, '@vitejs/plugin-react': '^6.3.1' } },
  // Next type-checks the app during `next build`, so this also checks the published .d.ts files with TS 5.
  next: {
    port: 4319,
    srcDir: 'app',
    deps: {
      next: '^16.5.1',
      typescript: '^5.9.3',
      '@types/react': dev['@types/react'],
      '@types/react-dom': dev['@types/react-dom'],
      '@types/node': dev['@types/node'],
    },
  },
};

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(FIXTURES);

const packDir = mkdtempSync(join(tmpdir(), 'diopter-pack-'));
run('pnpm', ['pack', '--pack-destination', packDir], { cwd: pkgDir });
const tarball = join(
  packDir,
  readdirSync(packDir).find((f) => f.endsWith('.tgz')),
);

let failed = false;
for (const name of names) {
  const f = FIXTURES[name];
  if (!f) throw new Error(`unknown fixture "${name}"`);
  const dir = mkdtempSync(join(tmpdir(), `diopter-${name}-`));
  console.log(`\n── ${name}: ${dir}`);
  try {
    cpSync(join(packed, name), dir, { recursive: true });
    cpSync(join(packed, 'shared/Demo.tsx'), join(dir, f.srcDir, 'Demo.tsx'));
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    manifest.dependencies = {
      '@mohanyin/diopter': `file:${tarball}`,
      react: dev.react,
      'react-dom': dev['react-dom'],
      ...f.deps,
    };
    writeFileSync(join(dir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    run('npm', ['install', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: dir });
    run('npm', ['run', 'build'], { cwd: dir, env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' } });
    run('pnpm', ['exec', 'playwright', 'test', '--config', join(packed, 'playwright.config.mjs')], {
      cwd: pkgDir,
      env: { ...process.env, PACKED_DIR: dir, PACKED_PORT: String(f.port), NEXT_TELEMETRY_DISABLED: '1' },
    });
  } catch {
    failed = true;
    console.error(`FAIL ${name}`);
  } finally {
    if (!process.env.KEEP) rmSync(dir, { recursive: true, force: true });
  }
}
rmSync(packDir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
