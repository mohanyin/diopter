// @vitest-environment jsdom
/** React bindings with core mocked (docs/plans/03-react.md §5). */
import { act, cleanup, render } from '@testing-library/react';
import { createRef, StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MagnifierOptions, ParamsInput, Point } from '../../src/index';
import { Magnifier, type MagnifierHandle, type MagnifierProps, MagnifierScope } from '../../src/react/index';

const h = vi.hoisted(() => {
  type Fake = {
    opts: MagnifierOptions;
    update: ReturnType<typeof vi.fn>;
    setParams: ReturnType<typeof vi.fn>;
    setPosition: ReturnType<typeof vi.fn>;
    destroy: ReturnType<typeof vi.fn>;
    slot: HTMLElement;
    destroyed: boolean;
  };
  const created: Fake[] = [];
  return { created, warn: vi.fn() };
});

vi.mock('../../src/index', () => ({
  createMagnifier: (opts: MagnifierOptions) => {
    const slot = document.createElement('div');
    document.body.append(slot);
    const fake = {
      opts,
      update: vi.fn(),
      setParams: vi.fn(),
      setPosition: vi.fn(),
      destroy: vi.fn(() => {
        fake.destroyed = true;
        slot.remove();
      }),
      slot,
      destroyed: false,
      position: { x: 0, y: 0 },
      optics: { magnification: 2 },
      status: { mode: 'backdrop', overlay: true, precision: 'plain' },
      sourcePointAt: (x: number, y: number) => ({ x: x / 2, y: y / 2 }),
    };
    h.created.push(fake);
    return fake;
  },
}));
vi.mock('../../src/util/warn', () => ({ DEV: true, warn: h.warn, info: vi.fn() }));

const live = () => h.created.filter((f) => !f.destroyed);
const last = () => {
  const f = h.created.at(-1);
  if (!f) throw new Error('no instance created');
  return f;
};

beforeEach(() => {
  h.created.length = 0;
  h.warn.mockClear();
});
afterEach(cleanup);

