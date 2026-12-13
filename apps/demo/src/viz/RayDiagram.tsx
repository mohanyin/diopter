/**
 * The ray diagram (DEMO-S2): a cross-section through the lens axis from core's `traceMeridional`, drawn as SVG
 * in CSS px (so strokes and labels keep their size at any zoom).
 *
 * The lens works like a viewer far above the page: each ray leaves the eye straight down, refracts through both
 * faces and lands on the page. Where it lands is what that point of the glass shows. Rays that cross the axis
 * before the page mean the image is flipped. It's pure: it re-renders from the params, in well under a
 * millisecond, and fills its container (give the container a size).
 *
 * Red, green and blue rays are always drawn, translucent on a dark ground and added together like light (each
 * channel's group blends with `plus-lighter`), so where they coincide they make white and dispersion shows as
 * coloured fringes.
 */
import {
  computeOptics,
  type DerivedOptics,
  type ParamsInput,
  resolveParams,
  traceMeridional,
} from '@mohanyin/diopter';
import { type ReactNode, useMemo } from 'react';
import { useElementSize } from './hooks';
import styles from './viz.module.css';

export interface RayDiagramProps {
  /** The lens: the same params `<Magnifier>` takes. */
  input: ParamsInput;
  /**
   * `figure` (default): eye at the top, page at the bottom, with labels. `panel`: an optical bench for the
   * sidebar, wide and short like a histogram: eye on the left, page on the right, only F labelled.
   */
  variant?: 'figure' | 'panel' | undefined;
  /** Rays across the diameter, per channel. Default 21. */
  rays?: number | undefined;
  className?: string | undefined;
}

export interface RayScene {
  trace: ReturnType<typeof traceMeridional>;
  optics: DerivedOptics;
  /** Lens radius and height above the page, mm. */
  radiusMm: number;
  heightMm: number;
}

/** Everything the diagram draws, from the params (exported for tests and the docs captions). */
export function rayScene(input: ParamsInput, rays = 21): RayScene {
  const { params } = resolveParams(input);
  return {
    trace: traceMeridional(input, { rays }),
    optics: computeOptics(input),
    radiusMm: params.geometry.diameterMm / 2,
    heightMm: params.placement.heightMm,
  };
}

const fmt = (v: number, digits = 1) => (Number.isFinite(v) ? v.toFixed(digits) : '∞');

/** One line of plain words about the image, for captions and the accessible name. */
export function orientationText(o: DerivedOptics): string {
  if (!Number.isFinite(o.focalLengthMm)) return 'Flat: the page is shown at its own size';
  if (o.inverted) return `Inverted, ${fmt(Math.abs(o.magnification), 2)}× (the page is past the flip height)`;
  if (o.focalLengthMm < 0) return `Upright and reduced, ${fmt(o.magnification, 2)}× (a diverging lens)`;
  return `Upright, ${fmt(o.magnification, 2)}×`;
}

const RAY_CLASS = [styles.rayR, styles.rayG, styles.rayB];
const PADS = {
  figure: { top: 26, right: 84, bottom: 14, left: 14 },
  panel: { top: 8, right: 10, bottom: 8, left: 8 },
};

