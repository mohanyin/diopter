/**
 * Live figures for /docs/how-it-works: the ray diagram and the map viewers for an example lens. Every figure on
 * the page shares one example (a preset and a height), so changing it in one figure updates them all.
 */
import { computeOptics, type ParamsInput, type PresetName, presets } from '@mohanyin/diopter';
import { type ReactNode, useId, useSyncExternalStore } from 'react';
import { PRESET_NAMES, presetLabel, toMm } from '../lib/params';
import { encodeState } from '../lib/url';
import { Link } from '../router';
import { type MapKind, MapViewers } from './MapViewers';
import { orientationText, RayDiagram } from './RayDiagram';
import styles from './viz.module.css';

interface Example {
  preset: PresetName;
  /** mm, or null for the preset's own height. */
  height: number | null;
}

let example: Example = { preset: 'reading-glass', height: null };
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
function setExample(next: Example): void {
  example = next;
  for (const l of listeners) l();
}
const useExample = (): Example =>
  useSyncExternalStore(
    subscribe,
    () => example,
    () => example,
  );

function exampleInput(e: Example): ParamsInput {
  return e.height === null ? { preset: e.preset } : { preset: e.preset, placement: { height: e.height } };
}

const fmt = (v: number, digits = 1) => (Number.isFinite(v) ? v.toFixed(digits) : '∞');

/** The example lens picker: preset, height (up to past its flip height) and a link to the playground. */
function ExamplePicker(): ReactNode {
  const e = useExample();
  const id = useId();
  const own = toMm(presets[e.preset].placement.height);
  const height = e.height ?? own;
  const flip = computeOptics({ preset: e.preset }).flipHeightMm;
  const max = Math.ceil(Math.max(20, 2 * own, Number.isFinite(flip) && flip > 0 ? 1.5 * flip : 0));
  const query = encodeState({
    preset: e.preset,
    overrides: e.height === null ? {} : { placement: { height: e.height } },
    rendering: {},
    tab: 'text',
  });
  return (
    <div className={styles.picker}>
      <label>
        <span>Example lens</span>
        <select
          value={e.preset}
          onChange={(ev) => setExample({ preset: ev.currentTarget.value as PresetName, height: null })}
        >
          {PRESET_NAMES.map((name) => (
            <option key={name} value={name}>
              {presetLabel(name)}
            </option>
          ))}
        </select>
      </label>
      <label htmlFor={id}>
        <span>Height</span>
        <input
          id={id}
          type="range"
          min={0}
          max={max}
          step={0.5}
          value={Math.min(height, max)}
          onChange={(ev) => setExample({ ...e, height: ev.currentTarget.valueAsNumber })}
        />
        <output className={styles.pickerValue}>{fmt(height)} mm</output>
      </label>
      <Link href={`/${query}`}>Open in the playground</Link>
    </div>
  );
}

/** The live ray diagram for the example lens, with its orientation in words. */
export function RayFigure(): ReactNode {
  const e = useExample();
  const input = exampleInput(e);
  const optics = computeOptics(input);
  return (
    <figure className={styles.figure} data-testid="ray-figure">
      <ExamplePicker />
      <div className={styles.figureRays}>
        <RayDiagram input={input} />
      </div>
      <figcaption>
        {orientationText(optics)}. Red, green and blue rays add up to white where they coincide; dispersion
        shows as coloured fringes.
        {Number.isFinite(optics.flipHeightMm) &&
          optics.flipHeightMm > 0 &&
          ` F marks the flip height, ${fmt(optics.flipHeightMm)} mm below the lens.`}
      </figcaption>
    </figure>
  );
}

/** Map viewers for the example lens. */
export function MapFigure({ kinds }: { kinds: MapKind[] }): ReactNode {
  const e = useExample();
  return (
    <figure className={styles.figure} data-testid="map-figure">
      <ExamplePicker />
      <MapViewers
        input={exampleInput(e)}
        kinds={kinds}
        captions="long"
        className={`${styles.figureMaps} ${kinds.length === 1 ? styles.single : ''}`}
      />
    </figure>
  );
}
