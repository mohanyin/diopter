/**
 * SSR: renders in Node with no DOM globals (this file runs in the node environment) and emits only the scope
 * wrapper. Hydration is covered in hydrate.test.tsx.
 */
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Magnifier, MagnifierScope } from '../../src/react/index';

describe('server rendering', () => {
  it('has no DOM globals here', () => {
    expect(typeof document).toBe('undefined');
    expect(typeof window).toBe('undefined');
  });

  it('renders the scope wrapper and nothing for the lens', () => {
    const html = renderToString(
      <MagnifierScope className="page">
        <p>text</p>
        <Magnifier preset="jewelers-loupe">
          <span>frame</span>
        </Magnifier>
      </MagnifierScope>,
    );
    expect(html).toBe('<div class="page"><p>text</p></div>');
  });
});
