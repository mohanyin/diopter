/**
 * The playground (`/`), 04-demo §3: a slim bar (frame, follow/drag, share) over the stage, the background picker
 * floating at the stage's bottom, and the full-height sidebar (Parameters / Debug / Code) on the right. Switching
 * sidebar tabs re-renders this component but not the memoized stage.
 */
import { type ReactNode, useEffect } from 'react';
import { shareQuery, store, useStore } from '../lib/store';
import { useAltDragLights } from './LightEditor';
import styles from './Playground.module.css';
import { Sidebar } from './Sidebar';
import { Stage } from './Stage';
import { BackgroundBar, LensSwitches, LinkNotices, ShareButton, StageNotice } from './Toolbar';

/** Keeps the address bar in sync with the settings (history.replaceState, debounced 300 ms; 04-demo §5). */
function useUrlSync(): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = shareQuery(store.get());
    const write = () => {
      const q = shareQuery(store.get());
      if (location.pathname === '/' && location.search !== q)
        history.replaceState(history.state, '', `/${q}`);
    };
    write();
    const unsubscribe = store.subscribe(() => {
      const q = shareQuery(store.get());
      if (q === last) return;
      last = q;
      clearTimeout(timer);
      timer = setTimeout(write, 300);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, []);
}

export function Playground(): ReactNode {
  const tab = useStore((s) => s.view.tab);
  useUrlSync();
  useAltDragLights();
  return (
    <main className={styles.playground}>
      <div className={styles.bar}>
        <LensSwitches />
        <div className={styles.actions}>
          <ShareButton />
        </div>
      </div>
      <LinkNotices />
      <div className={styles.stageWrap}>
        <Stage tab={tab} videoActive={tab === 'video'} />
        <StageNotice />
        <BackgroundBar />
      </div>
      <Sidebar />
    </main>
  );
}
