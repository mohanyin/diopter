/**
 * Every built-in preset, live (/docs/presets): one small <MagnifierScope> card per preset, each with a controlled,
 * draggable <Magnifier> anchored to the card.
 *
 * Several lenses on one page (CORE-S2), kept cheap:
 * - each scope is a small, non-scrolling box clipped with `overflow: clip` (Safari's scope cost grows with the
 *   scope's size; `hidden` would make a scroll container, which Safari's filter drop counts);
 * - a lens mounts only while its card is near the viewport and unmounts when it leaves, so only a few WebGL
 *   contexts are alive at once (browsers cap them at about 16).
 *
 * Lens positions are viewport px, so a lens anchored to a card follows the card while the page scrolls: the anchor
 * is stored as fractions of the card's size and turned into a position on every scroll and resize.
 */
import { type Point, type PresetName, presets } from '@mohanyin/diopter';
import { Magnifier, type MagnifierHandle, MagnifierScope } from '@mohanyin/diopter/react';
import {
  memo,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Checker, GridChart } from '../playground/charts';
import { Link } from '../router';
import styles from './PresetGallery.module.css';
import {
  type Anchor,
  anchorToViewport,
  CENTRE,
  isWide,
  opticsFacts,
  PRESET_DESCRIPTIONS,
  viewportToAnchor,
} from './presetFacts';

const NAMES = Object.keys(presets) as PresetName[];

/** Mount lenses a little before their card scrolls into view. */
const MOUNT_MARGIN = '160px 0px';

type LensState = 'idle' | 'mounted' | 'ready' | 'unsupported';

export function PresetGallery(): ReactNode {
  return (
    <div className={styles.gallery}>
      {NAMES.map((name) => (
        <PresetCard key={name} name={name} />
      ))}
    </div>
  );
}

function PresetCard({ name }: { name: PresetName }): ReactNode {
  const stage = useRef<HTMLDivElement | null>(null);
  // Where the lens sits in the card; kept here so it survives the lens unmounting off-screen.
  const anchor = useRef<Anchor>(CENTRE);
  const near = useNearViewport(stage);
  const [state, setState] = useState<LensState>('idle');
  const label = presets[name].label ?? name;
  const facts = opticsFacts(name);
  return (
    <article
      className={isWide(name) ? `${styles.card} ${styles.wide}` : styles.card}
      data-preset={name}
      data-lens={state}
    >
      <header className={styles.head}>
        <h2 id={name} className={styles.title}>
          {label}
        </h2>
        <code className={styles.name}>{name}</code>
        <p className={styles.description}>{PRESET_DESCRIPTIONS[name]}</p>
      </header>
      <MagnifierScope ref={stage} className={styles.stage} role="img" aria-label={`${label}, live`}>
        <Sample />
        {near && <LiveLens name={name} stage={stage} anchor={anchor} onState={setState} />}
      </MagnifierScope>
      <dl className={styles.facts}>
        <div>
          <dt>Focal length</dt>
          <dd>
            {facts.focalLength}
            <span className={styles.sub}>{facts.power}</span>
          </dd>
        </div>
        <div>
          <dt>Magnification</dt>
          <dd>
            {facts.magnification}
            {facts.inverted && <span className={styles.flag}>inverted</span>}
            <span className={styles.sub}>{facts.at}</span>
          </dd>
        </div>
        <div>
          <dt>Flips at</dt>
          <dd>{facts.flipHeight}</dd>
        </div>
      </dl>
      <p className={styles.foot}>
        {state === 'unsupported' ? (
          <span className={styles.unsupported}>This browser can't draw the lens.</span>
        ) : null}
        <Link href={`/?preset=${name}`}>Open in the playground</Link>
      </p>
    </article>
  );
}

/** A controlled, draggable lens that stays where it was put in its card while the page scrolls. */
function LiveLens({
  name,
  stage,
  anchor,
  onState,
}: {
  name: PresetName;
  stage: RefObject<HTMLDivElement | null>;
  anchor: RefObject<Anchor>;
  onState: (s: LensState) => void;
}): ReactNode {
  const lens = useRef<MagnifierHandle>(null);
  const [pos, setPos] = useState<Point | null>(null);

  const place = useCallback(() => {
    const el = stage.current;
    if (!el) return;
    const p = anchorToViewport(el.getBoundingClientRect(), anchor.current);
    // Move the lens in the same frame as the scroll; the state update keeps the controlled props in step.
    lens.current?.setPosition(p.x, p.y);
    setPos((old) => (old && old.x === p.x && old.y === p.y ? old : p));
  }, [stage, anchor]);

  useLayoutEffect(() => {
    place();
    const el = stage.current;
    window.addEventListener('scroll', place, { passive: true, capture: true });
    window.addEventListener('resize', place, { passive: true });
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
    if (el) ro?.observe(el);
    return () => {
      window.removeEventListener('scroll', place, { capture: true });
      window.removeEventListener('resize', place);
      ro?.disconnect();
    };
  }, [place, stage]);

  useEffect(() => {
    onState('mounted');
    return () => onState('idle');
  }, [onState]);

  const onMove = useCallback(
    (p: Point) => {
      const el = stage.current;
      if (!el) return;
      anchor.current = viewportToAnchor(el.getBoundingClientRect(), p);
      place();
    },
    [place, stage, anchor],
  );

  if (!pos) return null;
  return (
    <Magnifier
      ref={lens}
      preset={name}
      x={pos.x}
      y={pos.y}
      interaction="drag"
      onMove={onMove}
      onReady={() => onState('ready')}
      onUnsupported={() => onState('unsupported')}
    />
  );
}

/** Whether `ref`'s element is in or near the viewport. Without IntersectionObserver, always true. */
function useNearViewport(ref: RefObject<Element | null>): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver !== 'function') {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver((entries) => setNear(entries.some((e) => e.isIntersecting)), {
      rootMargin: MOUNT_MARGIN,
    });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  return near;
}

/** The same page under every lens: text on the left, a 1 px grid and a 2 px checkerboard on the right. */
const Sample = memo(function Sample(): ReactNode {
  return (
    <div className={styles.sample} aria-hidden="true">
      <div className={styles.prose}>
        <p className={styles.lead}>Magnification follows from the glass, not from a setting.</p>
        <p>
          The shape of the lens, its material and its height above the page decide what you see. Raise a
          converging lens past its focal point and the image flips.
        </p>
        <p className={styles.sans}>
          Low-dispersion glass keeps the colours together; cheap plastic splits them into fringes at the rim.
          A rounded edge is a tiny curved mirror.
        </p>
        <p className={styles.fine}>Fine print 0123456789 · The quick brown fox jumps over the lazy dog.</p>
        <p>
          Light that enters the rim at a steep angle never leaves through the back: it reflects inside the
          glass and the edge turns into a bright ring.
        </p>
      </div>
      <div className={styles.charts}>
        <div className={styles.chart}>
          <GridChart cell={6} major={5} />
        </div>
        <div className={styles.chart}>
          <Checker square={2} />
        </div>
      </div>
    </div>
  );
});
