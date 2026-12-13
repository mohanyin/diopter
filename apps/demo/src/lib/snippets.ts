/**
 * Copy-code (04-demo §5): React and vanilla snippets from `{ preset, overrides }`, with only non-default fields.
 * "Cross-browser" (the default) wraps the lens in a real scope; "Chromium only" refracts the whole page.
 * The debug layer toggles (`rendering.layers`) are left out: they're a way to look at the lens, not part of its
 * look, and a copied "reflections only" lens would be a black disc on someone's site.
 */
import type { PresetName } from '@mohanyin/diopter';
import { type Overrides, pruneRendering, type RenderingInput } from './params';

export interface SnippetInput {
  preset: PresetName;
  overrides: Overrides;
  rendering: RenderingInput;
  interaction: 'follow' | 'drag';
  /** Cross-browser: wrap in <MagnifierScope> / pass `scope`. */
  scoped: boolean;
}

const WIDTH = 96;
const IDENT = /^[A-Za-z_$][\w$]*$/;

export function quote(s: string): string {
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'`;
}

function key(k: string): string {
  return IDENT.test(k) ? k : quote(k);
}

/**
 * A JS literal. `indent` is the indentation of the line the value starts on, `column` the column it starts at.
 * Single-line when it fits in WIDTH columns, otherwise one entry per line.
 */
export function printValue(v: unknown, indent = 0, column: number = indent): string {
  if (v === null) return 'null';
  if (typeof v === 'string') return quote(v);
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'null';
  if (typeof v === 'boolean') return String(v);
  if (typeof v !== 'object') return 'undefined';
  const pad = ' '.repeat(indent + 2);
  const end = ' '.repeat(indent);
  const flatOf = (x: unknown) => printValue(x, 0, Number.NEGATIVE_INFINITY);
  if (Array.isArray(v)) {
    if (v.length === 0) return '[]';
    const flat = `[${v.map(flatOf).join(', ')}]`;
    if (column + flat.length <= WIDTH) return flat;
    return `[\n${v.map((x) => `${pad}${printValue(x, indent + 2)},`).join('\n')}\n${end}]`;
  }
  const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined);
  if (entries.length === 0) return '{}';
  const flat = `{ ${entries.map(([k, x]) => `${key(k)}: ${flatOf(x)}`).join(', ')} }`;
  if (column + flat.length <= WIDTH) return flat;
  const lines = entries.map(([k, x]) => {
    const head = `${pad}${key(k)}: `;
    return `${head}${printValue(x, indent + 2, head.length)},`;
  });
  return `{\n${lines.join('\n')}\n${end}}`;
}

/** Non-default rendering options (quality 'high' and mode 'auto' are the defaults), without the debug layers. */
function renderingOverrides(r: RenderingInput): RenderingInput {
  const { layers: _debugOnly, ...out } = pruneRendering(r);
  return out;
}

/** The lens groups a snippet may contain, in the order core documents them. */
const GROUPS = ['geometry', 'material', 'placement', 'environment', 'wear'];

/** The lens options: preset, overrides, rendering. */
function lensOptions(s: SnippetInput): [string, unknown][] {
  const out: [string, unknown][] = [['preset', s.preset]];
  // In the overrides' own order (the order they were edited in, or the link's order).
  for (const [k, v] of Object.entries(s.overrides)) {
    if (v !== undefined && GROUPS.includes(k)) out.push([k, v]);
  }
  const rendering = renderingOverrides(s.rendering);
  if (Object.keys(rendering).length > 0) out.push(['rendering', rendering]);
  return out;
}

/** `name="value"` or `name={value}`, for a prop on a line indented by `indent`, starting at `column`. */
function jsxProp(name: string, value: unknown, indent: number, column: number): string {
  if (typeof value === 'string' && /^[\w-]+$/.test(value)) return `${name}="${value}"`;
  return `${name}={${printValue(value, indent, column + name.length + 2)}}`;
}

/** `<Magnifier … />` on a line indented by `indent`, starting at `column`. */
function magnifierJsx(s: SnippetInput, indent: number, column: number): string {
  const props: [string, unknown][] = [...lensOptions(s)];
  if (s.interaction !== 'follow') props.push(['interaction', s.interaction]);
  const one = `<Magnifier ${props.map(([k, v]) => jsxProp(k, v, 0, Number.NEGATIVE_INFINITY)).join(' ')} />`;
  if (column + one.length <= WIDTH) return one;
  const pad = ' '.repeat(indent + 2);
  const lines = props.map(([k, v]) => `${pad}${jsxProp(k, v, indent + 2, indent + 2)}`);
  return `<Magnifier\n${lines.join('\n')}\n${' '.repeat(indent)}/>`;
}

export function reactSnippet(s: SnippetInput): string {
  if (!s.scoped) {
    const one = magnifierJsx(s, 2, 9);
    return [
      "import { Magnifier } from '@mohanyin/diopter/react';",
      '',
      '// Chromium only: the lens refracts the whole page. Firefox and Safari need a scope.',
      'export function PageMagnifier() {',
      one.includes('\n') ? `  return (\n    ${magnifierJsx(s, 4, 4)}\n  );` : `  return ${one};`,
      '}',
      '',
    ].join('\n');
  }
  return [
    "import type { ReactNode } from 'react';",
    "import { Magnifier, MagnifierScope } from '@mohanyin/diopter/react';",
    '',
    '// The lens magnifies what is inside <MagnifierScope>, in every browser.',
    'export function Magnified({ children }: { children: ReactNode }) {',
    '  return (',
    '    <MagnifierScope>',
    '      {children}',
    `      ${magnifierJsx(s, 6, 6)}`,
    '    </MagnifierScope>',
    '  );',
    '}',
    '',
  ].join('\n');
}

export function vanillaSnippet(s: SnippetInput): string {
  const entries: string[] = [];
  const [presetEntry, ...rest] = lensOptions(s);
  entries.push(`  preset: ${printValue(presetEntry![1], 2, 10)},`);
  if (s.scoped)
    entries.push("  scope: document.querySelector('#content'), // the element the lens may magnify");
  for (const [k, v] of rest) entries.push(`  ${k}: ${printValue(v, 2, 2 + k.length + 2)},`);
  if (s.interaction !== 'follow') entries.push(`  interaction: ${quote(s.interaction)},`);
  return [
    "import { createMagnifier } from '@mohanyin/diopter';",
    '',
    ...(s.scoped
      ? []
      : ['// Chromium only: the lens refracts the whole page. Firefox and Safari need `scope`.']),
    'const lens = createMagnifier({',
    ...entries,
    '});',
    '',
    '// Later: lens.destroy();',
    '',
  ].join('\n');
}
