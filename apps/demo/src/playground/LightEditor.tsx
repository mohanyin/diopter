/**
 * The light editor (DEMO-S3), above the numeric light list in the Environment group.
 *
 * - Top view: the sky seen from above. Angle = azimuth (0° = the top of the viewport, clockwise), distance from
 *   the middle = 90° − elevation. Directional lights are round dots sized by `sizeDeg`; positional lights are
 *   squares placed in the direction they're seen from the viewport centre (dragging one moves it over the
 *   viewport and keeps its height). Clicking the disc moves the selected light there.
 * - Side view of the selected light: a directional light slides along the elevation arc; a positional light is
 *   dragged in the (distance, height) plane.
 * - Alt-drag on the stage moves the nearest positional light to the pointer (`useAltDragLights`).
 *
 * Every edit goes through the store like any other control, so it forks the preset to Custom.
 */
import type { Light } from '@mohanyin/diopter';
import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import {
  coordPx,
  directionOf,
  discDirection,
  discPoint,
  MIN_POSITIONAL_HEIGHT_MM,
  positionalPlace,
  type Viewport,
  withDirection,
  withGroundPoint,
} from '../lib/lights';
import { effective } from '../lib/params';
import { actions, dispatch, store } from '../lib/store';
import styles from './LightEditor.module.css';

const viewport = (): Viewport => ({ width: window.innerWidth || 1, height: window.innerHeight || 1 });
const fmt = (v: number) => String(Math.round(v));

/** Pointer position in an SVG's viewBox units. */
function svgPoint(
  svg: SVGSVGElement,
  e: { clientX: number; clientY: number },
  vbWidth: number,
  vbHeight: number,
) {
  const r = svg.getBoundingClientRect();
  return { x: ((e.clientX - r.left) / r.width) * vbWidth, y: ((e.clientY - r.top) / r.height) * vbHeight };
}

function describe(light: Light, index: number, vp: Viewport): string {
  const d = directionOf(light, vp);
  const kind = light.type === 'directional' ? 'directional' : 'positional';
  return `Light ${index + 1}, ${kind}: azimuth ${fmt(d.azimuthDeg)}°, elevation ${fmt(d.elevationDeg)}°`;
}

// ── Top view ─────────────────────────────────────────────────────────────────

const TOP = 200;
const C = TOP / 2;
const R = 84;

