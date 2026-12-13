/**
 * The Code tab (DEMO-M4): React and vanilla snippets with only the non-default fields, cross-browser (scoped) by
 * default. Plus preset JSON export and import (DEMO-C2): presets are plain JSON (CORE-M7).
 */
import { type ReactNode, useState } from 'react';
import { effective, presetLabel, prune, toPreset } from '../lib/params';
import { reactSnippet, type SnippetInput, vanillaSnippet } from '../lib/snippets';
import { store, useStore } from '../lib/store';
import { sanitizeOverrides } from '../lib/url';
import styles from './Sidebar.module.css';

type Flavor = 'react' | 'vanilla';

function exportPreset(): void {
  const s = store.get();
  const label =
    Object.keys(s.overrides).length > 0
      ? `Custom (from ${presetLabel(s.presetName)})`
      : presetLabel(s.presetName);
  const json = `${JSON.stringify(toPreset(effective(s.presetName, s.overrides), label), null, 2)}\n`;
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'diopter-preset.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function importPreset(file: File): Promise<string[]> {
  const notices: string[] = [];
  let raw: unknown;
  try {
    raw = JSON.parse(await file.text());
  } catch {
    return ['That file is not JSON.'];
  }
  const groups =
    typeof raw === 'object' && raw !== null
      ? Object.fromEntries(
          Object.entries(raw).filter(([k]) =>
            ['geometry', 'material', 'placement', 'environment', 'wear'].includes(k),
          ),
        )
      : {};
  const s = store.get();
  const overrides = prune(s.presetName, sanitizeOverrides(groups, notices));
  store.set({ ...s, overrides });
  return notices;
}

export function CodePanel(): ReactNode {
  const [flavor, setFlavor] = useState<Flavor>('react');
  const [scoped, setScoped] = useState(true);
  const [copied, setCopied] = useState(false);
  const [importNotes, setImportNotes] = useState<string[] | null>(null);
  const preset = useStore((s) => s.presetName);
  const overrides = useStore((s) => s.overrides);
  const rendering = useStore((s) => s.rendering);
  const interaction = useStore((s) => s.view.interaction);

  const input: SnippetInput = { preset, overrides, rendering, interaction, scoped };
  const code = flavor === 'react' ? reactSnippet(input) : vanillaSnippet(input);

  return (
    <div className={styles.code} data-testid="code-panel">
      <section className={styles.section}>
        <div className={styles.codeBar}>
          <fieldset className={styles.segmented} aria-label="Flavour">
            {(['react', 'vanilla'] as const).map((f) => (
              <label key={f}>
                <input
                  type="radio"
                  name="flavor"
                  checked={flavor === f}
                  onChange={() => setFlavor(f)}
                  data-testid={`flavor-${f}`}
                />
                {f === 'react' ? 'React' : 'Vanilla JS'}
              </label>
            ))}
          </fieldset>
          <fieldset className={styles.segmented} aria-label="Browsers">
            <label>
              <input type="radio" name="scoped" checked={scoped} onChange={() => setScoped(true)} />
              Cross-browser
            </label>
            <label>
              <input type="radio" name="scoped" checked={!scoped} onChange={() => setScoped(false)} />
              Chromium only
            </label>
          </fieldset>
        </div>
        <pre className={styles.snippet} data-testid="snippet">
          <code>{code}</code>
        </pre>
        <div className={styles.copyRow}>
          <button
            type="button"
            className={`${styles.button} ${styles.primary}`}
            onClick={async () => {
              await navigator.clipboard.writeText(code).catch(() => undefined);
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
          <p className={styles.hint}>
            {scoped
              ? 'The lens magnifies what is inside the scope, in every browser.'
              : 'Whole-page refraction: Chromium only. Firefox and Safari render nothing without a scope.'}
            {rendering.layers && ' The debug layer toggles are not included.'}
          </p>
        </div>
      </section>
      <section className={styles.section}>
        <h3>Preset JSON</h3>
        <p className={styles.hint}>
          Presets are plain JSON: pass one as <code>preset</code> instead of a name.
        </p>
        <div className={styles.codeBar}>
          <button type="button" className={styles.button} onClick={exportPreset}>
            Download preset
          </button>
          <label className={styles.button}>
            Load preset…
            <input
              type="file"
              accept="application/json,.json"
              className="visually-hidden"
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                if (file) setImportNotes(await importPreset(file));
              }}
            />
          </label>
        </div>
        {importNotes && (
          <p className={styles.hint} role="status">
            {importNotes.length === 0 ? 'Loaded.' : `Loaded, with problems: ${importNotes.join('; ')}`}
          </p>
        )}
      </section>
    </div>
  );
}
