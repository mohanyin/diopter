/**
 * Map viewers (DEMO-S1): what the lens computes, drawn from `debugMaps` (`@mohanyin/diopter/debug`), which samples
 * the same radial table the lens rasterizes its filter maps from. It's pure JS (~10–40 ms at 256 px), so it runs
 * in an idle callback after the params settle, never during a slider drag.
 */
import type { ParamsInput } from '@mohanyin/diopter';
import { type DebugImage, type DebugMaps, debugMaps } from '@mohanyin/diopter/debug';
import { type ReactNode, useEffect, useRef } from 'react';
import { useIdleValue } from './hooks';
import styles from './viz.module.css';

export type MapKind = 'displacement' | 'thickness' | 'normals' | 'transmission';
export const MAP_KINDS: MapKind[] = ['displacement', 'thickness', 'normals', 'transmission'];

const fmt = (v: number, digits = 1) => (Number.isFinite(v) ? v.toFixed(digits) : '–');

/** Transmission at the centre of the lens, per channel, 0…1 (read back from the image's centre pixel). */
function centreTransmission(img: DebugImage): [number, number, number] {
  const k = ((img.height >> 1) * img.width + (img.width >> 1)) * 4;
  return [img.data[k]! / 255, img.data[k + 1]! / 255, img.data[k + 2]! / 255];
}

/** Per map: a title, a short scale caption (the playground) and a long one (the docs). */
export const MAP_INFO: Record<
  MapKind,
  { title: string; short: (m: DebugMaps) => string; long: (m: DebugMaps) => string }
> = {
  displacement: {
    title: 'Displacement',
    short: (m) => `up to ${fmt(m.maxDisplacementPx)} px`,
    long: (m) =>
      `Where each point of the glass looks on the page (green light): red = sideways, green = up/down, grey = straight through, blue = no light reaches the page. Strongest offset: ${fmt(m.maxDisplacementPx)} px.`,
  },
  thickness: {
    title: 'Thickness',
    short: (m) => `0 – ${fmt(m.maxThicknessMm, 2)} mm`,
    long: (m) => `Glass each ray crosses: black = none, white = ${fmt(m.maxThicknessMm, 2)} mm.`,
  },
  normals: {
    title: 'Normals',
    short: () => 'front surface',
    long: () =>
      'Which way the front surface faces: x = red, y = green, towards you = blue. The reflections are computed from it.',
  },
  transmission: {
    title: 'Transmission',
    short: (m) => `centre ${fmt(100 * centreTransmission(m.transmission)[1], 0)}% (G)`,
    long: (m) => {
      const [r, g, b] = centreTransmission(m.transmission);
      return `Light that gets through, per channel: the tint and the reflection losses at both faces; black where no light reaches the page. Centre: R ${fmt(100 * r, 0)}%, G ${fmt(100 * g, 0)}%, B ${fmt(100 * b, 0)}%.`;
    },
  },
};

function MapCanvas({ image, kind }: { image: DebugImage | null; kind: MapKind }): ReactNode {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !image) return;
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext('2d')?.putImageData(new ImageData(image.data, image.width, image.height), 0, 0);
    canvas.dataset.drawn = 'true';
  }, [image]);
  return (
    <canvas
      ref={ref}
      className={styles.mapCanvas}
      width={256}
      height={256}
      role="img"
      aria-label={`${MAP_INFO[kind].title} map`}
      data-testid={`map-${kind}`}
    />
  );
}

export interface MapViewersProps {
  input: ParamsInput;
  /** Which maps, in order. Default: all four. */
  kinds?: MapKind[] | undefined;
  /** Image side in px. Default 256. */
  size?: number | undefined;
  /** Captions under the maps: the scale only (default) or a sentence about what the map shows. */
  captions?: 'short' | 'long' | undefined;
  className?: string | undefined;
}

export function MapViewers({
  input,
  kinds = MAP_KINDS,
  size = 256,
  captions = 'short',
  className,
}: MapViewersProps): ReactNode {
  const key = `${size}:${JSON.stringify(input)}`;
  const maps = useIdleValue(key, () => debugMaps(input, { size }));
  return (
    <div className={`${styles.maps} ${className ?? ''}`} data-testid="map-viewers" data-ready={maps !== null}>
      {kinds.map((kind) => (
        <figure key={kind} className={styles.map}>
          <MapCanvas image={maps?.[kind] ?? null} kind={kind} />
          <figcaption>
            <b>{MAP_INFO[kind].title}</b>
            {maps && <span className={styles.mapCaption}> {MAP_INFO[kind][captions](maps)}</span>}
          </figcaption>
        </figure>
      ))}
    </div>
  );
}
