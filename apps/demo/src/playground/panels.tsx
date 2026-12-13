/**
 * The stage's test content (04-demo §3, DEMO-M3), one panel per tab. Static: none of it reads the store, so a
 * slider drag never re-renders it. Nothing here scrolls, animates by itself or uses fixed/sticky positioning
 * (FACT-2, FACT-3): Safari drops the scope filter for any of those.
 */
import { memo, type ReactNode, useEffect, useRef, useState } from 'react';
import city640 from '../assets/photos/city-640.jpg';
import city1280 from '../assets/photos/city-1280.jpg';
import city1920 from '../assets/photos/city-1920.jpg';
import credits from '../assets/photos/credits.json';
import fabric640 from '../assets/photos/fabric-640.jpg';
import fabric1280 from '../assets/photos/fabric-1280.jpg';
import fabric1920 from '../assets/photos/fabric-1920.jpg';
import leaves640 from '../assets/photos/leaves-640.jpg';
import leaves1280 from '../assets/photos/leaves-1280.jpg';
import leaves1920 from '../assets/photos/leaves-1920.jpg';
import { BarGroups, Checker, GridChart, Ruler, SiemensStar } from './charts';
import styles from './panels.module.css';

// ── Text ─────────────────────────────────────────────────────────────────────

const SCRIPTS =
  'Ελληνικά φως · Кириллица свет · 日本語 光 · 한국어 빛 · العربية ضوء · עברית אור · हिन्दी प्रकाश · ไทย แสง · Tiếng Việt ánh sáng';

function SerifColumn(): ReactNode {
  return (
    <div className={styles.serif}>
      <p className={styles.s32}>Light bends where glass begins.</p>
      <p className={styles.s18}>
        A convex lens held above a page gathers the rays leaving each letter and bends them toward your eye,
        so the letters look larger than they are. Lift it higher and the image grows, until at the focal point
        it smears into a blur and then turns upside down.
      </p>
      <p className={styles.s14}>
        Medieval readers laid polished hemispheres of beryl and quartz flat on the manuscript to make out
        faded ink. These reading stones were the first magnifiers: plano-convex lenses resting on the page,
        much as a drop of water does.
      </p>
      <p className={styles.s12}>
        Every glass bends blue light a little more than red. The Abbe number measures how much: crown glass
        around 64, dense flint near 26, polycarbonate about 30. A low Abbe number paints coloured fringes
        along every high-contrast edge near the rim of the lens.
      </p>
      <p className={styles.s10}>
        Fresnel lenses fold the same curvature into concentric rings, each a thin slice of the original
        surface. They keep most of the power at a fraction of the thickness, at the cost of faint seams and
        glints where the rings meet.
      </p>
    </div>
  );
}

function SansColumn(): ReactNode {
  return (
    <div className={styles.sans}>
      <p className={styles.s32}>Index of refraction</p>
      <p className={styles.s18}>
        Water slows light to three quarters of its speed in air (n = 1.333). Crown glass reaches 1.517,
        sapphire 1.768 and diamond 2.417. The higher the index, the harder a surface of the same shape bends
        light.
      </p>
      <p className={styles.s14}>
        Diopter traces rays through the actual lens shape, per colour channel, and turns the result into
        displacement maps for an SVG filter. Moving the lens never recomputes them; changing its shape or
        height does.
      </p>
      <p className={styles.s12}>
        A rounded rim acts like a curved mirror: it reflects the room around the lens and shows total internal
        reflection, the bright band you see at the edge of a real magnifying glass.
      </p>
      <p className={styles.s10}>
        Settings are physical: millimetres, refractive index, Abbe number, height above the page. There is no
        target magnification. It follows from the optics, as it does with a real lens.
      </p>
    </div>
  );
}

function FinePrint(): ReactNode {
  return (
    <div className={styles.fine}>
      <p className={styles.scripts} lang="mul">
        {SCRIPTS}
      </p>
      <p className={styles.s8}>
        8 px: The image inverts past the focal point. 0123456789 Il1| O0 rn m — “quotes” ‘apostrophes’ ½ ¼ ° ±
        × µ
      </p>
      <p className={styles.s7}>
        7 px: Magnification depends on the height of the lens above the page and on the shape of both
        surfaces.
      </p>
      <p className={styles.s6}>
        6 px: The fine print. Results vary by browser: Chromium refracts with backdrop-filter, Firefox and
        Safari inside a scope.
      </p>
    </div>
  );
}

