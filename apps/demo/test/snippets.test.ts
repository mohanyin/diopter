import { describe, expect, it } from 'vitest';
import { printValue, reactSnippet, type SnippetInput, vanillaSnippet } from '../src/lib/snippets';

const base: SnippetInput = {
  preset: 'reading-glass',
  overrides: {},
  rendering: {},
  interaction: 'follow',
  scoped: true,
};

describe('reactSnippet', () => {
  it('wraps the lens in a real scope by default', () => {
    expect(reactSnippet(base)).toBe(
      [
        "import type { ReactNode } from 'react';",
        "import { Magnifier, MagnifierScope } from '@mohanyin/diopter/react';",
        '',
        '// The lens magnifies what is inside <MagnifierScope>, in every browser.',
        'export function Magnified({ children }: { children: ReactNode }) {',
        '  return (',
        '    <MagnifierScope>',
        '      {children}',
        '      <Magnifier preset="reading-glass" />',
        '    </MagnifierScope>',
        '  );',
        '}',
        '',
      ].join('\n'),
    );
  });

  it('writes only the overrides, as in the plan', () => {
    const code = reactSnippet({ ...base, overrides: { placement: { height: 40 }, material: { abbe: 30 } } });
    expect(code).toContain(
      '<Magnifier preset="reading-glass" placement={{ height: 40 }} material={{ abbe: 30 }} />',
    );
  });

  it('omits default rendering options and includes the rest', () => {
    expect(reactSnippet({ ...base, rendering: { quality: 'high', mode: 'auto' } })).toContain(
      '<Magnifier preset="reading-glass" />',
    );
    expect(reactSnippet({ ...base, rendering: { quality: 'low' } })).toContain(
      "rendering={{ quality: 'low' }}",
    );
  });

  it('includes non-default surface wear', () => {
    expect(reactSnippet({ ...base, overrides: { wear: { scratches: 0.4 } } })).toContain(
      '<Magnifier preset="reading-glass" wear={{ scratches: 0.4 }} />',
    );
  });

  it('leaves out the debug layer toggles', () => {
    const code = reactSnippet({
      ...base,
      rendering: { quality: 'low', layers: { refraction: false, shadow: false } },
    });
    expect(code).toContain("rendering={{ quality: 'low' }}");
    expect(code).not.toContain('layers');
    expect(reactSnippet({ ...base, rendering: { layers: { tint: false } } })).toContain(
      '<Magnifier preset="reading-glass" />',
    );
  });

  it('adds interaction only when not the default', () => {
    expect(reactSnippet({ ...base, interaction: 'drag' })).toContain('interaction="drag"');
  });

  it('uses string props for names', () => {
    expect(reactSnippet({ ...base, overrides: { material: 'sf11', environment: 'window' } })).toContain(
      '<Magnifier preset="reading-glass" material="sf11" environment="window" />',
    );
  });

  it('breaks long props onto their own lines', () => {
    const code = reactSnippet({
      ...base,
      overrides: {
        geometry: { diameter: 80, edge: { type: 'bevel', width: 2, angleDeg: 45 }, front: { radius: 120 } },
        environment: {
          lights: [
            {
              type: 'directional',
              azimuthDeg: 315,
              elevationDeg: 60,
              sizeDeg: 20,
              shape: 'softbox',
              intensity: 20,
            },
          ],
        },
      },
    });
    expect(code).toContain('      <Magnifier\n        preset="reading-glass"\n');
    expect(code).toContain('\n      />\n');
    for (const line of code.split('\n')) expect(line.length).toBeLessThanOrEqual(100);
  });

  it('drops the scope for Chromium only', () => {
    const code = reactSnippet({ ...base, scoped: false });
    expect(code).not.toContain('MagnifierScope');
    expect(code).toContain('  return <Magnifier preset="reading-glass" />;');
  });
});

describe('vanillaSnippet', () => {
  it('passes a scope by default', () => {
    expect(
      vanillaSnippet({ ...base, overrides: { placement: { height: 40 }, material: { abbe: 30 } } }),
    ).toBe(
      [
        "import { createMagnifier } from '@mohanyin/diopter';",
        '',
        'const lens = createMagnifier({',
        "  preset: 'reading-glass',",
        "  scope: document.querySelector('#content'), // the element the lens may magnify",
        '  placement: { height: 40 },',
        '  material: { abbe: 30 },',
        '});',
        '',
        '// Later: lens.destroy();',
        '',
      ].join('\n'),
    );
  });

  it('writes wear after the other groups', () => {
    const code = vanillaSnippet({ ...base, overrides: { wear: { dust: 0.3 }, placement: { height: 20 } } });
    expect(code).toContain('  wear: { dust: 0.3 },\n');
  });

  it('has no scope for Chromium only', () => {
    const code = vanillaSnippet({ ...base, scoped: false, interaction: 'drag' });
    expect(code).not.toContain('scope:');
    expect(code).toContain("  interaction: 'drag',");
  });
});

describe('printValue', () => {
  it('quotes keys and escapes strings', () => {
    expect(printValue({ "it's": "a'b\\c\n" })).toBe("{ 'it\\'s': 'a\\'b\\\\c\\n' }");
  });

  it('prints nested multi-line literals with consistent indentation', () => {
    const v = {
      lights: [{ type: 'directional', azimuthDeg: 315, elevationDeg: 60, sizeDeg: 20, shape: 'softbox' }],
    };
    const out = printValue(v, 0, 60);
    expect(out.split('\n')[0]).toBe('{');
    expect(out.endsWith('}')).toBe(true);
    expect(() => new Function(`return (${out});`)).not.toThrow();
  });
});
