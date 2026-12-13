import { Magnifier, MagnifierScope } from '@mohanyin/diopter/react';

/** The packed-fixture page: text to refract, a lens, and a frame rendered as the lens's children. */
export function Demo({ interaction }: { interaction: 'follow' | 'drag' }) {
  return (
    <MagnifierScope style={{ font: '16px/1.5 Georgia, serif', padding: 40, minHeight: '100vh' }}>
      {Array.from({ length: 30 }, (_, i) => (
        <p key={String(i)}>
          The quick brown fox jumps over the lazy dog. Pack my box with five dozen liquor jugs.
        </p>
      ))}
      <Magnifier preset="reading-glass" interaction={interaction} defaultX={300} defaultY={250}>
        <div className="frame" style={{ position: 'absolute', inset: 0, borderRadius: '50%' }} />
      </Magnifier>
    </MagnifierScope>
  );
}
