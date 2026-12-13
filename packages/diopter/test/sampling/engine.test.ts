import { describe, expect, it } from 'vitest';
import { detectEngine, type Engine } from '../../src/sampling/engine';

const UA: [name: string, ua: string, engine: Engine][] = [
  [
    'Chrome 131, Windows',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'chromium',
  ],
  [
    'Chrome 131, macOS',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'chromium',
  ],
  [
    'Chrome 131, Android',
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    'chromium',
  ],
  [
    'Edge 131, Windows',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
    'chromium',
  ],
  [
    'Edge, Android',
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 EdgA/131.0.0.0',
    'chromium',
  ],
  [
    'Opera 116, Windows',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/116.0.0.0',
    'chromium',
  ],
  [
    'Samsung Internet 27',
    'Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36',
    'chromium',
  ],
  [
    'Arc (same UA as Chrome)',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    'chromium',
  ],
  [
    'Electron 33',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) my-app/1.0.0 Chrome/130.0.6723.191 Electron/33.2.1 Safari/537.36',
    'chromium',
  ],
  [
    'Firefox 133, Windows',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
    'firefox',
  ],
  [
    'Firefox 133, macOS',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0',
    'firefox',
  ],
  ['Firefox 133, Android', 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0', 'firefox'],
  [
    'Firefox, Linux',
    'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
    'firefox',
  ],
  [
    'Safari 18, macOS',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
    'webkit',
  ],
  [
    'Safari, iPhone',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
    'webkit',
  ],
  [
    'Safari, iPad',
    'Mozilla/5.0 (iPad; CPU OS 17_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.7 Mobile/15E148 Safari/604.1',
    'webkit',
  ],
  [
    'Chrome on iOS (CriOS)',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.103 Mobile/15E148 Safari/604.1',
    'webkit',
  ],
  [
    'Firefox on iOS (FxiOS)',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15',
    'webkit',
  ],
  [
    'Edge on iOS (EdgiOS)',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 EdgiOS/131.2903.68 Mobile/15E148 Safari/605.1.15',
    'webkit',
  ],
  [
    'Legacy Edge (EdgeHTML)',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/70.0.3538.102 Safari/537.36 Edge/18.19041',
    'unknown',
  ],
  ['Node.js', 'Node.js/22', 'unknown'],
  ['empty', '', 'unknown'],
];

describe('detectEngine', () => {
  for (const [name, ua, engine] of UA) {
    it(`${name} → ${engine}`, () => {
      expect(detectEngine({ userAgent: ua })).toBe(engine);
    });
  }

  it('prefers userAgentData brands (Brave, whose UA is plain Chrome)', () => {
    const brands = [{ brand: 'Brave' }, { brand: 'Chromium' }, { brand: 'Not_A Brand' }];
    expect(detectEngine({ userAgent: '', userAgentData: { brands } })).toBe('chromium');
  });

  it('accepts each Chromium brand on its own', () => {
    for (const brand of ['Chromium', 'Google Chrome', 'Microsoft Edge', 'Opera', 'Brave']) {
      expect(
        detectEngine({ userAgent: 'x', userAgentData: { brands: [{ brand: 'Not A(Brand' }, { brand }] } }),
      ).toBe('chromium');
    }
  });

  it('falls back to the UA when brands are empty or unrecognised', () => {
    const firefox = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';
    expect(detectEngine({ userAgent: firefox, userAgentData: { brands: [] } })).toBe('firefox');
    expect(detectEngine({ userAgent: firefox, userAgentData: { brands: [{ brand: 'Not A;Brand' }] } })).toBe(
      'firefox',
    );
    expect(detectEngine({ userAgent: firefox, userAgentData: {} })).toBe('firefox');
  });

  it("reads globalThis.navigator lazily and returns 'unknown' without one", () => {
    const g = globalThis as { navigator?: unknown };
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    try {
      Object.defineProperty(globalThis, 'navigator', { value: undefined, configurable: true });
      expect(g.navigator).toBeUndefined();
      expect(detectEngine()).toBe('unknown');
      Object.defineProperty(globalThis, 'navigator', {
        value: { userAgent: UA[9]![1] },
        configurable: true,
      });
      expect(detectEngine()).toBe('firefox');
    } finally {
      if (saved) Object.defineProperty(globalThis, 'navigator', saved);
      else delete g.navigator;
    }
  });
});
