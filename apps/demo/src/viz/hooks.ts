/** Small hooks shared by the visualisations (playground drawers and /docs/how-it-works). */
import { type RefCallback, useCallback, useEffect, useRef, useState } from 'react';

export interface Size {
  width: number;
  height: number;
}

/** The content-box size of an element, kept up to date with a ResizeObserver. */
export function useElementSize<T extends HTMLElement>(): [RefCallback<T>, Size] {
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: T | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    const measure = (width: number, height: number) =>
      setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    const r = el.getBoundingClientRect();
    measure(Math.round(r.width), Math.round(r.height));
    observer.current = new ResizeObserver(([entry]) => {
      if (entry) measure(Math.round(entry.contentRect.width), Math.round(entry.contentRect.height));
    });
    observer.current.observe(el);
  }, []);
  return [ref, size];
}

type IdleHandle = { cancel(): void };

/** requestIdleCallback where it exists (not in Safari), else a macrotask. */
function whenIdle(run: () => void, timeoutMs: number): IdleHandle {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(run, { timeout: timeoutMs });
    return { cancel: () => cancelIdleCallback(id) };
  }
  const id = setTimeout(run, 0);
  return { cancel: () => clearTimeout(id) };
}

/**
 * The result of `compute()` for the latest `key`, computed off the hot path: `debounceMs` after the key last
 * changed, in an idle callback. Returns the previous result (or null) until the new one is ready, so a slider
 * drag never waits on it.
 */
export function useIdleValue<T>(key: string, compute: () => T, debounceMs = 120): T | null {
  const [value, setValue] = useState<{ key: string; value: T } | null>(null);
  const latest = useRef(compute);
  latest.current = compute;
  const first = value === null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `first` only shortens the first wait; it must not re-run the job
  useEffect(() => {
    let idle: IdleHandle | null = null;
    const timer = setTimeout(
      () => {
        idle = whenIdle(() => setValue({ key, value: latest.current() }), 500);
      },
      first ? 0 : debounceMs,
    );
    return () => {
      clearTimeout(timer);
      idle?.cancel();
    };
  }, [key, debounceMs]);
  return value?.value ?? null;
}
