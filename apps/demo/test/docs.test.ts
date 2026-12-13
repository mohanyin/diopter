import { readFileSync } from 'node:fs';
import { computeOptics, type ParamsInput, presets, resolveParams } from '@mohanyin/diopter';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRESET,
  defaultAt,
  formatRange,
  lightRows,
  literal,
  type ParamRow,
  paramRows,
  splitCode,
} from '../src/docs/paramDocs';
import {
  anchorToViewport,
  CENTRE,
  diameterMm,
  isWide,
  opticsFacts,
  PRESET_DESCRIPTIONS,
  viewportToAnchor,
  WIDE_FROM_MM,
} from '../src/docs/presetFacts';
import { PRESET_NAMES } from '../src/lib/params';
import { GROUPS, LIGHT_FIELDS, PARAM_PATHS, schema } from '../src/schema';

const allRows = (): ParamRow[] => GROUPS.flatMap((g) => paramRows(g));
const row = (path: string): ParamRow => {
  const r = allRows().find((x) => x.path === path);
  if (!r) throw new Error(`no row for ${path}`);
  return r;
};

/** `{ a: { b: value } }` for path `a.b`. */
function nest(path: string, value: unknown): ParamsInput {
  return path.split('.').reduceRight<unknown>((v, key) => ({ [key]: v }), value) as ParamsInput;
}

describe('API parameter tables', () => {
  it('document every parameter path in exactly one group', () => {
    const paths = allRows().map((r) => r.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const p of Object.keys(PARAM_PATHS)) {
      const hits = paths.filter((x) => x === p || x.startsWith(`${p}.`));
      expect(hits.length, p).toBeGreaterThan(0);
      const groups = new Set(GROUPS.filter((g) => paramRows(g).some((r) => hits.includes(r.path))));
      expect(groups.size, p).toBe(1);
    }
  });

  it('give every row a label and its values', () => {
    for (const r of allRows()) {
      expect(r.label, r.path).not.toBe('');
      expect(r.values.length, r.path).toBeGreaterThan(0);
    }
  });

  it('expand rendering.layers into one boolean row per layer, on by default', () => {
    const layers = paramRows('Rendering').filter((r) => r.path.startsWith('rendering.layers.'));
    expect(layers.map((r) => r.path.split('.')[2]).sort()).toEqual(
      Object.keys(resolveParams({}).params.rendering.layers).sort(),
    );
    for (const r of layers) {
      expect(r.values).toEqual([{ code: 'true | false' }]);
      expect(r.default).toEqual({ code: 'true' });
      expect(r.help).not.toBe('');
    }
  });

  it("show the default preset's values, then core's defaults", () => {
    const preset = presets[DEFAULT_PRESET];
    expect(row('geometry.diameter').default).toEqual({ text: `${preset.geometry.diameter} mm` });
    expect(row('geometry.front.radius').default).toEqual({ text: `${preset.geometry.front.radius} mm` });
    expect(row('material').default).toEqual({ code: `'${preset.material}'` });
    expect(row('environment').default).toEqual({ code: `'${preset.environment}'` });
    expect(row('geometry.centerThickness').default).toEqual({ text: 'none' });
    expect(row('environment.lights').default.text).toMatch(/^\d+ lights?$/);
    expect(row('rendering.quality').default).toEqual({ code: "'high'" });
    expect(row('rendering.mode').default).toEqual({ code: "'auto'" });
    expect(row('wear.scratches').default).toEqual({ text: '0' });
    expect(defaultAt('no.such.path')).toBeUndefined();
  });

  it('lists union members with examples that core accepts as they are', () => {
    for (const f of schema) {
      if (f.kind !== 'union') continue;
      const values = row(f.path).values;
      expect(values.map((v) => v.label)).toEqual(f.options.map((o) => o.label));
      for (const o of f.options) {
        const { issues } = resolveParams(nest(f.path, o.make(undefined)));
        expect(issues, `${f.path} ${o.value}`).toEqual([]);
      }
    }
    expect(row('geometry.edge').values[0]).toMatchObject({ code: "{ type: 'round', radius: 2 }" });
  });

  it('describe every field of both light types', () => {
    for (const type of ['directional', 'positional'] as const) {
      const rows = lightRows(type);
      expect(rows.map((r) => r.path)).toEqual(LIGHT_FIELDS[type].map((f) => f.key));
      for (const r of rows) expect(r.help, `${type}.${r.path}`).not.toBe('');
    }
  });

  it('is used on the API page for every group', () => {
    const mdx = readFileSync(new URL('../src/docs/api.mdx', import.meta.url), 'utf8');
    for (const g of GROUPS) expect(mdx, g).toContain(`<ParamTable group="${g}" />`);
  });
});

