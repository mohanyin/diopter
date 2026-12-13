/**
 * The Parameters tab (DEMO-M1, 04-demo §4): the ray diagram and readouts pinned on top (RayPanel), then the preset
 * and schema-driven controls for every lens parameter, grouped, in a scrolling list.
 */
import { type Light, presets } from '@mohanyin/diopter';
import { type ReactNode, useMemo } from 'react';
import {
  type DisplayUnit,
  effective,
  type FullLens,
  getAt,
  isOverridden,
  isPresetName,
  NEW_DIRECTIONAL,
  NEW_POSITIONAL,
  type Overrides,
  PRESET_NAMES,
  presetLabel,
  type RenderingInput,
  toMm,
} from '../lib/params';
import { actions, dispatch, isCustom, type State, useStore } from '../lib/store';
import { type Field, fieldsIn, GROUPS, type Group, LIGHT_FIELDS, type SubField } from '../schema';
import styles from './Controls.module.css';
import {
  ColorControl,
  LengthControl,
  NumberControl,
  SelectControl,
  SubFieldControl,
  ToggleControl,
} from './fields';
import { LightEditor } from './LightEditor';
import { RayPanel } from './RayPanel';

const MAX_LIGHTS = 8;
const set = (path: string, value: unknown) => dispatch(actions.setField, path, value);

interface Ctx {
  lens: FullLens;
  overrides: Overrides;
  rendering: RenderingInput;
  presetName: State['presetName'];
  units: DisplayUnit;
}

function fieldValue(field: Field, ctx: Ctx): unknown {
  if (field.path.startsWith('rendering.')) {
    const key = field.path.slice('rendering.'.length) as keyof RenderingInput;
    return ctx.rendering[key] ?? (key === 'quality' ? 'high' : 'auto');
  }
  return getAt(ctx.lens, field.path);
}

function overridden(field: Field, ctx: Ctx): boolean {
  if (field.path.startsWith('rendering.')) return getAt(ctx.rendering, field.path.slice(10)) !== undefined;
  return isOverridden(ctx.overrides, field.path);
}

/** The name shown by a material/environment picker: the override's name, the preset's name, or "custom". */
function namedValue(group: 'material' | 'environment', ctx: Ctx): string {
  const over = ctx.overrides[group];
  if (typeof over === 'string') return over;
  if (over !== undefined) return 'custom';
  const base = presets[ctx.presetName][group];
  return typeof base === 'string' ? base : 'custom';
}

function FieldControl({ field, ctx }: { field: Field; ctx: Ctx }): ReactNode {
  const value = fieldValue(field, ctx);
  const chrome = {
    label: field.label,
    help: field.help,
    overridden: overridden(field, ctx),
    onReset: () => set(field.path, undefined),
  };
  switch (field.kind) {
    case 'number':
      return (
        <NumberControl {...chrome} spec={field} value={Number(value)} onChange={(v) => set(field.path, v)} />
      );
    case 'length':
      return (
        <LengthControl
          {...chrome}
          spec={field}
          value={value}
          units={ctx.units}
          onChange={(v) => set(field.path, v)}
        />
      );
    case 'enum':
      return (
        <SelectControl
          {...chrome}
          options={field.options}
          value={String(value)}
          disabled={field.disabled}
          onChange={(v) => set(field.path, v)}
        />
      );
    case 'named':
      return (
        <SelectControl
          {...chrome}
          options={field.options}
          value={namedValue(field.path as 'material' | 'environment', ctx)}
          onChange={(v) => set(field.path, v)}
        />
      );
    case 'color':
      return <ColorControl {...chrome} value={value} onChange={(v) => set(field.path, v)} />;
    case 'toggle':
      return <ToggleControl {...chrome} value={Boolean(value)} onChange={(v) => set(field.path, v)} />;
    case 'optional': {
      const on = value !== null && value !== undefined;
      const sub = (f: SubField) => (
        <SubFieldControl
          key={f.key}
          field={f}
          value={value}
          units={ctx.units}
          onChange={(v) => set(field.path, v)}
        />
      );
      return (
        <ToggleControl {...chrome} value={on} onChange={(v) => set(field.path, v ? field.whenOn : null)}>
          {field.scalar ? sub(field.scalar) : field.fields.map(sub)}
        </ToggleControl>
      );
    }
    case 'union': {
      const current = field.match(value);
      const option = field.options.find((o) => o.value === current);
      return (
        <div className={styles.union}>
          <SelectControl
            {...chrome}
            options={field.options}
            value={current}
            onChange={(v) => {
              const next = field.options.find((o) => o.value === v);
              if (next) set(field.path, next.make(value));
            }}
          />
          {option && option.fields.length > 0 && (
            <div className={styles.sub}>
              {option.fields.map((f) =>
                f.key === '' ? (
                  // A signed scalar (a concave radius is negative): edit the magnitude, keep the sign.
                  <SubFieldControl
                    key="value"
                    field={f}
                    value={Math.abs(toMm(value))}
                    units={ctx.units}
                    onChange={(v) => set(field.path, (Math.sign(toMm(value)) || 1) * Number(v))}
                  />
                ) : (
                  <SubFieldControl
                    key={f.key}
                    field={f}
                    value={value}
                    units={ctx.units}
                    onChange={(v) => set(field.path, v)}
                  />
                ),
              )}
            </div>
          )}
        </div>
      );
    }
    case 'lights':
      return <LightsControl lights={value as Light[]} overridden={chrome.overridden} units={ctx.units} />;
  }
}

