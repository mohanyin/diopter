/**
 * The top of the Parameters tab, after Lightroom's histogram: a dark well with the live ray diagram (DEMO-S2) as a
 * wide, short optical bench, and the optics readouts (DEMO-M5) in a row under it, like the photo's exposure
 * details under the histogram. Pinned: the parameters scroll beneath it.
 */
import { computeOptics, type DerivedOptics } from '@mohanyin/diopter';
import { type ReactNode, useMemo } from 'react';
import { effective, toMm, toParamsInput } from '../lib/params';
import { useStore } from '../lib/store';
import { orientationText, RayDiagram } from '../viz/RayDiagram';
import styles from './Sidebar.module.css';

const fmt = (v: number, digits = 1) => (Number.isFinite(v) ? v.toFixed(digits) : '∞');

function Readouts({ optics, heightMm }: { optics: DerivedOptics; heightMm: number }): ReactNode {
  const flat = !Number.isFinite(optics.focalLengthMm);
  return (
    <div className={styles.readouts} aria-live="polite" data-testid="readouts">
      <span title="Effective focal length">
        f <b data-testid="focal">{flat ? '∞' : `${fmt(optics.focalLengthMm)} mm`}</b>
      </span>
      <span title="Optical power, diopters">
        <b>
          {optics.diopters >= 0 ? '+' : ''}
          {fmt(optics.diopters)}
        </b>{' '}
        D
      </span>
      <span title="Paraxial magnification at the current height (green)">
        <b data-testid="magnification">{fmt(optics.magnification, 2)}×</b>
      </span>
      <span title="Height above the page">
        h <b>{fmt(heightMm)} mm</b>
      </span>
      {!flat && (
        <span title="Height at which the image inverts">
          flip <b data-testid="flip">{fmt(optics.flipHeightMm)} mm</b>
        </span>
      )}
    </div>
  );
}

/** Flipped / near focus, in the well's corner (where Lightroom puts its clipping warnings). */
function Flags({ optics, heightMm }: { optics: DerivedOptics; heightMm: number }): ReactNode {
  const flat = !Number.isFinite(optics.focalLengthMm);
  const ratio = heightMm / optics.flipHeightMm;
  const near = !optics.inverted && !flat && (ratio > 0.85 || Math.abs(optics.magnification) > 8);
  if (!optics.inverted && !near) return null;
  return optics.inverted ? (
    <span className={`${styles.flag} ${styles.flagWarn}`} role="status" title="Past the focal point">
      Flipped<span className="visually-hidden">: the lens is past its focal point</span>
    </span>
  ) : (
    <span className={styles.flag} role="status" title="Near the focal point: the image blows up">
      Near focus<span className="visually-hidden">: the image blows up</span>
    </span>
  );
}

export function RayPanel(): ReactNode {
  const presetName = useStore((s) => s.presetName);
  const overrides = useStore((s) => s.overrides);
  const { input, optics, heightMm } = useMemo(() => {
    const input = toParamsInput(presetName, overrides, {});
    return {
      input,
      optics: computeOptics(input),
      heightMm: toMm(effective(presetName, overrides).placement.height),
    };
  }, [presetName, overrides]);
  return (
    <details className={styles.rayPanel} open>
      <summary>Ray diagram</summary>
      <div className={styles.well} data-testid="ray-panel" title={`${orientationText(optics)}.`}>
        <div className={styles.bench}>
          <RayDiagram input={input} variant="panel" />
          <Flags optics={optics} heightMm={heightMm} />
        </div>
        <Readouts optics={optics} heightMm={heightMm} />
      </div>
    </details>
  );
}
