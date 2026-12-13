import { afterEach, describe, expect, it, vi } from 'vitest';
import { bytesToBase64, bytesToDataUrl, CspError, loadWithFallback, swapHref } from '../../src/maps/images';

function bytes(n: number, seed = 7): Uint8Array {
  const out = new Uint8Array(n);
  let s = seed;
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) >>> 0;
    out[i] = s >>> 24;
  }
  return out;
}

describe('base64', () => {
  it('matches Buffer for every length mod 3 and across chunk boundaries', () => {
    for (const n of [0, 1, 2, 3, 4, 5, 255, 24575, 24576, 24577, 3 * 8192 * 2 + 1]) {
      const b = bytes(n, n + 1);
      expect(bytesToBase64(b)).toBe(Buffer.from(b).toString('base64'));
    }
  });

  it('handles a 640² uncompressed map (1.6 MB) without hitting argument limits', () => {
    const b = bytes(640 * 640 * 4 + 1000);
    expect(bytesToBase64(b)).toBe(Buffer.from(b).toString('base64'));
  });

  it('works on a subarray view', () => {
    const b = bytes(100).subarray(13, 77);
    expect(bytesToBase64(b)).toBe(Buffer.from(b).toString('base64'));
  });

  it('builds a PNG data: URL', () => {
    expect(bytesToDataUrl(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe('data:image/png;base64,iVBORw==');
  });
});

describe('swapHref', () => {
  it('sets both href and xlink:href', () => {
    const calls: string[][] = [];
    const el = {
      setAttribute: (n: string, v: string) => calls.push([n, v]),
      setAttributeNS: (ns: string, n: string, v: string) => calls.push([ns, n, v]),
    } as unknown as Element;
    swapHref(el, 'blob:x');
    expect(calls).toEqual([
      ['href', 'blob:x'],
      ['http://www.w3.org/1999/xlink', 'xlink:href', 'blob:x'],
    ]);
  });
});

describe('loadWithFallback (stubbed DOM)', () => {
  const originalImage = (globalThis as { Image?: unknown }).Image;
  afterEach(() => {
    vi.restoreAllMocks();
    (globalThis as { Image?: unknown }).Image = originalImage;
  });

  /** Image stub whose decode() succeeds only for URLs that `allow` accepts. */
  function stubImage(allow: (src: string) => boolean): string[] {
    const decoded: string[] = [];
    (globalThis as { Image?: unknown }).Image = class {
      src = '';
      decoding = '';
      decode(): Promise<void> {
        decoded.push(this.src.slice(0, 5));
        return allow(this.src) ? Promise.resolve() : Promise.reject(new Error('EncodingError'));
      }
    };
    return decoded;
  }

  function stubUrls(): { revoked: string[] } {
    let n = 0;
    const revoked: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test/${++n}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u: string) => {
      revoked.push(u);
    });
    return { revoked };
  }

  const png = new Uint8Array([1, 2, 3]);

  it('uses a blob: URL when it decodes; revoke() releases it', async () => {
    const decoded = stubImage(() => true);
    const { revoked } = stubUrls();
    const img = await loadWithFallback(png);
    expect(img.url).toBe('blob:test/1');
    expect(decoded).toEqual(['blob:']);
    expect(revoked).toEqual([]);
    img.revoke();
    expect(revoked).toEqual(['blob:test/1']);
  });

  it('falls back to a data: URL once, revoking the failed blob: URL', async () => {
    const decoded = stubImage((src) => src.startsWith('data:'));
    const { revoked } = stubUrls();
    const img = await loadWithFallback(png);
    expect(img.url).toBe('data:image/png;base64,AQID');
    expect(decoded).toEqual(['blob:', 'data:']);
    expect(revoked).toEqual(['blob:test/1']);
    img.revoke(); // no-op for data: URLs
    expect(revoked).toEqual(['blob:test/1']);
  });

  it('rejects with CspError when both fail', async () => {
    const decoded = stubImage(() => false);
    stubUrls();
    const err = await loadWithFallback(png).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CspError);
    expect((err as CspError).name).toBe('CspError');
    expect((err as CspError).cause).toBeInstanceOf(AggregateError);
    expect(decoded).toEqual(['blob:', 'data:']);
  });
});
