/**
 * Map PNG bytes → image URLs for `feImage` (02-core §4.3, FACT-11). Browser-only at call time; nothing here
 * touches the DOM at import time, so the module is SSR-safe.
 *
 * Order of operations for a swap: `loadWithFallback(png)` (decodes before resolving) → `swapHref(feImage, url)`
 * → revoke the previous URL. The caller owns revocation.
 */

const XLINK_NS = 'http://www.w3.org/1999/xlink';
/** Bytes per `btoa` call: a multiple of 3 (so chunks concatenate without padding) small enough for `apply`. */
const BASE64_CHUNK = 3 * 8192;

/** Thrown by `loadWithFallback` when neither a blob: nor a data: URL decodes (typically a CSP `img-src`). */
export class CspError extends Error {
  override readonly name: 'CspError' = 'CspError';
  constructor(message = 'map image failed to decode from both blob: and data: URLs', options?: ErrorOptions) {
    super(message, options);
  }
}

export interface LoadedImage {
  url: string;
  /** Releases the URL (a no-op for data: URLs). Call it after the image has been swapped out. */
  revoke(): void;
}

/** Base64 of `bytes`, chunked so large maps don't hit argument-count or string limits in `btoa`. */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK) {
    const chunk = bytes.subarray(i, Math.min(bytes.length, i + BASE64_CHUNK));
    out += btoa(String.fromCharCode.apply(null, chunk as unknown as number[]));
  }
  return out;
}

export function bytesToDataUrl(png: Uint8Array): string {
  return `data:image/png;base64,${bytesToBase64(png)}`;
}

export function bytesToObjectUrl(png: Uint8Array): string {
  return URL.createObjectURL(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
}

/** Resolves once the image at `url` is decoded and ready to paint; rejects if it can't load or decode. */
export function decodeImage(url: string): Promise<void> {
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  return img.decode();
}

/** Points an `feImage` at `url`, setting both `href` and `xlink:href` (FACT-11: older WebKit reads only the latter). */
export function swapHref(feImage: Element, url: string): void {
  feImage.setAttribute('href', url);
  feImage.setAttributeNS(XLINK_NS, 'xlink:href', url);
}

/**
 * Creates a decoded URL for a PNG: a blob: URL first; if that fails to decode (CSP without `blob:`), one retry
 * with a data: URL; if that fails too, rejects with `CspError` (the caller reports `onUnsupported('csp')`).
 */
export async function loadWithFallback(png: Uint8Array): Promise<LoadedImage> {
  let blobError: unknown;
  try {
    const url = bytesToObjectUrl(png);
    try {
      await decodeImage(url);
      return { url, revoke: () => URL.revokeObjectURL(url) };
    } catch (e) {
      URL.revokeObjectURL(url);
      throw e;
    }
  } catch (e) {
    blobError = e;
  }
  const url = bytesToDataUrl(png);
  try {
    await decodeImage(url);
  } catch (e) {
    throw new CspError(undefined, {
      cause: new AggregateError([blobError, e], 'blob: and data: decode failed'),
    });
  }
  return { url, revoke: () => {} };
}
