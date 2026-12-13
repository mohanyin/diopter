/**
 * Test charts for the Grid and Dark tabs (04-demo §3), drawn as SVG so they stay sharp at any DPR: a 1 px grid,
 * checkerboards, a Siemens star (radial resolution chart), bar groups and a millimetre ruler.
 */
import { type ReactNode, useId } from 'react';

const useSvgId = (prefix: string): string => `${prefix}-${useId().replace(/[^\w-]/g, '')}`;

interface Ink {
  ink?: string;
  paper?: string;
}

/** A 1 CSS px grid every `cell` px, with a darker line every `major` cells. */
export function GridChart({
  cell = 8,
  major = 8,
  ink = '#000',
  paper = '#fff',
}: Ink & { cell?: number; major?: number }): ReactNode {
  const minor = useSvgId('grid');
  const big = useSvgId('grid-major');
  const size = cell * major;
  return (
    <svg width="100%" height="100%" shapeRendering="crispEdges" aria-hidden="true">
      <defs>
        <pattern id={minor} width={cell} height={cell} patternUnits="userSpaceOnUse">
          <path d={`M0 0.5H${cell}M0.5 0V${cell}`} stroke={ink} strokeOpacity={0.45} strokeWidth={1} />
        </pattern>
        <pattern id={big} width={size} height={size} patternUnits="userSpaceOnUse">
          <rect width={size} height={size} fill={`url(#${minor})`} />
          <path d={`M0 0.5H${size}M0.5 0V${size}`} stroke={ink} strokeWidth={1} />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={paper} />
      <rect width="100%" height="100%" fill={`url(#${big})`} />
    </svg>
  );
}

/** A checkerboard of `square` CSS px squares. */
export function Checker({ square, ink = '#000', paper = '#fff' }: Ink & { square: number }): ReactNode {
  const id = useSvgId('checker');
  const s = square;
  return (
    <svg width="100%" height="100%" shapeRendering="crispEdges" aria-hidden="true">
      <defs>
        <pattern id={id} width={s * 2} height={s * 2} patternUnits="userSpaceOnUse">
          <rect width={s * 2} height={s * 2} fill={paper} />
          <path d={`M0 0h${s}v${s}h-${s}zM${s} ${s}h${s}v${s}h-${s}z`} fill={ink} />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}

function starPath(spokes: number, r: number): string {
  let d = '';
  for (let i = 0; i < spokes; i++) {
    const a0 = (i * 2 * Math.PI) / spokes;
    const a1 = ((i + 0.5) * 2 * Math.PI) / spokes;
    const p = (a: number) => `${(r * Math.cos(a)).toFixed(3)} ${(r * Math.sin(a)).toFixed(3)}`;
    d += `M0 0L${p(a0)}A${r} ${r} 0 0 1 ${p(a1)}Z`;
  }
  return d;
}

/** A Siemens star: `spokes` black wedges; the wedges merge into grey where the resolution runs out. */
export function SiemensStar({
  spokes = 72,
  size = 220,
  ink = '#000',
  paper = '#fff',
}: Ink & {
  spokes?: number;
  size?: number;
}): ReactNode {
  const r = size / 2;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`${-r} ${-r} ${size} ${size}`}
      role="img"
      aria-label="Siemens star"
    >
      <circle r={r} fill={paper} />
      <path d={starPath(spokes, r - 1)} fill={ink} />
      <circle r={r - 0.5} fill="none" stroke={ink} strokeWidth={1} />
    </svg>
  );
}

/** Groups of three bars at 1, 1.5, 2, 3 and 4 px (line pairs, like a USAF target). */
export function BarGroups({ ink = '#000' }: Ink): ReactNode {
  const widths = [1, 1.5, 2, 3, 4];
  let x = 0;
  const groups = widths.map((w) => {
    const g0 = x;
    x += w * 10 + 8;
    return (
      <g key={w} transform={`translate(${g0} 0)`}>
        {[0, 1, 2].map((i) => (
          <rect key={`h${i}`} x={0} y={i * w * 2} width={w * 10} height={w} fill={ink} />
        ))}
        {[0, 1, 2].map((i) => (
          <rect key={`v${i}`} x={i * w * 2} y={w * 7} width={w} height={w * 10} fill={ink} />
        ))}
      </g>
    );
  });
  return (
    <svg
      width={x}
      height={70}
      viewBox={`0 0 ${x} 70`}
      shapeRendering="crispEdges"
      role="img"
      aria-label="Bar groups"
    >
      {groups}
    </svg>
  );
}

/** A ruler in CSS millimetres (96 px per inch, DEC-G), with labels every centimetre. */
export function Ruler({ mm = 100, ink = '#000', paper = '#fff' }: Ink & { mm?: number }): ReactNode {
  let ticks = '';
  for (let i = 0; i <= mm; i++) {
    const h = i % 10 === 0 ? 5 : i % 5 === 0 ? 3.5 : 2;
    ticks += `M${i + 2} 0v${h}`;
  }
  const labels = [];
  for (let i = 0; i <= mm; i += 10) {
    labels.push(
      <text
        key={i}
        x={i + 2}
        y={8.6}
        fontSize={2.6}
        textAnchor="middle"
        fill={ink}
        fontFamily="system-ui, sans-serif"
      >
        {i / 10}
      </text>,
    );
  }
  return (
    <svg
      width={`${mm + 4}mm`}
      height="10mm"
      viewBox={`0 0 ${mm + 4} 10`}
      role="img"
      aria-label={`Ruler, ${mm / 10} cm`}
    >
      <rect width={mm + 4} height={10} fill={paper} stroke={ink} strokeWidth={0.2} />
      <path d={ticks} stroke={ink} strokeWidth={0.15} />
      {labels}
      <text x={3.6} y={8.6} fontSize={2} fill={ink} fontFamily="system-ui, sans-serif">
        cm
      </text>
    </svg>
  );
}