/** Positional x/y as a percentage of the viewport (px values are converted for display). */
function percentOf(v: unknown, axis: 'x' | 'y'): number {
  if (typeof v === 'string' && v.endsWith('%')) return Number.parseFloat(v);
  const size = axis === 'x' ? window.innerWidth : window.innerHeight;
  return typeof v === 'number' && size > 0 ? (v / size) * 100 : 50;
}

function LightCard({
  light,
  index,
  onChange,
  onRemove,
  units,
}: {
  light: Light;
  index: number;
  onChange: (l: Light) => void;
  onRemove: () => void;
  units: DisplayUnit;
}): ReactNode {
  const fields: SubField[] = LIGHT_FIELDS[light.type];
  return (
    <fieldset className={styles.light}>
      <legend>
        Light {index + 1}
        <select
          aria-label={`Light ${index + 1} type`}
          value={light.type}
          onChange={(e) =>
            onChange(e.currentTarget.value === 'positional' ? NEW_POSITIONAL : NEW_DIRECTIONAL)
          }
        >
          <option value="directional">Directional</option>
          <option value="positional">Positional</option>
        </select>
        <button
          type="button"
          className={styles.reset}
          onClick={onRemove}
          aria-label={`Remove light ${index + 1}`}
        >
          Remove
        </button>
      </legend>
      {fields.map((f) => {
        if (light.type === 'positional' && (f.key === 'x' || f.key === 'y')) {
          const axis = f.key;
          return (
            <SubFieldControl
              key={f.key}
              field={f}
              value={percentOf(light[axis], axis)}
              units={units}
              onChange={(v) => onChange({ ...light, [axis]: `${Number(v)}%` })}
            />
          );
        }
        return (
          <SubFieldControl
            key={f.key}
            field={f}
            value={light}
            units={units}
            onChange={(v) => onChange(v as Light)}
          />
        );
      })}
    </fieldset>
  );
}

