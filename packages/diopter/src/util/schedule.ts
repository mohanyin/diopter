/**
 * Frame coalescing and the settle timer (02-core §4.6). Browser-only; nothing runs at import time.
 */

/** Calls `fn` at most once per animation frame, however often `request()` is called. */
export function frameCoalescer(fn: () => void): { request(): void; cancel(): void } {
  let handle = 0;
  return {
    request() {
      if (handle) return;
      handle = requestAnimationFrame(() => {
        handle = 0;
        fn();
      });
    },
    cancel() {
      if (handle) cancelAnimationFrame(handle);
      handle = 0;
    },
  };
}

/** Calls `fn` once things have been still for `ms` (each `poke()` restarts the wait). */
export function settleTimer(ms: number, fn: () => void): { poke(): void; cancel(): void } {
  let t: ReturnType<typeof setTimeout> | undefined;
  return {
    poke() {
      if (t !== undefined) clearTimeout(t);
      t = setTimeout(() => {
        t = undefined;
        fn();
      }, ms);
    },
    cancel() {
      if (t !== undefined) clearTimeout(t);
      t = undefined;
    },
  };
}

/** Runs a time-sliced job (returns true when done) in slices of `budgetMs`, yielding between slices. */
export function runSliced(
  step: (budgetMs: number) => boolean,
  isCancelled: () => boolean,
  budgetMs = 6,
): Promise<boolean> {
  return new Promise((resolve) => {
    const tick = () => {
      if (isCancelled()) return resolve(false);
      if (step(budgetMs)) return resolve(true);
      setTimeout(tick, 0);
    };
    setTimeout(tick, 0);
  });
}