describe('<Magnifier>', () => {
  it('creates one instance per mount and destroys it on unmount', () => {
    const { unmount } = render(<Magnifier preset="jewelers-loupe" />);
    expect(h.created).toHaveLength(1);
    expect(last().opts.preset).toBe('jewelers-loupe');
    expect(last().update).not.toHaveBeenCalled();
    unmount();
    expect(last().destroy).toHaveBeenCalledOnce();
  });

  it('leaves exactly one live instance under StrictMode', () => {
    render(
      <StrictMode>
        <Magnifier />
      </StrictMode>,
    );
    expect(live()).toHaveLength(1);
  });

  it('calls update once when a param prop changes, without re-creating', () => {
    const { rerender } = render(<Magnifier preset="jewelers-loupe" geometry={{ diameter: 30 }} />);
    rerender(<Magnifier preset="jewelers-loupe" geometry={{ diameter: 40 }} />);
    expect(h.created).toHaveLength(1);
    expect(last().update).toHaveBeenCalledOnce();
    expect(last().update).toHaveBeenLastCalledWith({ preset: 'jewelers-loupe', geometry: { diameter: 40 } });
  });

  it('does not call update on an unrelated re-render (new but equal objects)', () => {
    const { rerender } = render(<Magnifier geometry={{ diameter: 30 }} onMove={() => {}} />);
    rerender(<Magnifier geometry={{ diameter: 30 }} onMove={() => {}} />);
    expect(last().update).not.toHaveBeenCalled();
  });

  it('passes a preset switch and a removed prop through update', () => {
    const { rerender } = render(<Magnifier preset="jewelers-loupe" material="bk7" />);
    rerender(<Magnifier preset="plastic-magnifier" material="bk7" />);
    expect(last().update).toHaveBeenLastCalledWith({ preset: 'plastic-magnifier', material: 'bk7' });
    rerender(<Magnifier preset="plastic-magnifier" />);
    expect(last().update).toHaveBeenLastCalledWith({ preset: 'plastic-magnifier' });
    expect(last().update).toHaveBeenCalledTimes(2);
  });

  it('keeps a handle setParams value across an unrelated re-render', () => {
    const ref = createRef<MagnifierHandle>();
    const { rerender } = render(<Magnifier ref={ref} preset="jewelers-loupe" />);
    const patch: ParamsInput = { placement: { height: 20 } };
    ref.current?.setParams(patch);
    expect(last().setParams).toHaveBeenCalledWith(patch);
    rerender(<Magnifier ref={ref} preset="jewelers-loupe" />);
    expect(last().update).not.toHaveBeenCalled();
  });

  it('re-creates when the container changes', () => {
    const a = document.createElement('div');
    const b = document.createElement('div');
    const { rerender } = render(<Magnifier container={a} />);
    rerender(<Magnifier container={b} />);
    expect(h.created).toHaveLength(2);
    expect(h.created[0]?.destroyed).toBe(true);
    expect(last().opts.container).toBe(b);
    expect(live()).toHaveLength(1);
  });

  it('re-creates when rendering.mode changes, with the current params', () => {
    const { rerender } = render(<Magnifier preset="jewelers-loupe" rendering={{ mode: 'backdrop' }} />);
    rerender(<Magnifier preset="jewelers-loupe" rendering={{ mode: 'scope' }} />);
    expect(h.created).toHaveLength(2);
    expect(last().opts.rendering).toEqual({ mode: 'scope' });
    expect(last().update).not.toHaveBeenCalled();
  });

  it('calls the latest callbacks', () => {
    const first = vi.fn();
    const second = vi.fn();
    const ready = vi.fn();
    const { rerender } = render(<Magnifier onMove={first} />);
    rerender(<Magnifier onMove={second} onReady={ready} />);
    last().opts.onMove?.({ x: 1, y: 2 });
    last().opts.onReady?.({ mode: 'backdrop', overlay: true, precision: 'plain' });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith({ x: 1, y: 2 });
    expect(ready).toHaveBeenCalledOnce();
    expect(h.created).toHaveLength(1);
  });

  it('receives the scope element on its first create', () => {
    const scopeRef = createRef<HTMLDivElement>();
    render(
      <MagnifierScope ref={scopeRef} className="page">
        <p>text</p>
        <Magnifier />
      </MagnifierScope>,
    );
    expect(h.created).toHaveLength(1);
    expect(scopeRef.current).toBeInstanceOf(HTMLDivElement);
    expect(last().opts.scope).toBe(scopeRef.current);
    expect(scopeRef.current?.className).toBe('page');
  });

  it('returns false from onMove when controlled, so core does not move the lens', () => {
    const onMove = vi.fn<(p: Point) => void>();
    const { rerender } = render(<Magnifier x={10} y={20} interaction="drag" onMove={onMove} />);
    expect(last().opts.position).toEqual({ x: 10, y: 20 });
    expect(last().opts.onMove?.({ x: 30, y: 40 })).toBe(false);
    expect(onMove).toHaveBeenCalledWith({ x: 30, y: 40 });
    rerender(<Magnifier x={30} y={40} interaction="drag" onMove={onMove} />);
    expect(last().setPosition).toHaveBeenLastCalledWith(30, 40);
  });

  it('lets core move the lens when uncontrolled', () => {
    render(<Magnifier defaultX={5} defaultY={6} />);
    expect(last().opts.position).toEqual({ x: 5, y: 6 });
    expect(last().opts.interaction).toBe('follow');
    expect(last().opts.onMove?.({ x: 1, y: 1 })).toBeUndefined();
  });

  it('defaults interaction to none when controlled', () => {
    render(<Magnifier x={1} y={2} />);
    expect(last().opts.interaction).toBe('none');
  });

  it('portals children into the lens slot', () => {
    render(
      <Magnifier>
        <span data-testid="frame">frame</span>
      </Magnifier>,
    );
    expect(last().slot.querySelector('[data-testid="frame"]')).not.toBeNull();
  });

  it('exposes a stable handle that reads through to the live instance', () => {
    const ref = createRef<MagnifierHandle>();
    const { rerender, unmount } = render(<Magnifier ref={ref} />);
    const handle = ref.current;
    expect(handle?.optics).toEqual({ magnification: 2 });
    expect(handle?.sourcePointAt(10, 20)).toEqual({ x: 5, y: 10 });
    handle?.setPosition(3, 4);
    expect(last().setPosition).toHaveBeenCalledWith(3, 4);
    rerender(<Magnifier ref={ref} container={document.createElement('div')} />);
    expect(ref.current).toBe(handle);
    expect(handle?.instance).toBe(last());
    unmount();
    expect(ref.current).toBeNull();
  });
});

describe('dev warnings', () => {
  const messages = () => h.warn.mock.calls.map((c) => String(c[0]));

  it('warns on a half-controlled position', () => {
    render(<Magnifier x={10} />);
    expect(messages().some((m) => m.includes('pass both `x` and `y`'))).toBe(true);
  });

  it('warns when controlled with interaction but no onMove', () => {
    render(<Magnifier x={1} y={2} interaction="drag" />);
    expect(messages().some((m) => m.includes('no `onMove`'))).toBe(true);
  });

  it('does not warn for a well-formed controlled lens', () => {
    render(<Magnifier x={1} y={2} interaction="drag" onMove={() => {}} />);
    expect(h.warn).not.toHaveBeenCalled();
  });

  it('warns when switching between controlled and uncontrolled', () => {
    const { rerender } = render(<Magnifier />);
    act(() => rerender(<Magnifier x={1} y={2} />));
    expect(messages().some((m) => m.includes('switched between controlled and uncontrolled'))).toBe(true);
  });
});

// Keeps the props type honest: every param key core accepts is a prop.
const _paramKeys: Array<keyof ParamsInput & keyof MagnifierProps> = [
  'preset',
  'geometry',
  'material',
  'placement',
  'environment',
  'rendering',
];
void _paramKeys;
