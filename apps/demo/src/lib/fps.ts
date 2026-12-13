/**
 * Frame-time statistics for the FPS meter (DEMO-S1): requestAnimationFrame timestamps in, p50/p95 of the frame
 * intervals over a sliding window and a count of long frames out. Pure, so it's unit-tested.
 */

/** The meter's window, ms. */
export const FPS_WINDOW_MS = 2000;
/** A frame interval longer than this is a long frame (two or more missed frames at 60 Hz; the Long Tasks limit). */
export const LONG_FRAME_MS = 50;

export interface FrameStats {
  /** Intervals in the window, oldest first, ms. */
  intervals: number[];
  p50: number;
  p95: number;
  long: number;
}

/** The q-quantile (0…1) of sorted values, nearest-rank. NaN when empty. */
export function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return Number.NaN;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[i]!;
}

/** Drops timestamps older than the window before `now` (keeps one older stamp, so the first interval counts). */
export function trimWindow(times: number[], now: number, windowMs: number = FPS_WINDOW_MS): void {
  let drop = 0;
  while (drop + 1 < times.length && now - times[drop + 1]! >= windowMs) drop++;
  if (drop > 0) times.splice(0, drop);
}

export function frameStats(times: number[]): FrameStats {
  const intervals: number[] = [];
  for (let i = 1; i < times.length; i++) intervals.push(times[i]! - times[i - 1]!);
  const sorted = [...intervals].sort((a, b) => a - b);
  return {
    intervals,
    p50: quantile(sorted, 0.5),
    p95: quantile(sorted, 0.95),
    long: intervals.filter((d) => d > LONG_FRAME_MS).length,
  };
}
