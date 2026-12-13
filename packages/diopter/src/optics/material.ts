/**
 * Dispersion: a two-term Cauchy fit n(λ) = a + b/λ² through the catalogue n_d and Abbe number
 * V_d = (n_d − 1)/(n_F − n_C). The render channels sample it at the Fraunhofer lines C (red), d (green) and
 * F (blue), so green is exactly n_d and n_blue − n_red is exactly (n_d − 1)/V_d. A non-positive or infinite
 * Abbe number means no dispersion.
 */
import type { ResolvedMaterial, Rgb } from '../internal';

/** Channel wavelengths in nm: R = Fraunhofer C, G = d, B = F. */
export const CHANNEL_WAVELENGTHS_NM: Readonly<Rgb> = [656.3, 587.6, 486.1];

/** n(λ) = a + b/λ², λ in nm. */
export interface Cauchy {
  a: number;
  b: number;
}

export function cauchyFit(ior: number, abbe: number): Cauchy {
  const [lc, ld, lf] = CHANNEL_WAVELENGTHS_NM;
  const spread = abbe > 0 && Number.isFinite(abbe) ? (ior - 1) / abbe : 0; // n_F − n_C
  const b = spread / (1 / (lf * lf) - 1 / (lc * lc));
  return { a: ior - b / (ld * ld), b };
}

export function refractiveIndex(fit: Cauchy, wavelengthNm: number): number {
  return fit.a + fit.b / (wavelengthNm * wavelengthNm);
}

/** Refractive index per render channel. Green is returned as `ior` itself (no rounding through the fit). */
export function channelIors(material: Pick<ResolvedMaterial, 'ior' | 'abbe'>): Rgb {
  const fit = cauchyFit(material.ior, material.abbe);
  return [
    refractiveIndex(fit, CHANNEL_WAVELENGTHS_NM[0]),
    material.ior,
    refractiveIndex(fit, CHANNEL_WAVELENGTHS_NM[2]),
  ];
}
