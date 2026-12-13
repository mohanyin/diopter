/**
 * The Debug tab (DEMO-S1): which rendering mode is running (and a switch to the other one), the Layers panel
 * (core's `rendering.layers`), the FPS meter and the map viewers. Loaded on demand (it pulls in
 * `@mohanyin/diopter/debug`) and mounted only while its tab is shown, so the FPS loop and the maps cost nothing
 * otherwise.
 */
import type { Layers } from '@mohanyin/diopter';
import { type ReactNode, useMemo } from 'react';
import {
  fullLayers,
  LAYER_KEYS,
  REFLECTIONS_ONLY,
  REFRACTION_ONLY,
  sparseLayers,
  stableJson,
  toParamsInput,
} from '../lib/params';
import { actions, dispatch, useStore } from '../lib/store';
import { Link } from '../router';
import { LAYER_FIELDS } from '../schema';
import { MapViewers } from '../viz/MapViewers';
import styles from './Debug.module.css';
import { FpsMeter } from './FpsMeter';
import { getSupport } from './Toolbar';

const VIEWS: { id: string; label: string; layers: Partial<Layers> }[] = [
  { id: 'all', label: 'All layers', layers: {} },
  { id: 'reflections', label: 'Reflections only', layers: REFLECTIONS_ONLY },
  { id: 'refraction', label: 'Refraction only', layers: REFRACTION_ONLY },
];

/** Plain-words summary of `detectSupport()` and the lens's status (04-demo §6), with the mode switch. */
function ModeSection(): ReactNode {
  const status = useStore((s) => s.lens.status);
  const unsupported = useStore((s) => s.lens.unsupported);
  const mode = useStore((s) => s.rendering.mode);
  const s = getSupport();
  const shown = unsupported ? 'none' : (status?.mode ?? 'pending');
  const setMode = (m: 'scope' | 'mirror' | undefined) => dispatch(actions.setField, 'rendering.mode', m);

  let body: ReactNode;
  if (unsupported || (!s.scope && !s.backdrop)) {
    body = <p className={styles.hint}>The lens can't run in this browser.</p>;
  } else if (s.engine === 'chromium') {
    body = (
      <>
        <p className={styles.text}>
          <b>{mode === 'scope' ? 'Scope mode (the fallback).' : 'Backdrop mode.'}</b>{' '}
          {mode === 'scope'
            ? 'This is what Firefox and Safari users see.'
            : "In your own pages the lens can magnify the whole page; here it's clipped to the stage so every browser matches."}
        </p>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={mode === 'scope'}
            onChange={(e) => setMode(e.currentTarget.checked ? 'scope' : undefined)}
          />
          Show the Firefox/Safari fallback
        </label>
      </>
    );
  } else {
    body = (
      <>
        <p className={styles.text}>
          <b>{mode === 'mirror' ? 'Mirror mode.' : 'Scope mode.'}</b> The lens magnifies the demo area only.{' '}
          <Link href="/docs/browsers">Browser support</Link>
        </p>
        {s.mirror && (
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={mode === 'mirror'}
              onChange={(e) => setMode(e.currentTarget.checked ? 'mirror' : undefined)}
            />
            Mirror mode (keeps fixed content working)
          </label>
        )}
      </>
    );
  }
  return (
    <section className={styles.section} data-testid="support" data-mode={shown} data-engine={s.engine}>
      <h3>Rendering mode</h3>
      {body}
      {!s.webgl2 && <p className={styles.hint}>No WebGL2: the lens refracts but shows no reflections.</p>}
    </section>
  );
}

export function LayersPanel(): ReactNode {
  const layers = useStore((s) => s.rendering.layers);
  const overlay = useStore((s) => s.lens.status?.overlay);
  const full = fullLayers(layers);
  const current = stableJson(sparseLayers(layers) ?? {});
  return (
    <section className={styles.section}>
      <fieldset className={styles.layers} data-testid="layers-panel">
        <legend>Layers</legend>
        {LAYER_KEYS.map((k) => (
          <label key={k} className={styles.check} title={LAYER_FIELDS[k].help}>
            <input
              type="checkbox"
              checked={full[k]}
              onChange={(e) => dispatch(actions.setField, `rendering.layers.${k}`, e.currentTarget.checked)}
              data-testid={`layer-${k}`}
            />
            {LAYER_FIELDS[k].label}
          </label>
        ))}
        <div className={styles.views}>
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              className={styles.chip}
              aria-pressed={current === stableJson(v.layers)}
              onClick={() => dispatch(actions.setLayers, v.layers)}
            >
              {v.label}
            </button>
          ))}
        </div>
        {(!full.refraction || (overlay === false && full.reflections)) && (
          <p className={styles.hint}>
            {!full.refraction && 'Refraction off: the glass is black, so the other layers show alone.'}
            {overlay === false &&
              full.reflections &&
              ' No WebGL2 here, so the reflection layer isn’t running.'}
          </p>
        )}
      </fieldset>
    </section>
  );
}

function LiveMaps(): ReactNode {
  const presetName = useStore((s) => s.presetName);
  const overrides = useStore((s) => s.overrides);
  const input = useMemo(() => toParamsInput(presetName, overrides, {}), [presetName, overrides]);
  return (
    <section className={styles.section}>
      <h3>Maps</h3>
      <MapViewers input={input} className={styles.maps} />
    </section>
  );
}

export function DebugPanel(): ReactNode {
  return (
    <div className={styles.panel} data-testid="debug-panel">
      <ModeSection />
      <LayersPanel />
      <section className={styles.section}>
        <h3>Frame rate</h3>
        <FpsMeter />
      </section>
      <LiveMaps />
    </div>
  );
}

export default DebugPanel;
