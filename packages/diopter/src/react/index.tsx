'use client';
/**
 * @mohanyin/diopter/react: React bindings (docs/plans/03-react.md).
 *
 * Thin by design: core owns params, optics, DOM layers and pointer interaction. This file owns the React
 * lifecycle, the scope context and the children portal.
 *
 * - One core instance per mount, created in `useEffect` (refs are attached before passive effects run, so a
 *   <Magnifier> inside <MagnifierScope> can read the scope element on its first effect).
 * - Param props reach the instance through `update()` whenever their value changes (compared as JSON: params
 *   are plain data). Values set through the handle's `setParams` last until the next param-prop change.
 * - Re-created only when the scope, container, interaction or rendering mode changes.
 */
import {
  type ComponentPropsWithoutRef,
  createContext,
  type ForwardRefExoticComponent,
  forwardRef,
  type ReactNode,
  type RefAttributes,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  createMagnifier,
  type DerivedOptics,
  type MagnifierInstance,
  type MagnifierStatus,
  type ParamsInput,
  type Point,
  type UnsupportedReason,
} from '../index';
import { DEV, warn } from '../util/warn';

export type MagnifierProps = ParamsInput & {
  /** Controlled position: the lens centre in viewport CSS px. Give both or neither. */
  x?: number | undefined;
  y?: number | undefined;
  /** Uncontrolled starting position. Default: the viewport centre. */
  defaultX?: number | undefined;
  defaultY?: number | undefined;
  /** Default `'follow'`, or `'none'` when the position is controlled. */
  interaction?: 'follow' | 'drag' | 'none' | undefined;
  /** Where the lens is mounted. Default `document.body`. */
  container?: HTMLElement | null | undefined;
  onMove?: ((p: Point) => void) | undefined;
  onReady?: ((status: MagnifierStatus) => void) | undefined;
  onUnsupported?: ((reason: UnsupportedReason) => void) | undefined;
  /** Rendered inside the lens (`lens.slot`): a frame or handle that moves with it. */
  children?: ReactNode;
};

/** Stable for the component's lifetime. Methods are no-ops (and getters null) before the lens mounts. */
export interface MagnifierHandle {
  setPosition(x: number, y: number): void;
  setParams(patch: ParamsInput): void;
  readonly position: Point | null;
  readonly optics: DerivedOptics | null;
  readonly status: MagnifierStatus | null;
  sourcePointAt(x: number, y: number): Point | null;
  /** Escape hatch: the core instance. */
  readonly instance: MagnifierInstance | null;
}

const ScopeContext = createContext<RefObject<HTMLDivElement | null> | null>(null);

/** Wraps the content the lens may refract. Needed for Firefox and Safari (DEC-A); harmless in Chromium. */
export const MagnifierScope: ForwardRefExoticComponent<
  ComponentPropsWithoutRef<'div'> & RefAttributes<HTMLDivElement>
> = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<'div'>>(function MagnifierScope(props, ref) {
  const el = useRef<HTMLDivElement | null>(null);
  const setRef = useCallback(
    (node: HTMLDivElement | null) => {
      el.current = node;
      if (typeof ref === 'function') ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );
  return (
    <ScopeContext.Provider value={el}>
      <div {...props} ref={setRef} />
    </ScopeContext.Provider>
  );
});

const PARAM_KEYS = [
  'preset',
  'geometry',
  'material',
  'placement',
  'environment',
  'wear',
  'rendering',
] as const;

/** A physically based magnifying glass. Renders nothing on the server. */
export const Magnifier: ForwardRefExoticComponent<MagnifierProps & RefAttributes<MagnifierHandle>> =
  forwardRef<MagnifierHandle, MagnifierProps>(function Magnifier(props, ref) {
    const { x, y, container, children } = props;
    const controlled = x !== undefined || y !== undefined;
    const interaction = props.interaction ?? (controlled ? 'none' : 'follow');
    const params: ParamsInput = {};
    for (const k of PARAM_KEYS) if (props[k] !== undefined) (params as Record<string, unknown>)[k] = props[k];
    const paramsKey = JSON.stringify(params);
    const mode = props.rendering?.mode;

    const scopeRef = useContext(ScopeContext);
    const latest = useRef(props);
    latest.current = props;
    const paramsRef = useRef(params);
    paramsRef.current = params;
    /** The params the instance last received, so mounting doesn't send them twice. */
    const appliedKey = useRef('');
    const instRef = useRef<MagnifierInstance | null>(null);
    const [inst, setInst] = useState<MagnifierInstance | null>(null);

    useDevWarnings(props, controlled, interaction);

    // biome-ignore lint/correctness/useExhaustiveDependencies: position and params are applied by the effects below; mode is read through paramsRef
    useEffect(() => {
      const p = latest.current;
      const start =
        p.x !== undefined && p.y !== undefined
          ? { x: p.x, y: p.y }
          : p.defaultX !== undefined && p.defaultY !== undefined
            ? { x: p.defaultX, y: p.defaultY }
            : undefined;
      const lens = createMagnifier({
        ...paramsRef.current,
        scope: scopeRef?.current ?? null,
        container,
        position: start,
        interaction,
        onMove: (pt) => {
          latest.current.onMove?.(pt);
          // Controlled: the parent decides where the lens goes.
          if (latest.current.x !== undefined || latest.current.y !== undefined) return false;
          return undefined;
        },
        onReady: (s) => latest.current.onReady?.(s),
        onUnsupported: (r) => latest.current.onUnsupported?.(r),
      });
      appliedKey.current = JSON.stringify(paramsRef.current);
      instRef.current = lens;
      setInst(lens);
      return () => {
        lens.destroy();
        instRef.current = null;
        setInst(null);
      };
    }, [scopeRef, container, interaction, mode]);

    useEffect(() => {
      if (!inst || appliedKey.current === paramsKey) return;
      appliedKey.current = paramsKey;
      inst.update(paramsRef.current);
    }, [inst, paramsKey]);

    useEffect(() => {
      if (inst && x !== undefined && y !== undefined) inst.setPosition(x, y);
    }, [inst, x, y]);

    useImperativeHandle(
      ref,
      () => ({
        setPosition: (px, py) => instRef.current?.setPosition(px, py),
        setParams: (patch) => instRef.current?.setParams(patch),
        get position() {
          return instRef.current?.position ?? null;
        },
        get optics() {
          return instRef.current?.optics ?? null;
        },
        get status() {
          return instRef.current?.status ?? null;
        },
        sourcePointAt: (px, py) => instRef.current?.sourcePointAt(px, py) ?? null,
        get instance() {
          return instRef.current;
        },
      }),
      [],
    );

    const slot = inst?.slot;
    return slot && children !== undefined ? createPortal(children, slot) : null;
  });

/** React-style dev warnings for controlled-position mistakes. */
function useDevWarnings(props: MagnifierProps, controlled: boolean, interaction: string): void {
  const wasControlled = useRef(controlled);
  // DEV is a build-time constant: production builds drop everything below.
  if (!DEV) return;
  if ((props.x === undefined) !== (props.y === undefined)) {
    warn('<Magnifier>: pass both `x` and `y` for a controlled position, or neither.');
  }
  if (controlled && interaction !== 'none' && !props.onMove) {
    warn(
      '<Magnifier>: `x`/`y` are controlled and `interaction` is set, but there is no `onMove`: the lens can never move. Add `onMove` or remove `interaction`.',
    );
  }
  if (wasControlled.current !== controlled) {
    warn(
      '<Magnifier>: switched between controlled and uncontrolled position. Pick one for the lifetime of the component.',
    );
    wasControlled.current = controlled;
  }
}