export function RayDiagram({ input, variant = 'figure', rays = 21, className }: RayDiagramProps): ReactNode {
  const [ref, size] = useElementSize<HTMLDivElement>();
  const key = JSON.stringify(input);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` is the params' value; `input` may be a new object each render
  const scene = useMemo(() => rayScene(input, rays), [key, rays]);
  const { trace, optics, radiusMm: R, heightMm: h } = scene;
  const bench = variant === 'panel';
  const PAD = PADS[variant];

  const flip = optics.flipHeightMm;
  const flat = !Number.isFinite(optics.focalLengthMm);
  // The focal point is drawn when it's within reach of the page; a weak lens's is far below and gets a note.
  const showFocus = !flat && flip > 0 && flip <= Math.max(2 * h, 5 * R);

  // Scene bounds in mm (z up, 0 at the lens's lowest point, page at −h).
  const zTop = Math.max(
    ...trace.rays.map((r) => r.points[0]?.[1] ?? 0),
    ...trace.profile.map((p) => p.zFront),
  );
  const zBottom = Math.min(-h, showFocus ? -flip : 0) - Math.max(2, 0.04 * (h + R));
  let xMax = R * 1.08;
  for (const ray of trace.rays) {
    const last = ray.points[ray.points.length - 1];
    if (last && Math.abs(last[1] + h) < 1e-6)
      xMax = Math.max(xMax, Math.min(2.5 * R, Math.abs(last[0]) * 1.04));
  }

  const W = size.width;
  const H = size.height;
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const depth = zTop - zBottom;
  // The figure runs top to bottom (depth down the page); the panel runs left to right.
  const s = Math.max(
    0,
    bench ? Math.min(innerW / depth, innerH / (2 * xMax)) : Math.min(innerW / (2 * xMax), innerH / depth),
  );
  const ox = bench ? PAD.left + (innerW - depth * s) / 2 : PAD.left + innerW / 2;
  const oy = bench ? PAD.top + innerH / 2 : PAD.top;
  /** Screen position of a point `r` from the axis at height `z`. */
  const at = (r: number, z: number): [number, number] =>
    bench ? [ox + (zTop - z) * s, oy - r * s] : [ox + r * s, oy + (zTop - z) * s];
  const pts = (list: [number, number][]) =>
    list
      .map(([r, z]) => {
        const [x, y] = at(r, z);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

  const outline: [number, number][] = [
    ...[...trace.profile].reverse().map((p): [number, number] => [-p.r, p.zFront]),
    ...trace.profile.map((p): [number, number] => [p.r, p.zFront]),
    ...[...trace.profile].reverse().map((p): [number, number] => [p.r, p.zBack]),
    ...trace.profile.map((p): [number, number] => [-p.r, p.zBack]),
  ];
  /** Where a ray that reached the page would go if the page weren't there (shows where the rays cross). */
  const ghost = (points: [number, number][]): [number, number][] | null => {
    const a = points[points.length - 2];
    const b = points[points.length - 1];
    if (!a || !b || Math.abs(b[1] + h) > 1e-6 || a[1] <= b[1]) return null;
    const t = (b[1] - zBottom) / (a[1] - b[1]);
    return [b, [b[0] + (b[0] - a[0]) * t, zBottom]];
  };
  const [pageX, pageY] = at(0, -h);
  const [axisX, axisY] = at(0, 0);
  const [focusX, focusY] = at(0, -flip);
  const dimX = at(xMax, 0)[0] + 12;
  const label = `Ray diagram. ${trace.rays.length} rays (red, green and blue) through a ${fmt(2 * R)} mm lens, ${fmt(
    h,
  )} mm above the page. ${flat ? 'The lens is flat.' : `The image flips at ${fmt(flip)} mm.`} ${orientationText(
    optics,
  )}.`;

  return (
    <div ref={ref} className={`${styles.rayDiagram} ${bench ? styles.bench : ''} ${className ?? ''}`}>
      {W > 0 && H > 0 && (
        <svg
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={label}
          data-testid="ray-diagram"
          data-inverted={optics.inverted}
          data-rays={trace.rays.length}
        >
          <rect className={styles.ground} x={0} y={0} width={W} height={H} />
          {bench ? (
            <>
              <rect className={styles.paper} x={pageX} y={0} width={Math.max(0, W - pageX)} height={H} />
              <line className={styles.page} x1={pageX} x2={pageX} y1={0} y2={H} />
              <line className={styles.axis} x1={0} x2={W} y1={axisY} y2={axisY} />
            </>
          ) : (
            <>
              <rect className={styles.paper} x={0} y={pageY} width={W} height={Math.max(0, H - pageY)} />
              <line className={styles.page} x1={0} x2={W} y1={pageY} y2={pageY} />
              <text className={styles.dimText} x={PAD.left} y={pageY - 5}>
                page
              </text>
              <line className={styles.axis} x1={axisX} x2={axisX} y1={PAD.top - 8} y2={H} />
            </>
          )}
          <path className={styles.glass} d={`M${pts(outline)}Z`} />
          {([0, 1, 2] as const).map((c) => (
            <g key={c} className={`${styles.channel} ${RAY_CLASS[c]}`}>
              {trace.rays
                .filter((ray) => ray.channel === c)
                .map((ray, i) => {
                  const past = ghost(ray.points);
                  return (
                    // biome-ignore lint/suspicious/noArrayIndexKey: rays are a fixed fan, in order
                    <g key={i}>
                      <polyline className={styles.ray} points={pts(ray.points)} />
                      {past && <polyline className={styles.rayGhost} points={pts(past)} />}
                    </g>
                  );
                })}
            </g>
          ))}
          {showFocus && (
            <g className={styles.focus}>
              <circle cx={focusX} cy={focusY} r={bench ? 3 : 3.5} />
              <text x={focusX + (bench ? 4 : 7)} y={focusY + (bench ? -5 : 4)}>
                F
              </text>
            </g>
          )}
          {bench && (
            <text className={styles.dimText} x={pageX + 4} y={11}>
              page
            </text>
          )}
          {!bench && h * s >= 10 && (
            <g className={styles.dim}>
              <line x1={dimX} x2={dimX} y1={axisY} y2={pageY} />
              <line x1={dimX - 4} x2={dimX + 4} y1={axisY} y2={axisY} />
              <line x1={dimX - 4} x2={dimX + 4} y1={pageY} y2={pageY} />
              <text className={styles.dimText} x={dimX + 6} y={(axisY + pageY) / 2 + 4}>
                h {fmt(h)} mm
              </text>
            </g>
          )}
          {!bench && !flat && flip > 0 && !showFocus && (
            <text className={styles.dimText} x={PAD.left} y={H - 4}>
              F is {fmt(flip, 0)} mm below the lens ↓
            </text>
          )}
          {!bench && (
            <>
              <text className={styles.dimText} x={PAD.left} y={14}>
                ↓ from the eye
              </text>
              <text
                className={`${styles.badge} ${optics.inverted ? styles.badgeWarn : ''}`}
                x={W - 8}
                y={14}
                textAnchor="end"
                data-testid="ray-orientation"
              >
                {flat ? 'Flat' : optics.inverted ? 'Inverted' : 'Upright'} {fmt(optics.magnification, 2)}×
              </text>
            </>
          )}
        </svg>
      )}
    </div>
  );
}
