/**
 * Field widgets for the schema-driven controls (04-demo §4): native inputs (range + number, select, color,
 * checkbox), so keyboard and screen-reader support come for free.
 */
import { type ReactNode, useId, useState } from 'react';
import { type DisplayUnit, mmFrom, mmTo, toMm } from '../lib/params';
import {
  fromSlider,
  type NumberSpec,
  type Option,
  roundTo,
  SLIDER_STEPS,
  type SubField,
  toSlider,
} from '../schema';
import styles from './Controls.module.css';

export interface FieldChrome {
  label: string;
  help?: string | undefined;
  /** Shows the "changed" dot and a reset button. */
  overridden?: boolean | undefined;
  onReset?: (() => void) | undefined;
}

function Head({ id, label, help, overridden, onReset }: FieldChrome & { id: string }): ReactNode {
  return (
    <div className={styles.head}>
      <label htmlFor={id} className={styles.label}>
        {label}
        {overridden && <span className={styles.dot} title="Changed from the preset" />}
      </label>
      {overridden && onReset && (
        <button
          type="button"
          className={styles.reset}
          onClick={onReset}
          aria-label={`Reset ${label} to the preset`}
        >
          Reset
        </button>
      )}
      {help && <p className={styles.help}>{help}</p>}
    </div>
  );
}

const format = (v: number, step: number): string => (Number.isFinite(v) ? String(roundTo(v, step)) : '');

/** A slider (on the spec's scale) plus a number box that accepts any value; core clamps what's invalid. */
export function NumberControl({
  spec,
  value,
  unit,
  onChange,
  ...chrome
}: FieldChrome & {
  spec: NumberSpec;
  value: number;
  unit?: string | undefined;
  onChange: (v: number) => void;
}): ReactNode {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const shown = format(value, spec.step);
  const suffix = unit ?? spec.unit;
  return (
    <div className={styles.field}>
      <Head id={id} {...chrome} />
      <div className={styles.row}>
        <input
          type="range"
          className={styles.range}
          min={0}
          max={SLIDER_STEPS}
          step={1}
          value={Number.isFinite(value) ? toSlider(value, spec) : 0}
          aria-label={chrome.label}
          aria-valuetext={`${shown}${suffix ? ` ${suffix}` : ''}`}
          onChange={(e) => onChange(fromSlider(e.currentTarget.valueAsNumber, spec))}
        />
        <input
          id={id}
          type="number"
          className={styles.number}
          inputMode="decimal"
          step={spec.step}
          value={draft ?? shown}
          onFocus={() => setDraft(shown)}
          onBlur={() => setDraft(null)}
          onChange={(e) => {
            setDraft(e.currentTarget.value);
            const v = e.currentTarget.valueAsNumber;
            if (Number.isFinite(v)) onChange(v);
          }}
        />
        {suffix && <span className={styles.unit}>{suffix}</span>}
      </div>
    </div>
  );
}

const UNIT_STEP: Record<DisplayUnit, number> = { mm: 0, in: 0.001, px: 0.1 };

/** A length (stored as mm), shown in the chosen display unit. */
export function LengthControl({
  spec,
  value,
  units,
  onChange,
  ...chrome
}: FieldChrome & {
  spec: NumberSpec;
  value: unknown;
  units: DisplayUnit;
  onChange: (mm: number) => void;
}): ReactNode {
  const shown: NumberSpec = {
    ...spec,
    min: mmTo(units, spec.min),
    max: mmTo(units, spec.max),
    step: UNIT_STEP[units] || spec.step,
    ...(spec.knee !== undefined ? { knee: mmTo(units, spec.knee) } : {}),
  };
  return (
    <NumberControl
      {...chrome}
      spec={shown}
      value={mmTo(units, toMm(value))}
      unit={units}
      onChange={(v) => onChange(Number(mmFrom(units, v).toPrecision(6)))}
    />
  );
}

export function SelectControl({
  options,
  value,
  onChange,
  disabled,
  ...chrome
}: FieldChrome & {
  options: Option[];
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean | undefined;
}): ReactNode {
  const id = useId();
  const known = options.some((o) => o.value === value);
  return (
    <div className={styles.field}>
      <Head id={id} {...chrome} />
      <select
        id={id}
        className={styles.select}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.currentTarget.value)}
      >
        {!known && (
          <option value={value} disabled>
            {value === 'custom' ? 'Custom' : value}
          </option>
        )}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** `#rgb`, `#rrggbb` and `rgb(r g b)` / `rgb(r, g, b)` → `#rrggbb` for <input type=color>. */
export function toHex(c: unknown): string {
  if (typeof c !== 'string') return '#ffffff';
  const s = c.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return `#${[...s.slice(1)].map((x) => x + x).join('')}`;
  const m = /^rgb\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*\)$/.exec(s);
  if (m) {
    return `#${m
      .slice(1, 4)
      .map((x) => Math.min(255, Number(x)).toString(16).padStart(2, '0'))
      .join('')}`;
  }
  return '#ffffff';
}

export function ColorControl({
  value,
  onChange,
  ...chrome
}: FieldChrome & { value: unknown; onChange: (v: string) => void }): ReactNode {
  const id = useId();
  const hex = toHex(value);
  return (
    <div className={styles.field}>
      <Head id={id} {...chrome} />
      <div className={styles.row}>
        <input
          id={id}
          type="color"
          className={styles.color}
          value={hex}
          onChange={(e) => onChange(e.currentTarget.value)}
        />
        <code className={styles.hex}>{hex}</code>
      </div>
    </div>
  );
}

export function ToggleControl({
  value,
  onChange,
  children,
  ...chrome
}: FieldChrome & { value: boolean; onChange: (v: boolean) => void; children?: ReactNode }): ReactNode {
  const id = useId();
  return (
    <div className={styles.field}>
      <div className={styles.head}>
        <label className={styles.toggle} htmlFor={id}>
          <input
            id={id}
            type="checkbox"
            checked={value}
            onChange={(e) => onChange(e.currentTarget.checked)}
          />
          {chrome.label}
          {chrome.overridden && <span className={styles.dot} title="Changed from the preset" />}
        </label>
        {chrome.overridden && chrome.onReset && (
          <button
            type="button"
            className={styles.reset}
            onClick={chrome.onReset}
            aria-label={`Reset ${chrome.label} to the preset`}
          >
            Reset
          </button>
        )}
        {chrome.help && <p className={styles.help}>{chrome.help}</p>}
      </div>
      {value && children && <div className={styles.sub}>{children}</div>}
    </div>
  );
}

/** One field of an object value (a sub-form). `key: ''` edits the value itself. */
export function SubFieldControl({
  field,
  value,
  units,
  onChange,
}: {
  field: SubField;
  value: unknown;
  units: DisplayUnit;
  onChange: (v: unknown) => void;
}): ReactNode {
  const v = field.key === '' ? value : (value as Record<string, unknown> | null)?.[field.key];
  const set = (x: unknown) =>
    onChange(field.key === '' ? x : { ...(value as Record<string, unknown>), [field.key]: x });
  switch (field.kind) {
    case 'number':
      return <NumberControl label={field.label} spec={field} value={Number(v)} onChange={set} />;
    case 'length':
      return <LengthControl label={field.label} spec={field} value={v} units={units} onChange={set} />;
    case 'color':
      return <ColorControl label={field.label} value={v} onChange={set} />;
    case 'enum':
      return <SelectControl label={field.label} options={field.options} value={String(v)} onChange={set} />;
  }
}
