import { describe, expect, it } from 'vitest';
import { CHANNEL_WAVELENGTHS_NM, cauchyFit, channelIors, refractiveIndex } from '../../src/optics/material';

const GLASSES: [number, number][] = [
  [1.5168, 64.17], // BK7
  [1.785, 25.8], // SF11
  [1.333, 55.7], // water
  [2.417, 55], // diamond
];

describe('Cauchy dispersion', () => {
  it('reproduces n_d exactly and n_F − n_C = (n_d − 1)/V', () => {
    for (const [ior, abbe] of GLASSES) {
      const fit = cauchyFit(ior, abbe);
      expect(refractiveIndex(fit, CHANNEL_WAVELENGTHS_NM[1])).toBeCloseTo(ior, 13);
      const [r, g, b] = channelIors({ ior, abbe });
      expect(g).toBe(ior);
      expect(b - r).toBeCloseTo((ior - 1) / abbe, 13);
      expect(r).toBeLessThan(g);
      expect(g).toBeLessThan(b);
    }
  });

  it('has no dispersion for an infinite or invalid Abbe number', () => {
    for (const abbe of [Number.POSITIVE_INFINITY, 0, -5]) {
      expect(channelIors({ ior: 1.5, abbe })).toEqual([1.5, 1.5, 1.5]);
    }
  });
});
