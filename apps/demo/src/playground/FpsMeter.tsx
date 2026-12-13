/**
 * The FPS meter (DEMO-S1): rAF intervals → p50/p95 over the last 2 s and a long-frame count, drawn in a small
 * canvas. It lives outside the stage (the scope), so its redraws never repaint what the lens samples; it samples
 * every frame but redraws 4× a second. Mounted only while the Debug drawer is open.
 */
import { type ReactNode, useEffect, useRef } from 'react';
import { FPS_WINDOW_MS, type FrameStats, frameStats, LONG_FRAME_MS, trimWindow } from '../lib/fps';
import styles from './Debug.module.css';

const W = 260;
const H = 56;
const REDRAW_MS = 250;
/** The chart's top, ms (longer frames are clipped and drawn in the warning colour). */
const CHART_MAX_MS = 50;

const ms = (v: number) => (Number.isFinite(v) ? `${v.toFixed(1)} ms` : '–');

function draw(canvas: HTMLCanvasElement, stats: FrameStats): void {
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(W * dpr)) {
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const css = getComputedStyle(canvas);
  const color = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const ink = color('--ink', '#1a1a1a');
  const muted = color('--muted', '#666666');
  const line = color('--line', '#e2e0d9');
  const ok = color('--accent', '#2456c9');
  const bad = color('--danger-ink', '#a3221a');

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const top = 18;
  const chartH = H - top - 2;
  const y = (v: number) => top + chartH * (1 - Math.min(v, CHART_MAX_MS) / CHART_MAX_MS);
  // Guides at 60 and 30 fps.
  ctx.strokeStyle = line;
  ctx.lineWidth = 1;
  for (const g of [1000 / 60, 1000 / 30]) {
    ctx.beginPath();
    ctx.moveTo(0, Math.round(y(g)) + 0.5);
    ctx.lineTo(W, Math.round(y(g)) + 0.5);
    ctx.stroke();
  }
  // One bar per frame, newest on the right, width ∝ the frame's duration (so the strip spans the window).
  let x = W;
  for (let i = stats.intervals.length - 1; i >= 0 && x > 0; i--) {
    const d = stats.intervals[i]!;
    const w = Math.max(1, (d / FPS_WINDOW_MS) * W);
    ctx.fillStyle = d > LONG_FRAME_MS ? bad : ok;
    ctx.fillRect(x - w, y(d), Math.max(1, w - 0.5), top + chartH - y(d));
    x -= w;
  }
  const fps = Number.isFinite(stats.p50) && stats.p50 > 0 ? `${Math.round(1000 / stats.p50)} fps` : '– fps';
  const left = `${fps}  p50 ${ms(stats.p50)}  p95 ${ms(stats.p95)}`;
  const right = `${stats.long} long`;
  // Monospace widths differ by engine (WebKit's is wider): shrink the type until both ends fit.
  const mono = css.getPropertyValue('--mono') || 'monospace';
  let size = 11;
  do {
    ctx.font = `600 ${size}px ${mono}`;
    size -= 0.5;
  } while (size >= 8 && ctx.measureText(left).width + ctx.measureText(right).width + 10 > W);
  ctx.textBaseline = 'top';
  ctx.fillStyle = ink;
  ctx.fillText(left, 0, 2);
  ctx.fillStyle = stats.long > 0 ? bad : muted;
  ctx.textAlign = 'right';
  ctx.fillText(right, W, 2);
  ctx.textAlign = 'left';
}

export function FpsMeter(): ReactNode {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const times: number[] = [];
    let raf = 0;
    let lastDraw = 0;
    const tick = (t: number) => {
      times.push(t);
      trimWindow(times, t);
      if (t - lastDraw >= REDRAW_MS) {
        lastDraw = t;
        const stats = frameStats(times);
        draw(canvas, stats);
        canvas.dataset.p50 = stats.p50.toFixed(2);
        canvas.dataset.p95 = stats.p95.toFixed(2);
        canvas.dataset.long = String(stats.long);
        canvas.dataset.frames = String(stats.intervals.length);
        canvas.setAttribute(
          'aria-label',
          `Frame times over the last 2 seconds: median ${ms(stats.p50)}, 95th percentile ${ms(stats.p95)}, ${stats.long} long frames`,
        );
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    // A hidden tab gets no frames: start over rather than count the gap as one huge frame.
    const onVisibility = () => {
      times.length = 0;
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);
  return (
    <figure className={styles.fps}>
      <canvas
        ref={ref}
        className={styles.fpsCanvas}
        width={W}
        height={H}
        style={{ width: W, height: H }}
        role="img"
        aria-label="Frame times"
        data-testid="fps-meter"
      />
      <figcaption className={styles.hint}>
        Frame intervals, last 2 s. Long = over {LONG_FRAME_MS} ms.
      </figcaption>
    </figure>
  );
}
