/**
 * The playground store (04-demo §4): `{ presetName, overrides, rendering, view }` in one external store, read
 * with selectors so a slider drag re-renders only what reads the changed slice (the lens, the readouts and the
 * controls); the stage content never re-renders.
 */
import type { Layers, MagnifierStatus, PresetName, UnsupportedReason } from '@mohanyin/diopter';
import { useSyncExternalStore } from 'react';
import {
  type DisplayUnit,
  isEmpty,
  type Overrides,
  pruneRendering,
  type RenderingInput,
  setField,
} from './params';
import { DEFAULT_PRESET, DEFAULT_TAB, decodeState, encodeState, type TabId } from './url';

export type Interaction = 'follow' | 'drag';
/** A demo-only frame drawn around the glass (playground/Frame.tsx). */
export type FrameKind = 'none' | 'black' | 'chrome';

/** The sidebar's tabs: the lens's parameters (with the ray diagram), the debug tools, the code for the lens. */
export type SidebarTab = 'parameters' | 'debug' | 'code';

export interface View {
  tab: TabId;
  interaction: Interaction;
  units: DisplayUnit;
  sidebar: SidebarTab;
  frame: FrameKind;
}

export interface LensReport {
  status: MagnifierStatus | null;
  unsupported: UnsupportedReason | null;
}

export interface State {
  presetName: PresetName;
  overrides: Overrides;
  rendering: RenderingInput;
  view: View;
  /** Problems found in a shared link. */
  notices: string[];
  lens: LensReport;
}

type Listener = () => void;

export interface Store {
  get(): State;
  set(next: State): void;
  subscribe(listener: Listener): () => void;
}

export function createStore(initial: State): Store {
  let state = initial;
  const listeners = new Set<Listener>();
  return {
    get: () => state,
    set(next) {
      if (next === state) return;
      state = next;
      for (const l of listeners) l();
    },
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}

export function initialState(search: string): State {
  const { state, notices } = decodeState(search);
  return {
    presetName: state.preset,
    overrides: state.overrides,
    rendering: pruneRendering(state.rendering),
    view: {
      tab: state.tab,
      interaction: 'follow',
      units: 'mm',
      sidebar: 'parameters',
      frame: 'none',
    },
    notices,
    lens: { status: null, unsupported: null },
  };
}

export { pruneRendering };

// ── Actions (pure: State → State) ────────────────────────────────────────────

export const actions = {
  /** Picking a preset (even the current base) clears the overrides. */
  choosePreset: (s: State, presetName: PresetName): State => ({ ...s, presetName, overrides: {} }),
  /**
   * Sets a param field; `rendering.*` paths go to the rendering options, which don't fork the preset
   * (`rendering.layers.<key>` sets one layer; `rendering.layers` replaces them all).
   */
  setField(s: State, path: string, value: unknown): State {
    if (path.startsWith('rendering.')) {
      const [key, sub] = path.slice('rendering.'.length).split('.') as [keyof RenderingInput, string?];
      const rendering = { ...s.rendering } as Record<string, unknown>;
      if (key === 'layers' && sub !== undefined) {
        const layers = { ...s.rendering.layers } as Record<string, unknown>;
        if (value === undefined) delete layers[sub];
        else layers[sub] = value;
        rendering.layers = layers;
      } else if (value === undefined) delete rendering[key];
      else rendering[key] = value;
      return { ...s, rendering: pruneRendering(rendering as RenderingInput) };
    }
    return { ...s, overrides: setField(s.presetName, s.overrides, path, value) };
  },
  /** Replaces the debug layers (`{}` = all on). */
  setLayers: (s: State, layers: Partial<Layers>): State => ({
    ...s,
    rendering: pruneRendering({ ...s.rendering, layers }),
  }),
  setView: (s: State, patch: Partial<View>): State => ({ ...s, view: { ...s.view, ...patch } }),
  setLens: (s: State, patch: Partial<LensReport>): State => ({ ...s, lens: { ...s.lens, ...patch } }),
  dismissNotices: (s: State): State => ({ ...s, notices: [] }),
};

export const isCustom = (s: State): boolean => !isEmpty(s.overrides);

export function shareQuery(s: State): string {
  return encodeState({
    preset: s.presetName,
    overrides: s.overrides,
    rendering: s.rendering,
    tab: s.view.tab,
  });
}

// ── The app's store ──────────────────────────────────────────────────────────

export const store: Store = createStore(
  initialState(typeof location === 'undefined' ? '' : location.pathname === '/' ? location.search : ''),
);

export function dispatch<A extends unknown[]>(action: (s: State, ...args: A) => State, ...args: A): void {
  store.set(action(store.get(), ...args));
}

export function useStore<T>(select: (s: State) => T): T {
  return useSyncExternalStore(
    store.subscribe,
    () => select(store.get()),
    () => select(store.get()),
  );
}

export { DEFAULT_PRESET, DEFAULT_TAB };