function TextPanel(): ReactNode {
  return (
    <div className={styles.text}>
      <h2 className={styles.s72}>Reading stones</h2>
      <SerifColumn />
      <SansColumn />
      <FinePrint />
    </div>
  );
}

// ── Photo ────────────────────────────────────────────────────────────────────

interface Photo {
  id: 'fabric' | 'city' | 'leaves';
  srcs: [string, string, string];
  alt: string;
}

const PHOTOS: Photo[] = [
  { id: 'fabric', srcs: [fabric640, fabric1280, fabric1920], alt: 'Close-up of a woven wool shawl' },
  {
    id: 'city',
    srcs: [city640, city1280, city1920],
    alt: 'A waterfront skyline at night, reflected in the bay',
  },
  { id: 'leaves', srcs: [leaves640, leaves1280, leaves1920], alt: 'Coleus leaves with serrated edges' },
];

const srcSet = (p: Photo) => `${p.srcs[0]} 640w, ${p.srcs[1]} 1280w, ${p.srcs[2]} 1920w`;
const credit = (id: Photo['id']) => credits.find((c) => c.id === id);

function PhotoFigure({
  photo,
  sizes,
  className,
}: {
  photo: Photo;
  sizes: string;
  className?: string | undefined;
}): ReactNode {
  const c = credit(photo.id);
  return (
    <figure className={`${styles.photo} ${className ?? ''}`}>
      <img
        src={photo.srcs[1]}
        srcSet={srcSet(photo)}
        sizes={sizes}
        alt={photo.alt}
        loading="lazy"
        decoding="async"
      />
      {c && (
        <figcaption>
          {c.title} · {c.author} · {c.license}
        </figcaption>
      )}
    </figure>
  );
}

function PhotoPanel(): ReactNode {
  const [fabric, city, leaves] = PHOTOS as [Photo, Photo, Photo];
  return (
    <div className={styles.photos}>
      <PhotoFigure photo={fabric} sizes="(max-width: 820px) 100vw, 45vw" className={styles.big} />
      <PhotoFigure photo={city} sizes="(max-width: 820px) 50vw, 30vw" />
      <PhotoFigure photo={leaves} sizes="(max-width: 820px) 50vw, 30vw" />
    </div>
  );
}

// ── Grid ─────────────────────────────────────────────────────────────────────

function Tile({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string | undefined;
}) {
  return (
    <div className={`${styles.tile} ${className ?? ''}`}>
      <div className={styles.tileBody}>{children}</div>
      <span className={styles.tileLabel}>{label}</span>
    </div>
  );
}

function Charts({ ink, paper }: { ink: string; paper: string }): ReactNode {
  return (
    <>
      <Tile label="1 px grid, 8 px cells" className={styles.wide}>
        <GridChart ink={ink} paper={paper} />
      </Tile>
      <Tile label="Siemens star, 72 spokes" className={styles.star}>
        <SiemensStar ink={ink} paper={paper} size={200} />
      </Tile>
      <Tile label="Checkerboard, 2 px">
        <Checker square={2} ink={ink} paper={paper} />
      </Tile>
      <Tile label="Checkerboard, 4 px">
        <Checker square={4} ink={ink} paper={paper} />
      </Tile>
      <Tile label="Checkerboard, 8 px">
        <Checker square={8} ink={ink} paper={paper} />
      </Tile>
      <Tile label="Bars: 1, 1.5, 2, 3, 4 px" className={styles.bars}>
        <BarGroups ink={ink} />
      </Tile>
      <Tile label="Ruler, CSS millimetres" className={styles.ruler}>
        <Ruler mm={100} ink={ink} paper={paper} />
      </Tile>
    </>
  );
}

function GridPanel(): ReactNode {
  return (
    <div className={styles.grid}>
      <Charts ink="#000" paper="#fff" />
    </div>
  );
}

// ── Video ────────────────────────────────────────────────────────────────────

const reducedMotion = () =>
  typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Plays only while its tab is visible, and never starts by itself under
 * `prefers-reduced-motion: reduce` (DEC-Toy); the button plays it on request.
 */
