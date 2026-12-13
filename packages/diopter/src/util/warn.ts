/**
 * Dev-only messages, deduped by text (StrictMode would otherwise print everything twice).
 *
 * `DEV` is a build-time constant. `dist/` is the production build (false: bundlers drop every `if (DEV)` block and
 * the message strings with it); `dist/dev/` is the development build (true), which the `development` export
 * condition selects (Vite, webpack and Next.js set it in dev; esbuild users pass `--conditions=development`).
 * Running from source (tests, the e2e fixture) it is true.
 */
declare const __DIOPTER_DEV__: boolean | undefined;

export const DEV: boolean = typeof __DIOPTER_DEV__ === 'undefined' ? true : __DIOPTER_DEV__;

const seen = new Set<string>();

function once(kind: 'warn' | 'info', message: string): void {
  if (!DEV || seen.has(message)) return;
  seen.add(message);
  console[kind](`[diopter] ${message}`);
}

export function warn(message: string): void {
  once('warn', message);
}

export function info(message: string): void {
  once('info', message);
}
