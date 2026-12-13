/** Fine-map jobs (fine-job.ts) and the worker runner with its main-thread fallback (fine.ts). */
import { beforeEach, describe, expect, it } from 'vitest';
import { createFineRunner } from '../../src/maps/fine';
import { type FineJob, type FineOutput, solveFineJob, solveFineSliced } from '../../src/maps/fine-job';
import type { FineRequest } from '../../src/maps/fine-worker';
import { searchRadius } from '../../src/maps/precision';
import { computeMapSize, rasterizeCoarse } from '../../src/maps/rasterize';
import { buildLut } from '../../src/optics/lut';
import { makeParams } from '../optics/params';
import { decodePng } from '../util/png-decode';
import { PX_PER_MM } from './helpers';

function makeJob(): FineJob {
  const params = makeParams({ diameterMm: 21 }); // small, so the job is quick
  const lut = buildLut(params);
  const dpr = 2;
  const rule = 'round' as const;
  const heightMm = params.placement.heightMm;
  const mapSizePx = computeMapSize({
    radiusMm: lut.radiusMm,
    pxPerMm: PX_PER_MM,
    dpr,
    reachPx: searchRadius(rule),
    blurSigmaPx: 1,
  });
  const coarse = rasterizeCoarse(lut, { heightMm, dpr, mapSizePx, pxPerMm: PX_PER_MM, rule });
  return {
    lut,
    heightMm,
    dpr,
    pxPerMm: PX_PER_MM,
    coarseX: coarse.x,
    coarseY: coarse.y,
    marginPx: coarse.marginPx,
    coarseScale: coarse.scale,
    rule,
  };
}

const job = makeJob();
const reference = solveFineJob(job);
const bytes = (o: FineOutput | null) => o?.pngs.map((p) => p.join(',')) ?? null;

describe('fine job', () => {
  it('encodes three black alpha maps (palette indices) the size of the Y maps, with positive scales', () => {
    for (const [c, png] of reference.pngs.entries()) {
      const img = decodePng(png);
      expect([img.width, img.height]).toEqual([
        job.coarseY[c as 0 | 1 | 2].width,
        job.coarseY[c as 0 | 1 | 2].height,
      ]);
      expect(png[25]).toBe(4); // grey + alpha (FACT-14)
      for (let p = 0; p < img.data.length; p += 4) {
        if (img.data[p] !== 0 || img.data[p + 3]! >= 121)
          throw new Error(`pixel ${p / 4}: ${img.data.subarray(p, p + 4)}`);
      }
      expect(reference.scales[c as 0 | 1 | 2]).toBeGreaterThan(0);
    }
  });

  it('gives identical bytes in main-thread slices', async () => {
    const sliced = await solveFineSliced(job, () => false, 1);
    expect(bytes(sliced)).toEqual(bytes(reference));
    expect(sliced?.scales).toEqual(reference.scales);
  });

  it('returns null when cancelled', async () => {
    expect(await solveFineSliced(job, () => true, 1)).toBeNull();
  });
});

type Behaviour = 'solve' | 'error' | 'silent';

/** Stands in for a module worker running fine-worker.ts. */
class FakeWorker {
  static instances: FakeWorker[] = [];
  static behaviour: Behaviour = 'solve';
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { preventDefault(): void }) => void) | null = null;
  terminated = false;
  constructor(
    readonly url: URL,
    readonly options: WorkerOptions,
  ) {
    FakeWorker.instances.push(this);
  }
  postMessage(msg: FineRequest) {
    if (FakeWorker.behaviour === 'solve') {
      const copy = structuredClone(msg); // what the browser does to a posted job
      setTimeout(() => this.onmessage?.({ data: { id: copy.id, out: solveFineJob(copy.job) } }), 0);
    } else if (FakeWorker.behaviour === 'error') {
      setTimeout(() => this.onerror?.({ preventDefault() {} }), 0);
    }
  }
  terminate() {
    this.terminated = true;
  }
}

const win = (withWorker = true) => (withWorker ? { Worker: FakeWorker } : {}) as unknown as Window;

describe('fine runner', () => {
  beforeEach(() => {
    FakeWorker.instances = [];
    FakeWorker.behaviour = 'solve';
  });

  it('runs jobs in a module worker loaded from fine-worker', async () => {
    const runner = createFineRunner(win(), 1);
    expect(bytes(await runner.solve(job, () => false))).toEqual(bytes(reference));
    expect(runner.inWorker).toBe(true);
    const [w] = FakeWorker.instances;
    expect(w?.url.pathname.endsWith('/fine-worker.ts')).toBe(true);
    expect(w?.options.type).toBe('module');
    // The worker is reused.
    await runner.solve(job, () => false);
    expect(FakeWorker.instances).toHaveLength(1);
    runner.destroy();
    expect(w?.terminated).toBe(true);
  });

  it('runs on the main thread without Worker', async () => {
    const runner = createFineRunner(win(false), 1);
    expect(runner.inWorker).toBe(false);
    expect(bytes(await runner.solve(job, () => false))).toEqual(bytes(reference));
  });

  it('falls back to the main thread for good when the worker fails to load', async () => {
    FakeWorker.behaviour = 'error';
    const runner = createFineRunner(win(), 1);
    expect(bytes(await runner.solve(job, () => false))).toEqual(bytes(reference));
    expect(runner.inWorker).toBe(false);
    expect(FakeWorker.instances[0]?.terminated).toBe(true);
    await runner.solve(job, () => false);
    expect(FakeWorker.instances).toHaveLength(1);
  });

  it('stops a job still running when a new one starts', async () => {
    FakeWorker.behaviour = 'silent';
    const runner = createFineRunner(win(), 1);
    const first = runner.solve(job, () => false);
    FakeWorker.behaviour = 'solve';
    const second = runner.solve(job, () => false);
    expect(await first).toBeNull();
    expect(FakeWorker.instances[0]?.terminated).toBe(true);
    expect(bytes(await second)).toEqual(bytes(reference));
    expect(FakeWorker.instances).toHaveLength(2);
  });

  it('resolves a pending job with null on destroy', async () => {
    FakeWorker.behaviour = 'silent';
    const runner = createFineRunner(win(), 1);
    const pending = runner.solve(job, () => false);
    runner.destroy();
    expect(await pending).toBeNull();
    expect(FakeWorker.instances[0]?.terminated).toBe(true);
  });
});
