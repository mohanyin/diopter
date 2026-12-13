/** Mode selection (DEC-A) and adapter construction. */
import type { Mode } from '../types';
import { createBackdropAdapter } from './backdrop';
import type { Engine } from './engine';
import { createMirrorAdapter } from './mirror';
import { createScopeAdapter } from './scope';
import type { AdapterContext, SamplingAdapter } from './types';

export function pickMode(
  requested: 'auto' | 'backdrop' | 'scope' | 'mirror',
  engine: Engine,
  hasScope: boolean,
): Mode {
  if (requested !== 'auto') return requested;
  if (engine === 'chromium') return 'backdrop';
  return hasScope ? 'scope' : 'none';
}

/**
 * Returns null when the mode can't run here: scope or mirror mode without a scope element, mirror mode without
 * `-moz-element` (anything but Firefox) or with the lens's container inside the scope.
 */
export function createAdapter(mode: Exclude<Mode, 'none'>, ctx: AdapterContext): SamplingAdapter | null {
  if (mode === 'backdrop') return createBackdropAdapter(ctx);
  if (mode === 'scope') return createScopeAdapter(ctx);
  return createMirrorAdapter(ctx);
}
