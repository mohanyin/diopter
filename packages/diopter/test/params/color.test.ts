import { describe, expect, it } from 'vitest';
import { parseColor, srgbToLinear } from '../../src/params/color';

describe('parseColor', () => {
  it('parses #rgb and #rrggbb', () => {
    expect(parseColor('#fff')).toEqual([1, 1, 1]);
    expect(parseColor('#000000')).toEqual([0, 0, 0]);
    expect(parseColor('#f80')).toEqual([1, 0x88 / 255, 0]);
    expect(parseColor('#FF8000')).toEqual([1, 0x80 / 255, 0]);
    expect(parseColor('  #0a0B0c ')).toEqual([10 / 255, 11 / 255, 12 / 255]);
  });

  it('parses rgb() with spaces or commas, numbers or percentages', () => {
    expect(parseColor('rgb(255 128 0)')).toEqual([1, 128 / 255, 0]);
    expect(parseColor('rgb(255, 128, 0)')).toEqual([1, 128 / 255, 0]);
    expect(parseColor('RGB( 10 , 20 , 30 )')).toEqual([10 / 255, 20 / 255, 30 / 255]);
    expect(parseColor('rgb(100% 50% 0%)')).toEqual([1, 0.5, 0]);
    expect(parseColor('rgb(100%, 25.5%, 0%)')).toEqual([1, 0.255, 0]);
    expect(parseColor('rgb(127.5 0 0)')).toEqual([0.5, 0, 0]);
  });

  it('clamps out-of-range channels', () => {
    expect(parseColor('rgb(300 -5 0)')).toEqual([1, 0, 0]);
    expect(parseColor('rgb(150% 0% 0%)')).toEqual([1, 0, 0]);
  });

  it.each([
    'white',
    '#ff',
    '#ffff',
    '#fffff',
    '#ggg',
    'fff',
    'rgb(1 2)',
    'rgb(1 2 3 4)',
    'rgb(1, 2 3)',
    'rgb(a b c)',
    'rgba(1, 2, 3, 0.5)',
    'rgb(1 2 3 / 0.5)',
    'hsl(0 0% 100%)',
    '',
  ])('returns null for %j', (input) => {
    expect(parseColor(input)).toBeNull();
  });

  it('returns null for non-strings at runtime', () => {
    expect(parseColor(42 as unknown as string)).toBeNull();
  });
});

describe('srgbToLinear', () => {
  it('matches the sRGB transfer function', () => {
    expect(srgbToLinear(0)).toBe(0);
    expect(srgbToLinear(1)).toBeCloseTo(1, 12);
    expect(srgbToLinear(0.04045)).toBeCloseTo(0.04045 / 12.92, 12);
    expect(srgbToLinear(0.5)).toBeCloseTo(0.214041, 5);
    expect(srgbToLinear(0.75)).toBeCloseTo(0.522522, 5);
  });

  it('is monotonic and continuous at the knee', () => {
    const below = srgbToLinear(0.04045 - 1e-9);
    const above = srgbToLinear(0.04045 + 1e-9);
    expect(above - below).toBeLessThan(1e-6);
    expect(above).toBeGreaterThan(below);
  });
});
