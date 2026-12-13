/**
 * Fine-map worker (02-core §4.4): one job per message, answered with the PNG bytes (transferred). Built as its own
 * self-contained file (dist/fine-worker.js); fine.ts loads it with `new Worker(new URL(…, import.meta.url))`.
 */
import { type FineJob, solveFineJob } from './fine-job';

export interface FineRequest {
  id: number;
  job: FineJob;
}

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<FineRequest>) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
};

scope.onmessage = (e) => {
  const out = solveFineJob(e.data.job);
  scope.postMessage(
    { id: e.data.id, out },
    out.pngs.map((p) => p.buffer as ArrayBuffer),
  );
};
