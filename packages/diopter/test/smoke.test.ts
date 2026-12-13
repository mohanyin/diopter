import { describe, expect, it } from 'vitest';
import { computeOptics, createMagnifier, detectSupport, presets } from '../src/index';

describe('package (SSR)', () => {
  it('imports and runs pure functions without DOM globals', () => {
    expect(typeof window).toBe('undefined');
    const o = computeOptics({ preset: 'reading-glass' });
    expect(o.magnification).toBeGreaterThan(1.5);
    expect(Object.keys(presets)).toContain('glass-marble');
    expect(detectSupport().engine).toBe('unknown');
  });

  it('createMagnifier on the server returns an inert instance', () => {
    const lens = createMagnifier({ preset: 'reading-glass', position: { x: 10, y: 20 } });
    expect(lens.status.mode).toBe('none');
    expect(lens.slot).toBeNull();
    lens.setPosition(30, 40);
    expect(lens.position).toEqual({ x: 30, y: 40 });
    lens.destroy();
  });
});
