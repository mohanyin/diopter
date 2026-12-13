// @vitest-environment jsdom
/** Hydrating server HTML produces no mismatch, and the lens mounts after hydration (real core, jsdom). */
import { act } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { Magnifier, MagnifierScope } from '../../src/react/index';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

it('hydrates without mismatch warnings', async () => {
  const app = (
    <MagnifierScope className="page">
      <p>text</p>
      <Magnifier preset="jewelers-loupe" />
    </MagnifierScope>
  );
  const host = document.createElement('div');
  host.innerHTML = renderToString(app);
  document.body.append(host);

  const errors: unknown[][] = [];
  vi.spyOn(console, 'error').mockImplementation((...args) => errors.push(args));
  const recoverable: unknown[] = [];
  let root: ReturnType<typeof hydrateRoot> | undefined;
  await act(async () => {
    root = hydrateRoot(host, app, { onRecoverableError: (e) => recoverable.push(e) });
  });
  expect(errors).toEqual([]);
  expect(recoverable).toEqual([]);
  expect(host.innerHTML).toBe('<div class="page"><p>text</p></div>');
  await act(async () => root?.unmount());
});
