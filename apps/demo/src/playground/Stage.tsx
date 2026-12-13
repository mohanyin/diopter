/**
 * The stage (04-demo §3): one viewport, `overflow: clip`, inside a real <MagnifierScope>. Memoized on the tab:
 * a slider drag re-renders only <Lens>, which reads the store itself.
 */
import { MagnifierScope } from '@mohanyin/diopter/react';
import { memo, type ReactNode, useState } from 'react';
import { Lens } from './Lens';
import styles from './Playground.module.css';
import { Panels } from './panels';

export const Stage: (props: { tab: string; videoActive: boolean }) => ReactNode = memo(function Stage({
  tab,
  videoActive,
}: {
  tab: string;
  videoActive: boolean;
}) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  return (
    <MagnifierScope ref={setEl} className={styles.stage} data-testid="stage">
      <Panels tab={tab} videoActive={videoActive} />
      <Lens stage={el} />
    </MagnifierScope>
  );
});