function VideoPanel({ active }: { active: boolean }): ReactNode {
  const ref = useRef<HTMLVideoElement>(null);
  const [wanted, setWanted] = useState(() => !reducedMotion());
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (active && wanted) v.play().catch(() => setPlaying(false));
    else v.pause();
  }, [active, wanted]);

  return (
    <div className={styles.video}>
      <div className={styles.videoBar}>
        <button type="button" onClick={() => setWanted(!playing)}>
          {playing ? 'Pause' : 'Play'}
        </button>
        <span>
          Game of Life and a Mandelbrot zoom, generated with ffmpeg. Plays only while this tab is shown.
        </span>
      </div>
      <video
        ref={ref}
        muted
        loop
        playsInline
        preload="metadata"
        poster="/media/pattern-poster.jpg"
        width={1280}
        height={720}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        data-testid="stage-video"
      >
        <source src="/media/pattern.webm" type="video/webm" />
        <source src="/media/pattern.mp4" type="video/mp4" />
      </video>
    </div>
  );
}

// ── Dark ─────────────────────────────────────────────────────────────────────

function DarkPanel(): ReactNode {
  return (
    <div className={styles.dark}>
      <div className={styles.darkText}>
        <h2 className={styles.s32}>Reflections show best on dark pages</h2>
        <SansColumn />
      </div>
      <div className={styles.gradient} aria-hidden="true" />
      <div className={styles.darkCharts}>
        <Charts ink="#e8e8e8" paper="#0c0c0c" />
      </div>
    </div>
  );
}

// ── Mixed ────────────────────────────────────────────────────────────────────

function MixedPanel(): ReactNode {
  const city = PHOTOS[1]!;
  return (
    <article className={styles.mixed}>
      <header className={styles.masthead}>
        <span>The Optical Review</span>
        <span>Vol. 3 · Lenses</span>
      </header>
      <h2 className={styles.mixedTitle}>A city seen through glass</h2>
      <PhotoFigure photo={city} sizes="(max-width: 820px) 100vw, 40vw" className={styles.mixedPhoto} />
      <div className={styles.columns}>
        <p>
          <span className={styles.dropcap}>T</span>he window lights of a waterfront at night are tiny, sharp
          and bright: exactly what a magnifying glass is for. Each one is a point source, and a lens with a
          low Abbe number spreads it into a little rainbow near the rim.
        </p>
        <p>
          Hold a reading glass close and the city grows only a little. Raise it toward the focal point and the
          skyline swells, softens, then flips. Past that height, the image hangs upside down and shrinks
          again.
        </p>
        <blockquote className={styles.pull}>“Realism wins over legibility.”</blockquote>
        <p>
          A Fresnel sheet does the same with rings instead of a bulge. You can see its seams as thin circles,
          and the rings catch the light like grooves on a record.
        </p>
        <p className={styles.s10}>
          Fine print: magnification is paraxial and measured at the centre of the lens; real lenses magnify
          more toward the rim.
        </p>
      </div>
      <aside className={styles.sidebar}>
        <Tile label="Checkerboard, 4 px">
          <Checker square={4} />
        </Tile>
        <Tile label="Siemens star" className={styles.star}>
          <SiemensStar size={140} />
        </Tile>
      </aside>
    </article>
  );
}

// ── The stage's panels ───────────────────────────────────────────────────────

export const Panels: (props: { tab: string; videoActive: boolean }) => ReactNode = memo(function Panels({
  tab,
  videoActive,
}: {
  tab: string;
  videoActive: boolean;
}) {
  return (
    <>
      <section className={styles.panel} hidden={tab !== 'text'} aria-label="Text" data-panel="text">
        <TextPanel />
      </section>
      <section className={styles.panel} hidden={tab !== 'photo'} aria-label="Photos" data-panel="photo">
        <PhotoPanel />
      </section>
      <section className={styles.panel} hidden={tab !== 'grid'} aria-label="Grids" data-panel="grid">
        <GridPanel />
      </section>
      <section className={styles.panel} hidden={tab !== 'video'} aria-label="Video" data-panel="video">
        <VideoPanel active={videoActive} />
      </section>
      <section className={styles.panel} hidden={tab !== 'dark'} aria-label="Dark" data-panel="dark">
        <DarkPanel />
      </section>
      <section className={styles.panel} hidden={tab !== 'mixed'} aria-label="Mixed" data-panel="mixed">
        <MixedPanel />
      </section>
    </>
  );
});