function TopView({
  lights,
  selected,
  onSelect,
  onMove,
}: {
  lights: Light[];
  selected: number;
  onSelect: (i: number) => void;
  onMove: (i: number, azimuthDeg: number, elevationDeg: number) => void;
}): ReactNode {
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<number | null>(null);
  const vp = viewport();

  const moveTo = (i: number, e: { clientX: number; clientY: number }) => {
    const svg = svgRef.current;
    if (!svg) return;
    const p = svgPoint(svg, e, TOP, TOP);
    const d = discDirection(p.x - C, p.y - C, R);
    onMove(i, d.azimuthDeg, d.elevationDeg);
  };

  const start = (i: number, e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    svgRef.current?.setPointerCapture(e.pointerId);
    drag.current = i;
    onSelect(i);
  };

  const onKey = (i: number, e: KeyboardEvent) => {
    const d = directionOf(lights[i]!, vp);
    const step = e.shiftKey ? 1 : 5;
    const next: Record<string, [number, number]> = {
      ArrowLeft: [d.azimuthDeg - step, d.elevationDeg],
      ArrowRight: [d.azimuthDeg + step, d.elevationDeg],
      ArrowUp: [d.azimuthDeg, Math.min(90, d.elevationDeg + step)],
      ArrowDown: [d.azimuthDeg, Math.max(0, d.elevationDeg - step)],
    };
    const to = next[e.key];
    if (!to) return;
    e.preventDefault();
    onSelect(i);
    onMove(i, to[0], to[1]);
  };

  return (
    <svg
      ref={svgRef}
      className={`${styles.view} ${styles.top}`}
      viewBox={`0 0 ${TOP} ${TOP}`}
      data-testid="light-top-view"
      aria-label="Lights seen from above: angle is the azimuth, distance from the middle is 90° minus the elevation"
      onPointerDown={(e) => {
        // A click on the disc moves the selected light there.
        if (selected < 0 || e.button !== 0) return;
        start(selected, e);
        moveTo(selected, e);
      }}
      onPointerMove={(e) => {
        if (drag.current !== null) moveTo(drag.current, e);
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
    >
      <circle className={styles.sky} cx={C} cy={C} r={R} />
      {[30, 60].map((el) => (
        <circle key={el} className={styles.ring} cx={C} cy={C} r={(R * (90 - el)) / 90} />
      ))}
      <line className={styles.ring} x1={C - R} x2={C + R} y1={C} y2={C} />
      <line className={styles.ring} x1={C} x2={C} y1={C - R} y2={C + R} />
      <text className={styles.tick} x={C + 3} y={C - (R * 60) / 90 - 2}>
        30°
      </text>
      <text className={styles.tick} x={C + 3} y={C - (R * 30) / 90 - 2}>
        60°
      </text>
      <text className={styles.tick} x={C} y={9} textAnchor="middle">
        top of viewport
      </text>
      {/* Size glows first, in their own layer: overhead lights bunch up at the centre, and a big softbox's glow
          mustn't cover (or catch the pointer for) another light's dot. */}
      <g className={styles.glows}>
        {lights.map((light, i) => {
          const d = directionOf(light, vp);
          const p = discPoint(d.azimuthDeg, d.elevationDeg, R);
          const glow = Math.min(R / 2, Math.max(6, ((d.sizeDeg / 2) * R) / 90));
          return (
            <circle
              // biome-ignore lint/suspicious/noArrayIndexKey: lights have no identity beyond their position
              key={i}
              className={styles.glow}
              cx={C + p.x}
              cy={C + p.y}
              r={glow}
              style={{ fill: light.color ?? '#ffffff' }}
            />
          );
        })}
      </g>
      {lights.map((light, i) => {
        const d = directionOf(light, vp);
        const p = discPoint(d.azimuthDeg, d.elevationDeg, R);
        const x = C + p.x;
        const y = C + p.y;
        const color = light.color ?? '#ffffff';
        return (
          // biome-ignore lint/a11y/useSemanticElements: an SVG handle can't be a <button>
          <g
            // biome-ignore lint/suspicious/noArrayIndexKey: lights have no identity beyond their position
            key={i}
            role="button"
            tabIndex={0}
            className={`${styles.handle} ${i === selected ? styles.selected : ''}`}
            aria-label={`${describe(light, i, vp)}. Drag, or use the arrow keys: left and right turn it, up and down raise and lower it.`}
            aria-pressed={i === selected}
            data-testid={`light-handle-${i}`}
            onPointerDown={(e) => start(i, e)}
            onKeyDown={(e) => onKey(i, e)}
            onFocus={() => onSelect(i)}
          >
            {light.type === 'directional' ? (
              <circle className={styles.dot} cx={x} cy={y} r={5.5} style={{ fill: color }} />
            ) : (
              <rect
                className={styles.dot}
                x={x - 5}
                y={y - 5}
                width={10}
                height={10}
                style={{ fill: color }}
              />
            )}
            <text className={styles.num} x={x + 8} y={y - 7}>
              {i + 1}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

// ── Side view ────────────────────────────────────────────────────────────────

const SW = 300;
const SH = 104;
const GROUND = SH - 14;

function SideView({ light, onChange }: { light: Light; onChange: (l: Light) => void }): ReactNode {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragging = useRef(false);
  const vp = viewport();
  const dir = directionOf(light, vp);
  // Positional: one scale for both axes (so the drawn angle is the real elevation), frozen while dragging.
  const place = light.type === 'positional' ? positionalPlace(light, vp) : null;
  const distance = place ? Math.hypot(place.dx, place.dy) : 0;
  const liveExtent = place ? Math.max(500, 1.25 * Math.max(place.heightMm, distance / 3.5)) : 1;
  const frozen = useRef(liveExtent);
  if (!dragging.current) frozen.current = liveExtent;
  const scale = (GROUND - 16) / frozen.current; // px per mm
  const ox = 16;

  const moveTo = (e: { clientX: number; clientY: number }) => {
    const svg = svgRef.current;
    if (!svg) return;
    const p = svgPoint(svg, e, SW, SH);
    if (light.type === 'directional') {
      const el = (Math.atan2(GROUND - p.y, Math.abs(p.x - SW / 2)) * 180) / Math.PI;
      onChange(withDirection(light, dir.azimuthDeg, Math.min(90, Math.max(0, el)), vp));
    } else {
      const d = Math.max(0, (p.x - ox) / scale);
      const h = Math.max(MIN_POSITIONAL_HEIGHT_MM, (GROUND - p.y) / scale);
      onChange(withGroundPoint(light, d, dir.azimuthDeg, h, vp));
    }
  };

  let handle: { x: number; y: number };
  let body: ReactNode;
  if (light.type === 'directional') {
    const r = GROUND - 14;
    const a = (dir.elevationDeg * Math.PI) / 180;
    handle = { x: SW / 2 + r * Math.cos(a), y: GROUND - r * Math.sin(a) };
    body = (
      <>
        <path
          className={styles.ring}
          d={`M${SW / 2 - r} ${GROUND}A${r} ${r} 0 0 1 ${SW / 2 + r} ${GROUND}`}
        />
        <line className={styles.ray} x1={SW / 2} y1={GROUND} x2={handle.x} y2={handle.y} />
        <text className={styles.tick} x={SW / 2 - r} y={14}>
          elevation {fmt(dir.elevationDeg)}°
        </text>
      </>
    );
  } else {
    handle = { x: ox + distance * scale, y: GROUND - (place?.heightMm ?? 0) * scale };
    body = (
      <>
        <line className={styles.ray} x1={ox} y1={GROUND} x2={handle.x} y2={handle.y} />
        <line className={styles.ring} x1={handle.x} y1={GROUND} x2={handle.x} y2={handle.y} />
        <text className={styles.tick} x={ox} y={14}>
          height {fmt(place?.heightMm ?? 0)} mm · elevation {fmt(dir.elevationDeg)}°
        </text>
        <text className={styles.tick} x={ox} y={SH - 2}>
          viewport centre
        </text>
      </>
    );
  }

  return (
    <svg
      ref={svgRef}
      className={styles.view}
      viewBox={`0 0 ${SW} ${SH}`}
      data-testid="light-side-view"
      aria-label={
        light.type === 'directional'
          ? 'Side view: drag the light along the arc to change its elevation'
          : 'Side view: drag the light to change its height and its distance from the viewport centre'
      }
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        svgRef.current?.setPointerCapture(e.pointerId);
        dragging.current = true;
        moveTo(e);
      }}
      onPointerMove={(e) => {
        if (dragging.current) moveTo(e);
      }}
      onPointerUp={() => {
        dragging.current = false;
      }}
      onPointerCancel={() => {
        dragging.current = false;
      }}
    >
      <line className={styles.ground} x1={0} x2={SW} y1={GROUND} y2={GROUND} />
      {body}
      <circle
        className={`${styles.dot} ${styles.selected}`}
        cx={handle.x}
        cy={handle.y}
        r={6}
        style={{ fill: light.color ?? '#ffffff' }}
        data-testid="light-side-handle"
      />
    </svg>
  );
}

// ── The editor ───────────────────────────────────────────────────────────────

export function LightEditor({
  lights,
  onChange,
}: {
  lights: Light[];
  onChange: (next: Light[]) => void;
}): ReactNode {
  const [selected, setSelected] = useState(0);
  const sel = lights.length === 0 ? -1 : Math.min(selected, lights.length - 1);
  const replace = (i: number, l: Light) => onChange(lights.map((x, j) => (j === i ? l : x)));
  const hasPositional = lights.some((l) => l.type === 'positional');
  return (
    <div className={styles.editor} data-testid="light-editor">
      <div className={styles.views}>
        <TopView
          lights={lights}
          selected={sel}
          onSelect={setSelected}
          onMove={(i, az, el) => replace(i, withDirection(lights[i]!, az, el, viewport()))}
        />
        {sel >= 0 ? (
          <SideView light={lights[sel]!} onChange={(l) => replace(sel, l)} />
        ) : (
          <p className={styles.hint}>No lights: add one below.</p>
        )}
      </div>
      <p className={styles.hint}>
        {sel >= 0 && <>Light {sel + 1} selected. </>}
        Drag the dots; click the disc to move the selected light.
        {hasPositional && ' Alt-drag on the stage moves the nearest positional light.'}
      </p>
    </div>
  );
}

// ── Alt-drag on the stage ────────────────────────────────────────────────────

/**
 * Alt-drag on the stage moves the nearest positional light to the pointer (positional lights live in viewport
 * space, DEC-H). Listens on the window, in the capture phase, so nothing inside the stage changes.
 */
export function useAltDragLights(): void {
  useEffect(() => {
    const onDown = (e: globalThis.PointerEvent) => {
      if (!e.altKey || e.button !== 0) return;
      if (!(e.target instanceof Element) || !e.target.closest('[data-testid="stage"]')) return;
      const s = store.get();
      const lights = effective(s.presetName, s.overrides).environment.lights;
      const vp = viewport();
      let best = -1;
      let bestD = Number.POSITIVE_INFINITY;
      lights.forEach((l, i) => {
        if (l.type !== 'positional') return;
        const d = Math.hypot(coordPx(l.x, vp.width) - e.clientX, coordPx(l.y, vp.height) - e.clientY);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      });
      if (best < 0) return;
      e.preventDefault();
      e.stopPropagation();
      const move = (ev: { clientX: number; clientY: number }) => {
        const cur = store.get();
        const all = effective(cur.presetName, cur.overrides).environment.lights;
        const light = all[best];
        if (light?.type !== 'positional') return;
        const pct = (v: number, size: number) =>
          `${(Math.round((v / size) * 1000) / 10).toFixed(1)}%` as `${number}%`;
        const next: Light = { ...light, x: pct(ev.clientX, vp.width), y: pct(ev.clientY, vp.height) };
        dispatch(
          actions.setField,
          'environment.lights',
          all.map((l, j) => (j === best ? next : l)),
        );
      };
      move(e);
      const up = () => {
        window.removeEventListener('pointermove', move, true);
        window.removeEventListener('pointerup', up, true);
        window.removeEventListener('pointercancel', up, true);
      };
      window.addEventListener('pointermove', move, true);
      window.addEventListener('pointerup', up, true);
      window.addEventListener('pointercancel', up, true);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, []);
}
