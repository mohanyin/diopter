// @vitest-environment jsdom
/** In a DOM implementation that doesn't paint (jsdom here), the lens is inert instead of throwing. */
import { expect, it, vi } from 'vitest';
import { createMagnifier } from '../src/index';

it('is inert under jsdom and reports no-svg-filters', async () => {
  const onUnsupported = vi.fn();
  const onReady = vi.fn();
  const scope = document.createElement('div');
  document.body.append(scope);
  const before = document.body.innerHTML;

  const lens = createMagnifier({ scope, onUnsupported, onReady, position: { x: 10, y: 20 } });
  expect(lens.status.mode).toBe('none');
  expect(lens.slot).toBeNull();
  expect(document.body.innerHTML).toBe(before);
  await Promise.resolve();
  expect(onUnsupported).toHaveBeenCalledWith('no-svg-filters');
  expect(onReady).not.toHaveBeenCalled();

  // The API still works.
  lens.setPosition(30, 40);
  expect(lens.position).toEqual({ x: 30, y: 40 });
  expect(lens.optics.magnification).toBeGreaterThan(1);
  lens.update({ preset: 'jewelers-loupe' });
  lens.destroy();
});