function LightsControl({
  lights,
  overridden,
  units,
}: {
  lights: Light[];
  overridden: boolean;
  units: DisplayUnit;
}): ReactNode {
  const update = (next: Light[]) => set('environment.lights', next);
  return (
    <div className={styles.field}>
      <div className={styles.head}>
        <span className={styles.label}>
          Lights ({lights.length})
          {overridden && <span className={styles.dot} title="Changed from the preset" />}
        </span>
        {overridden && (
          <button type="button" className={styles.reset} onClick={() => set('environment.lights', undefined)}>
            Reset
          </button>
        )}
        <p className={styles.help}>
          Directional lights live at infinity; positional lights sit over the viewport.
        </p>
      </div>
      <LightEditor lights={lights} onChange={update} />
      {lights.map((l, i) => (
        <LightCard
          // biome-ignore lint/suspicious/noArrayIndexKey: lights have no identity beyond their position
          key={i}
          light={l}
          index={i}
          units={units}
          onChange={(next) => update(lights.map((x, j) => (j === i ? next : x)))}
          onRemove={() => update(lights.filter((_, j) => j !== i))}
        />
      ))}
      <div className={styles.row}>
        <button
          type="button"
          className={styles.add}
          disabled={lights.length >= MAX_LIGHTS}
          onClick={() => update([...lights, NEW_DIRECTIONAL])}
        >
          Add directional
        </button>
        <button
          type="button"
          className={styles.add}
          disabled={lights.length >= MAX_LIGHTS}
          onClick={() => update([...lights, NEW_POSITIONAL])}
        >
          Add positional
        </button>
      </div>
    </div>
  );
}

const UNITS: DisplayUnit[] = ['mm', 'in', 'px'];
const CUSTOM = '__custom';

/** The preset (with the "Custom (from …)" fork, DEMO-M2): its own section at the top of the list. */
function PresetSection(): ReactNode {
  const presetName = useStore((s) => s.presetName);
  const custom = useStore(isCustom);
  return (
    <details className={styles.group} open data-group="Preset">
      <summary>Preset</summary>
      <div className={styles.groupBody}>
        <div className={styles.field}>
          <select
            className={styles.select}
            aria-label="Preset"
            value={custom ? CUSTOM : presetName}
            onChange={(e) => {
              const v = e.currentTarget.value;
              if (isPresetName(v)) dispatch(actions.choosePreset, v);
            }}
            data-testid="preset"
          >
            {custom && <option value={CUSTOM}>Custom (from {presetLabel(presetName)})</option>}
            {PRESET_NAMES.map((name) => (
              <option key={name} value={name}>
                {presetLabel(name)}
              </option>
            ))}
          </select>
          {custom && (
            <p className={styles.help}>
              Edited from {presetLabel(presetName)}.{' '}
              <button
                type="button"
                className={styles.inlineReset}
                onClick={() => dispatch(actions.choosePreset, presetName)}
              >
                Reset to the preset
              </button>
            </p>
          )}
        </div>
      </div>
    </details>
  );
}

function GroupSection({ group, ctx }: { group: Group; ctx: Ctx }): ReactNode {
  return (
    <details className={styles.group} open data-group={group}>
      <summary>{group}</summary>
      <div className={styles.groupBody}>
        {fieldsIn(group).map((f) => (
          <FieldControl key={f.path} field={f} ctx={ctx} />
        ))}
      </div>
    </details>
  );
}

function UnitsRow(): ReactNode {
  const units = useStore((s) => s.view.units);
  return (
    <div className={styles.top}>
      <span className={styles.topTitle}>Lengths in</span>
      <fieldset className={styles.segmented} aria-label="Length units">
        {UNITS.map((u) => (
          <label key={u}>
            <input
              type="radio"
              name="units"
              value={u}
              checked={units === u}
              onChange={() => dispatch(actions.setView, { units: u })}
            />
            {u}
          </label>
        ))}
      </fieldset>
    </div>
  );
}

export function ParametersPanel(): ReactNode {
  const presetName = useStore((s) => s.presetName);
  const overrides = useStore((s) => s.overrides);
  const rendering = useStore((s) => s.rendering);
  const units = useStore((s) => s.view.units);
  const lens = useMemo(() => effective(presetName, overrides), [presetName, overrides]);
  const ctx: Ctx = { lens, overrides, rendering, presetName, units };
  return (
    <div className={styles.parameters}>
      <RayPanel />
      <div className={styles.list} data-testid="parameter-list">
        <UnitsRow />
        <PresetSection />
        {GROUPS.map((g) => (
          <GroupSection key={g} group={g} ctx={ctx} />
        ))}
      </div>
    </div>
  );
}
