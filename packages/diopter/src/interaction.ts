/**
 * Pointer interaction (02-core §6.6). Lives in core so vanilla users, React and the extension share it.
 * The lens itself is pointer-events: none (DEC-E); only the drag target takes events.
 *
 * Every move goes through `propose(p)`. The magnifier calls `onMove`; if that returns false (React's controlled
 * mode), the lens doesn't move and the caller applies the position itself.
 */
import type { Point } from './types';

export type InteractionMode = 'follow' | 'drag' | 'none';

export interface InteractionHost {
  /** Element that receives drag pointer events (inside the lens slot). Created on demand. */
  slot: HTMLElement;
  /** Restrict follow mode to this element's area (the scope), if any. */
  scope: Element | null;
  diameterPx(): number;
  position(): Point;
  propose(p: Point): void;
}

const KEY_STEP = 8;
const KEY_STEP_FAST = 32;

/** Attaches listeners for `mode`; returns a detach function. */
export function attachInteraction(mode: InteractionMode, host: InteractionHost): () => void {
  if (mode === 'follow') return attachFollow(host);
  if (mode === 'drag') return attachDrag(host);
  return () => {};
}

function attachFollow(host: InteractionHost): () => void {
  const win = host.slot.ownerDocument.defaultView;
  if (!win) return () => {};
  let touchDown = false;
  const inScope = (e: PointerEvent): boolean => {
    if (!host.scope) return true;
    const t = e.target;
    return t instanceof Node && host.scope.contains(t);
  };
  const onMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch' && !touchDown) return;
    if (!inScope(e)) return;
    host.propose({ x: e.clientX, y: e.clientY });
  };
  const onDown = (e: PointerEvent) => {
    if (e.pointerType === 'touch') touchDown = true;
    if (inScope(e)) host.propose({ x: e.clientX, y: e.clientY });
  };
  const onUp = (e: PointerEvent) => {
    if (e.pointerType === 'touch') touchDown = false;
  };
  const opts: AddEventListenerOptions = { passive: true };
  win.addEventListener('pointermove', onMove, opts);
  win.addEventListener('pointerdown', onDown, opts);
  win.addEventListener('pointerup', onUp, opts);
  win.addEventListener('pointercancel', onUp, opts);
  return () => {
    win.removeEventListener('pointermove', onMove);
    win.removeEventListener('pointerdown', onDown);
    win.removeEventListener('pointerup', onUp);
    win.removeEventListener('pointercancel', onUp);
  };
}

function attachDrag(host: InteractionHost): () => void {
  const doc = host.slot.ownerDocument;
  const target = doc.createElement('div');
  target.setAttribute('data-diopter-drag', '');
  target.tabIndex = 0;
  target.setAttribute('aria-label', 'Magnifier. Drag to move, or use the arrow keys.');
  Object.assign(target.style, {
    position: 'absolute',
    inset: '0',
    borderRadius: '50%',
    pointerEvents: 'auto',
    touchAction: 'none',
    cursor: 'grab',
    outlineOffset: '4px',
  } satisfies Partial<CSSStyleDeclaration>);
  host.slot.prepend(target);

  let grab: { id: number; dx: number; dy: number } | null = null;
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const p = host.position();
    grab = { id: e.pointerId, dx: p.x - e.clientX, dy: p.y - e.clientY };
    target.setPointerCapture(e.pointerId);
    target.style.cursor = 'grabbing';
    e.preventDefault();
  };
  const onMove = (e: PointerEvent) => {
    if (!grab || e.pointerId !== grab.id) return;
    host.propose({ x: e.clientX + grab.dx, y: e.clientY + grab.dy });
  };
  const onUp = (e: PointerEvent) => {
    if (!grab || e.pointerId !== grab.id) return;
    grab = null;
    target.style.cursor = 'grab';
  };
  const onKey = (e: KeyboardEvent) => {
    const step = e.shiftKey ? KEY_STEP_FAST : KEY_STEP;
    const d: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const v = d[e.key];
    if (!v) return;
    e.preventDefault();
    const p = host.position();
    host.propose({ x: p.x + v[0], y: p.y + v[1] });
  };
  target.addEventListener('pointerdown', onDown);
  target.addEventListener('pointermove', onMove);
  target.addEventListener('pointerup', onUp);
  target.addEventListener('pointercancel', onUp);
  target.addEventListener('keydown', onKey);
  return () => {
    target.remove();
  };
}
