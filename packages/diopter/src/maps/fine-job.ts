/**
 * One fine-map job (DEC-K, 02-core §4.4): solve the three channels' fine maps against their coarse maps and encode
 * them as PNGs. The worker (fine-worker.ts) runs it in one go; the main-thread fallback runs the same steps in time
 * slices. Same code either way, so both produce identical bytes.
 */
import type { Bitmap, Lut, PerChannel } from '../internal';
import { runSliced } from '../util/schedule';
import type { Rule } from './decode';
import { encodeAlphaPng } from './png';
import { createFineSolver } from './precision';

export interface FineJob {
  lut: Lut;
  heightMm: number;
  dpr: number;
  pxPerMm: number;
  /** The coarse maps in the filter (rasterize.ts `CoarseMaps`), and their `scale`s (CSS px). */
  coarseX: PerChannel<Bitmap>;
  coarseY: PerChannel<Bitmap>;
  marginPx: number;
  coarseScale: PerChannel<number>;
  rule: Rule;
}

export interface FineOutput {
  pngs: PerChannel<Uint8Array>;
  /** The fine pass's `scale` per channel, CSS px. */
  scales: PerChannel<number>;
}

/** The job as a list of resumable steps: three solves (each sliced internally), then three encodes. */
function steps(job: FineJob): { step(budgetMs: number): boolean; output(): FineOutput } {
  const solvers = ([0, 1, 2] as const).map((c) =>
    createFineSolver({
      lut: job.lut,
      channel: c,
      heightMm: job.heightMm,
      dpr: job.dpr,
      pxPerMm: job.pxPerMm,
      coarseX: job.coarseX[c],
      coarseY: job.coarseY[c],
      marginPx: job.marginPx,
      coarseScale: job.coarseScale[c],
      rule: job.rule,
    }),
  );
  const pngs: Uint8Array[] = [];
  let solved = 0;
  return {
    step(budgetMs) {
      if (solved < 3) {
        if (solvers[solved]!.step(budgetMs)) solved++;
        return false;
      }
      // One encode per step keeps each slice short on slow devices.
      pngs.push(encodeAlphaPng(solvers[pngs.length]!.result().map));
      return pngs.length === 3;
    },
    output: () => ({
      pngs: pngs as unknown as PerChannel<Uint8Array>,
      scales: solvers.map((s) => s.result().scale) as unknown as PerChannel<number>,
    }),
  };
}

/** Runs the whole job synchronously (the worker's body). */
export function solveFineJob(job: FineJob): FineOutput {
  const s = steps(job);
  while (!s.step(Number.POSITIVE_INFINITY));
  return s.output();
}

/** Runs the job on the main thread in slices of `sliceMs`; null if `isCancelled` turns true first. */
export async function solveFineSliced(
  job: FineJob,
  isCancelled: () => boolean,
  sliceMs: number,
): Promise<FineOutput | null> {
  const s = steps(job);
  return (await runSliced((budget) => s.step(budget), isCancelled, sliceMs)) ? s.output() : null;
}