describe('docs formatting', () => {
  it('formats ranges with units and a typographic minus', () => {
    expect(formatRange({ min: 4, max: 200, step: 0.1, scale: 'log' }, 'length')).toBe('4…200 mm');
    expect(formatRange({ min: -90, max: 90, step: 1, scale: 'linear', unit: '°' }, 'number')).toBe('−90…90°');
    expect(formatRange({ min: 0, max: 1, step: 0.01, scale: 'linear' }, 'number')).toBe('0…1');
    expect(
      formatRange({ min: 0, max: 100, step: 0.5, scale: 'linear', unit: '% of viewport' }, 'number'),
    ).toBe('0…100 % of viewport');
  });

  it('writes values as JavaScript literals', () => {
    expect(literal({ type: 'round', radius: 3 })).toBe("{ type: 'round', radius: 3 }");
    expect(literal('flat')).toBe("'flat'");
    expect(literal(-100)).toBe('-100');
    expect(literal({ pitch: 0.5, fresnel: undefined })).toBe('{ pitch: 0.5 }');
    expect(literal([1, 'a'])).toBe("[1, 'a']");
  });

  it('splits code spans out of notes', () => {
    expect(splitCode('a `b` c')).toEqual(['a ', 'b', ' c']);
    expect(splitCode('plain')).toEqual(['plain']);
  });
});

describe('preset gallery', () => {
  it('describes every preset in one sentence', () => {
    for (const name of PRESET_NAMES) {
      const d = PRESET_DESCRIPTIONS[name];
      expect(d, name).toMatch(/^[A-Z].*\.$/);
      expect(d.length, name).toBeLessThan(120);
    }
  });

  it("reads out each preset's optics", () => {
    expect(opticsFacts('liquid-glass')).toEqual({
      focalLength: '∞',
      power: 'no power',
      magnification: '1.00×',
      at: 'at 4 mm',
      flipHeight: 'never',
      inverted: false,
    });

    const marble = opticsFacts('glass-marble');
    expect(marble.inverted).toBe(true);
    expect(marble.magnification).toMatch(/^−\d\.\d\d×$/);
    expect(marble.at).toBe('at 15 mm');

    for (const name of PRESET_NAMES) {
      const o = computeOptics({ preset: name });
      const facts = opticsFacts(name);
      expect(facts.inverted, name).toBe(o.inverted);
      if (Number.isFinite(o.focalLengthMm)) {
        expect(Math.abs(Number.parseFloat(facts.focalLength) - o.focalLengthMm), name).toBeLessThanOrEqual(
          0.5,
        );
      }
    }
  });

  it('spans both columns for large lenses only', () => {
    const wide = PRESET_NAMES.filter(isWide);
    expect(wide.length).toBeGreaterThan(0);
    expect(wide.length).toBeLessThan(PRESET_NAMES.length);
    for (const name of PRESET_NAMES) {
      expect(isWide(name), name).toBe(diameterMm(name) >= WIDE_FROM_MM);
    }
  });

  it('anchors a lens to its card: round trip, clamping and degenerate boxes', () => {
    const box = { left: 100, top: -50, width: 360, height: 260 };
    expect(anchorToViewport(box, CENTRE)).toEqual({ x: 280, y: 80 });
    for (const p of [
      { x: 100, y: -50 },
      { x: 250, y: 0 },
      { x: 460, y: 210 },
    ]) {
      expect(anchorToViewport(box, viewportToAnchor(box, p))).toEqual(p);
    }
    expect(viewportToAnchor(box, { x: -1000, y: 5000 })).toEqual({ fx: 0, fy: 1 });
    expect(viewportToAnchor({ left: 0, top: 0, width: 0, height: 0 }, { x: 5, y: 5 })).toEqual(CENTRE);
  });
});
