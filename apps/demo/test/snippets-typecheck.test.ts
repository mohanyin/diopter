/**
 * Generated snippets typecheck against the package's published .d.ts (04-demo §9). The snippets are written to a
 * scratch folder inside node_modules (so `@mohanyin/diopter` and `react` resolve) and compiled with the repo's
 * TypeScript compiler under strict settings. TypeScript 7's programmatic API is still `unstable/*`, so this runs
 * the compiler binary (`tsc -p`) rather than the API.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PresetName } from '@mohanyin/diopter';
import { describe, expect, it } from 'vitest';
import { NEW_DIRECTIONAL, NEW_POSITIONAL, type Overrides, PRESET_NAMES } from '../src/lib/params';
import { reactSnippet, type SnippetInput, vanillaSnippet } from '../src/lib/snippets';

const demo = dirname(dirname(fileURLToPath(import.meta.url)));
const tsc = join(
  dirname(createRequire(join(demo, 'package.json')).resolve('typescript/package.json')),
  'bin/tsc',
);

const TSCONFIG = {
  compilerOptions: {
    target: 'ES2022',
    lib: ['ES2023', 'DOM', 'DOM.Iterable'],
    module: 'ESNext',
    moduleResolution: 'Bundler',
    jsx: 'react-jsx',
    strict: true,
    exactOptionalPropertyTypes: true,
    noUncheckedIndexedAccess: true,
    noEmit: true,
    skipLibCheck: false,
    types: [],
  },
  include: ['*.ts', '*.tsx'],
};

const HEAVY: Overrides = {
  geometry: {
    diameter: '2.5in',
    front: { radius: 'flat', fresnel: { pitch: 0.4 } },
    back: { radius: -150 },
    edgeThickness: 3,
    centerThickness: null,
    edge: { type: 'bevel', width: 1.5, angleDeg: 40 },
  },
  material: { ior: 1.62, abbe: 36, absorption: { color: '#e0f0e8', density: 2 } },
  placement: { height: '30mm' },
  environment: { lights: [NEW_DIRECTIONAL, NEW_POSITIONAL], room: { ceiling: 0.4, horizonDeg: 5 } },
  wear: { scratches: 0.3, dust: 0.15 },
};

function cases(): SnippetInput[] {
  const out: SnippetInput[] = [];
  const add = (preset: PresetName, overrides: Overrides, extra: Partial<SnippetInput> = {}) => {
    for (const scoped of [true, false]) {
      out.push({ preset, overrides, rendering: {}, interaction: 'follow', scoped, ...extra });
    }
  };
  for (const p of PRESET_NAMES) add(p, {});
  add('reading-glass', HEAVY, {
    rendering: { quality: 'low', mode: 'scope', layers: { refraction: false } },
    interaction: 'drag',
  });
  add('glass-marble', { material: 'diamond', environment: 'ring-light' });
  add('fresnel-sheet', { material: { absorption: null }, geometry: { front: { fresnel: null } } });
  return out;
}

function compile(dir: string, files: Record<string, string>): { ok: boolean; output: string } {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify(TSCONFIG, null, 2));
  for (const [name, code] of Object.entries(files)) writeFileSync(join(dir, name), code);
  try {
    return { ok: true, output: execFileSync(process.execPath, [tsc, '-p', dir], { encoding: 'utf8' }) };
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string };
    return { ok: false, output: `${err.stdout ?? ''}${err.stderr ?? ''}` };
  }
}

describe('generated snippets', () => {
  it('typecheck against the package types', { timeout: 60_000 }, () => {
    const files: Record<string, string> = {};
    cases().forEach((c, i) => {
      files[`react-${i}.tsx`] = reactSnippet(c);
      files[`vanilla-${i}.ts`] = `${vanillaSnippet(c)}export {};\n`;
    });
    const { ok, output } = compile(join(demo, 'node_modules/.cache/snippet-check/ok'), files);
    expect(output).toBe('');
    expect(ok).toBe(true);
  });

  it('fail to typecheck when wrong (the harness really checks)', { timeout: 60_000 }, () => {
    const bad = reactSnippet({ ...cases()[0]!, overrides: { geometry: { diameter: 50 } } }).replace(
      'preset="reading-glass"',
      'preset="magic-lens"',
    );
    const { ok, output } = compile(join(demo, 'node_modules/.cache/snippet-check/bad'), { 'bad.tsx': bad });
    expect(ok).toBe(false);
    expect(output).toContain('magic-lens');
  });
});
