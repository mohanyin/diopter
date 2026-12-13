/**
 * Runs fine-map jobs (fine-job.ts) in a module worker, so the main thread stays free and the job runs at full
 * speed (in main-thread slices it took ~2.8× longer: 1 s instead of ~0.4 s on a phone-class CPU).
 *
 * Falls back to main-thread slices, for good, when a worker can't run: no `Worker`, a CSP without `worker-src`
 * for the page's origin, or a bundler that didn't ship the worker file (esbuild doesn't copy
 * `new URL(…, import.meta.url)` assets). A new job stops one still running for an older version (the worker is
 * terminated and re-created), so jobs never queue.
 */
import { type FineJob, type FineOutput, solveFineSliced } from './fine-job';
import type { FineRequest } from './fine-worker';

export interface FineRunner {
  /** Resolves with the maps, or null if the job was cancelled or superseded. */
  solve(job: FineJob, isCancelled: () => boolean): Promise<FineOutput | null>;
  /** Whether jobs run in a worker (false after a fallback). */
  readonly inWorker: boolean;
  destroy(): void;
}

interface Pending {
  id: number;
  done: (out: FineOutput | null) => void;
  fallback: () => void;
}

export function createFineRunner(win: Window, sliceMs: number): FineRunner {
  const W = (win as Window & typeof globalThis).Worker;
  let broken = typeof W !== 'function';
  let worker: Worker | null = null;
  let pending: Pending | null = null;
  let ids = 0;

  const stop = () => {
    worker?.terminate();
    worker = null;
  };

  const spawn = (): Worker | null => {
    try {
      const w = new W(new URL('./fine-worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<{ id: number; out: FineOutput }>) => {
        if (!pending || e.data.id !== pending.id) return;
        const p = pending;
        pending = null;
        p.done(e.data.out);
      };
      // The script failed to load or threw: run this job (and every later one) on the main thread.
      w.onerror = (e) => {
        e.preventDefault();
        broken = true;
        stop();
        const p = pending;
        pending = null;
        p?.fallback();
      };
      return w;
    } catch {
      broken = true;
      return null;
    }
  };

  return {
    solve(job, isCancelled) {
      if (pending) {
        stop();
        pending.done(null);
        pending = null;
      }
      if (!broken) worker ??= spawn();
      const w = worker;
      if (!w) return solveFineSliced(job, isCancelled, sliceMs);
      return new Promise((resolve) => {
        const id = ++ids;
        pending = {
          id,
          done: resolve,
          fallback: () => {
            void solveFineSliced(job, isCancelled, sliceMs).then(resolve);
          },
        };
        w.postMessage({ id, job } satisfies FineRequest);
      });
    },
    get inWorker() {
      return !broken;
    },
    destroy() {
      stop();
      pending?.done(null);
      pending = null;
    },
  };
}
