/**
 * The playground's sidebar (04-demo §3): three tabs, Parameters (the ray diagram, the preset and every lens
 * parameter), Debug (mode, layers, FPS, maps) and Code (snippets, preset JSON). Only the shown tab is mounted, so
 * the FPS loop and the map viewers run only while Debug is open. It sits outside the scope, so it may scroll and
 * redraw freely.
 */
import { lazy, type ReactNode, Suspense } from 'react';
import { actions, dispatch, type SidebarTab, useStore } from '../lib/store';
import { CodePanel } from './CodePanel';
import { ParametersPanel } from './Controls';
import styles from './Sidebar.module.css';
import { arrowNav } from './Toolbar';

const DebugPanel = lazy(() => import('./DebugPanel'));

const TABS: readonly SidebarTab[] = ['parameters', 'debug', 'code'];
const LABELS: Record<SidebarTab, string> = { parameters: 'Parameters', debug: 'Debug', code: 'Code' };

export function Sidebar(): ReactNode {
  const tab = useStore((s) => s.view.sidebar);
  const pick = (t: SidebarTab) => dispatch(actions.setView, { sidebar: t });
  return (
    <aside className={styles.sidebar} aria-label="Lens settings">
      <div className={styles.tabs} role="tablist" aria-label="Sidebar">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            id={`sidebar-tab-${t}`}
            data-id={t}
            aria-selected={tab === t}
            aria-controls="sidebar-panel"
            tabIndex={tab === t ? 0 : -1}
            className={styles.tab}
            onClick={() => pick(t)}
            onKeyDown={(e) => arrowNav(e, TABS, tab, pick)}
            data-testid={`sidebar-${t}`}
          >
            {LABELS[t]}
          </button>
        ))}
      </div>
      <div
        className={styles.panel}
        role="tabpanel"
        id="sidebar-panel"
        aria-labelledby={`sidebar-tab-${tab}`}
        data-tab={tab}
      >
        {tab === 'parameters' && <ParametersPanel />}
        {tab === 'debug' && (
          <Suspense fallback={<p className={styles.loading}>Loading…</p>}>
            <DebugPanel />
          </Suspense>
        )}
        {tab === 'code' && <CodePanel />}
      </div>
    </aside>
  );
}
