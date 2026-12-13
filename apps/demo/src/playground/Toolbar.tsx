/**
 * The playground's bars around the stage: the slim bar above it (frame, follow/drag, share), the floating
 * background picker at its bottom, and notices (a shared link that was adjusted, a browser that can't draw the lens).
 * The preset, readouts, mode toggle and code live in the sidebar (Sidebar.tsx).
 */
import { detectSupport, type Support } from '@mohanyin/diopter';
import { type KeyboardEvent, type ReactNode, useState } from 'react';
import { actions, dispatch, shareQuery, store, useStore } from '../lib/store';
import { TABS, type TabId } from '../lib/url';
import { FRAME_OPTIONS } from './Frame';
import styles from './Playground.module.css';

let support: Support | null = null;
export const getSupport = (): Support => {
  support ??= detectSupport();
  return support;
};

/** Arrow keys move along a tablist (and select, as these tabs switch instantly). */
export function arrowNav<T extends string>(
  e: KeyboardEvent,
  ids: readonly T[],
  current: T,
  pick: (id: T) => void,
): void {
  const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
  if (step === 0) return;
  e.preventDefault();
  const next = ids[(ids.indexOf(current) + step + ids.length) % ids.length]!;
  pick(next);
  const list = (e.currentTarget as HTMLElement).closest('[role="tablist"]');
  list?.querySelector<HTMLElement>(`[data-id="${next}"]`)?.focus();
}

export function ShareButton(): ReactNode {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={styles.button}
      onClick={async () => {
        const url = `${location.origin}/${shareQuery(store.get())}`;
        history.replaceState(history.state, '', `/${shareQuery(store.get())}`);
        try {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 1600);
        } catch {
          window.prompt('Copy this link:', url);
        }
      }}
    >
      {copied ? 'Link copied' : 'Share'}
    </button>
  );
}

const TAB_LABELS: Record<TabId, string> = {
  text: 'Text',
  photo: 'Photo',
  grid: 'Grid',
  video: 'Video',
  dark: 'Dark',
  mixed: 'Mixed',
};

/** What's under the lens: a rounded toolbar floating at the bottom of the stage (outside the scope). */
export function BackgroundBar(): ReactNode {
  const tab = useStore((s) => s.view.tab);
  const pick = (t: TabId) => dispatch(actions.setView, { tab: t });
  return (
    <div className={styles.floating} role="tablist" aria-label="Background">
      {TABS.map((t) => (
        <button
          key={t}
          type="button"
          role="tab"
          data-id={t}
          aria-selected={tab === t}
          tabIndex={tab === t ? 0 : -1}
          className={styles.floatingTab}
          onClick={() => pick(t)}
          onKeyDown={(e) => arrowNav(e, TABS, tab, pick)}
        >
          {TAB_LABELS[t]}
        </button>
      ))}
    </div>
  );
}

export function LensSwitches(): ReactNode {
  const interaction = useStore((s) => s.view.interaction);
  const frame = useStore((s) => s.view.frame);
  return (
    <div className={styles.switches}>
      <label
        className={styles.frameSelect}
        title="A frame drawn around the glass (demo only, not part of the library)"
      >
        Frame
        <select
          value={frame}
          onChange={(e) => {
            const v = FRAME_OPTIONS.find((o) => o.value === e.currentTarget.value);
            if (v) dispatch(actions.setView, { frame: v.value });
          }}
          data-testid="frame"
        >
          {FRAME_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <fieldset className={styles.segmented} aria-label="Interaction">
        {(['follow', 'drag'] as const).map((m) => (
          <label key={m}>
            <input
              type="radio"
              name="interaction"
              value={m}
              checked={interaction === m}
              onChange={() => dispatch(actions.setView, { interaction: m })}
            />
            {m === 'follow' ? 'Follow' : 'Drag'}
          </label>
        ))}
      </fieldset>
    </div>
  );
}

const UNSUPPORTED: Record<string, string> = {
  'needs-scope': 'this browser can only refract content inside a scope, and the lens found none.',
  'no-svg-filters': "this browser doesn't apply SVG filters to HTML content, which the lens needs.",
  csp: "the page's Content Security Policy blocks the lens's map images (img-src needs blob:).",
};

/** Shown over the stage only when this browser can't draw the lens, or draws it without reflections. */
export function StageNotice(): ReactNode {
  const unsupported = useStore((s) => s.lens.unsupported);
  const s = getSupport();
  if (unsupported || (!s.scope && !s.backdrop)) {
    return (
      <p className={styles.stageNotice} role="status" data-testid="stage-notice">
        The lens can't run here: {UNSUPPORTED[unsupported ?? 'no-svg-filters']}
      </p>
    );
  }
  if (!s.webgl2) {
    return (
      <p className={styles.stageNotice} role="status" data-testid="stage-notice">
        No WebGL2 here: the lens refracts but shows no reflections.
      </p>
    );
  }
  return null;
}

/** Problems found in a shared link (dropped fields, clamped values). */
export function LinkNotices(): ReactNode {
  const notices = useStore((s) => s.notices);
  if (notices.length === 0) return null;
  return (
    <div className={styles.linkNotice} role="alert" data-testid="link-notices">
      <div>
        <b>Some settings in this link were adjusted.</b>
        <ul>
          {notices.slice(0, 8).map((n) => (
            <li key={n}>{n}</li>
          ))}
          {notices.length > 8 && <li>…and {notices.length - 8} more</li>}
        </ul>
      </div>
      <button type="button" className={styles.linkButton} onClick={() => dispatch(actions.dismissNotices)}>
        Dismiss
      </button>
    </div>
  );
}
