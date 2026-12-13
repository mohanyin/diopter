/**
 * The connected <Magnifier>: the only stage child that re-renders while a slider drags. Always on. It remembers
 * where it was, so switching follow/drag (which re-creates the core instance) or the background doesn't jump it
 * back to the centre.
 */
import {
  type MagnifierStatus,
  type ParamsInput,
  type Point,
  resolveParams,
  type UnsupportedReason,
} from '@mohanyin/diopter';
import { Magnifier } from '@mohanyin/diopter/react';
import { type ReactNode, useCallback } from 'react';
import { toParamsInput } from '../lib/params';
import { actions, dispatch, store, useStore } from '../lib/store';
import { Frame } from './Frame';

let lastPosition: Point | null = null;

/** Where the lens starts: its last position, else the centre of the stage. */
export function rememberPosition(p: Point | null): void {
  lastPosition = p;
}

export function startPosition(stage: HTMLElement | null): Point | null {
  if (lastPosition) return lastPosition;
  if (!stage) return null;
  const r = stage.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
}

/** Read by the Playwright smoke: the params the lens was given and what it resolved to. */
declare global {
  interface Window {
    __diopterDemo?: {
      input(): ParamsInput;
      resolved(): unknown;
      status(): MagnifierStatus | null;
    };
  }
}

const currentInput = (): ParamsInput => {
  const s = store.get();
  return toParamsInput(s.presetName, s.overrides, s.rendering);
};

if (typeof window !== 'undefined') {
  window.__diopterDemo = {
    input: currentInput,
    resolved: () => resolveParams(currentInput()).params,
    status: () => store.get().lens.status,
  };
}

const onReady = (status: MagnifierStatus) => dispatch(actions.setLens, { status, unsupported: null });
const onUnsupported = (unsupported: UnsupportedReason) =>
  dispatch(actions.setLens, { status: null, unsupported });
const onMove = (p: Point) => rememberPosition(p);

export function Lens({ stage }: { stage: HTMLElement | null }): ReactNode {
  const presetName = useStore((s) => s.presetName);
  const overrides = useStore((s) => s.overrides);
  const rendering = useStore((s) => s.rendering);
  const interaction = useStore((s) => s.view.interaction);
  const frame = useStore((s) => s.view.frame);
  const start = useCallback(() => startPosition(stage), [stage]);
  if (!stage) return null;
  const p = start();
  return (
    <Magnifier
      preset={presetName}
      {...overrides}
      rendering={rendering}
      interaction={interaction}
      defaultX={p?.x}
      defaultY={p?.y}
      onReady={onReady}
      onUnsupported={onUnsupported}
      onMove={onMove}
    >
      {frame === 'none' ? undefined : <Frame kind={frame} />}
    </Magnifier>
  );
}
