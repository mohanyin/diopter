/**
 * A demo-only frame for the lens: a black or chrome ring with a handle, like most real magnifiers. Rendered as
 * `<Magnifier>` children, so it lands in `lens.slot` (diameter-sized, `--diopter-diameter`) and moves with the
 * lens. Static CSS only: no animation, nothing that catches the pointer (the slot has `pointer-events: none`).
 *
 * The ring starts exactly at the glass's edge instead of covering it: the reflection canvas paints over the slot
 * (screen-blended, black outside the disc), so a ring overlapping the glass would get the rim's reflections drawn
 * on top of it.
 */
import type { ReactNode } from 'react';
import type { FrameKind } from '../lib/store';
import styles from './Frame.module.css';

export const FRAME_OPTIONS: { value: FrameKind; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'black', label: 'Black ring' },
  { value: 'chrome', label: 'Chrome ring' },
];

export function Frame({ kind }: { kind: FrameKind }): ReactNode {
  if (kind === 'none') return null;
  return (
    <div
      className={`${styles.frame} ${styles[kind]}`}
      data-testid="lens-frame"
      data-frame={kind}
      aria-hidden="true"
    >
      <div className={styles.arm}>
        <div className={styles.neck} />
        <div className={styles.grip} />
      </div>
      <div className={styles.ring} />
    </div>
  );
}
