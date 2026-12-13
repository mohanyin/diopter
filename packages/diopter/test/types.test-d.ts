/**
 * Compile-time type tests: checked by `tsc --noEmit` (tsconfig includes test/), never run by Vitest.
 * Each `@ts-expect-error` fails the typecheck if the line below it stops being an error.
 */
import { presets } from '../src/params/presets';
import type { Edge, ParamsInput, Preset } from '../src/types';

const accept = (_input: ParamsInput): void => {};

// Must pass.
accept({ material: 'bk7' });
accept({ material: { ior: 1.6 } });
accept({ geometry: { edge: { type: 'round', radius: 2 } } });
accept({ placement: { height: '1.5in' } });
accept({ preset: 'glass-marble', geometry: { diameter: '240px', front: { radius: 'flat' } } });
accept({ preset: presets['reading-glass'] });
accept({ environment: { lights: [] }, rendering: { quality: 'low', mode: 'scope' } });

// Must fail.
// @ts-expect-error unknown preset name
accept({ preset: 'magic-lens' });
// @ts-expect-error a union member is replaced whole, so a half edge is an error, not a half-bevel
accept({ geometry: { edge: { radius: 3 } } });
// @ts-expect-error not a CSS absolute length
accept({ placement: { height: '3 furlongs' } });
// @ts-expect-error unknown material name
accept({ material: 'glass' });
// @ts-expect-error a bevel needs its angle
const bevel: Edge = { type: 'bevel', width: 2 };
// @ts-expect-error a Preset needs all four groups
const partial: Preset = { geometry: presets['reading-glass'].geometry, material: 'bk7' };

export { bevel, partial };
