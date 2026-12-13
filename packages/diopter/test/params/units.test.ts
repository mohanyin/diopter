import { describe, expect, it } from 'vitest';
import { MM_PER_PX, mmToPx, pxToMm, toMm } from '../../src/params/units';
import type { Length } from '../../src/types';

describe('toMm', () => {
  it('passes numbers through as mm', () => {
    expect(toMm(12.5)).toBe(12.5);
    expect(toMm(0)).toBe(0);
    expect(toMm(-3)).toBe(-3);
  });

  it.each<[Length, number]>([
    ['10mm', 10],
    ['2.5cm', 25],
    ['1in', 25.4],
    ['96px', 25.4],
    ['240px', 63.5],
    ['72pt', 25.4],
    ['6pc', 25.4],
    ['1pc', 25.4 / 6],
    ['4Q', 1],
    ['-2mm', -2],
    ['.5in', 12.7],
    ['1e1mm', 10],
  ])('%s → %f mm', (input, expected) => {
    expect(toMm(input)).toBeCloseTo(expected, 10);
  });

  it('accepts CSS-style case-insensitive units', () => {
    expect(toMm('10MM' as Length)).toBe(10);
    expect(toMm('4q' as Length)).toBe(1);
  });

  it.each(['3 furlongs', '10', '10 mm', 'mm', '', '10em', '10%', 'abcmm', '1.2.3mm', '10mmm'])(
    'returns NaN for %j',
    (input) => {
      expect(toMm(input as Length)).toBeNaN();
    },
  );

  it('returns NaN for non-strings at runtime', () => {
    expect(toMm(null as unknown as Length)).toBeNaN();
    expect(toMm({} as unknown as Length)).toBeNaN();
  });
});

describe('px ↔ mm', () => {
  it('uses 96 px per inch', () => {
    expect(MM_PER_PX).toBeCloseTo(25.4 / 96, 12);
    expect(mmToPx(25.4)).toBeCloseTo(96, 10);
    expect(pxToMm(96)).toBeCloseTo(25.4, 10);
    expect(pxToMm(mmToPx(63))).toBeCloseTo(63, 10);
  });
});
