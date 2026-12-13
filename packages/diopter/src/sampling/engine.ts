/**
 * Rendering-engine detection from the user agent (02-core §6.1, FACT-1).
 *
 * `CSS.supports('backdrop-filter', 'url(#x)')` lies in Safari and Firefox, and feDisplacementMap rounds
 * differently per engine (DEC-K), so the engine comes from the UA. Called lazily, never at import time.
 */

export type Engine = 'chromium' | 'firefox' | 'webkit' | 'unknown';

/** The subset of `Navigator` that detection reads. */
export interface NavigatorLike {
  userAgent: string;
  userAgentData?: { brands?: { brand: string }[] } | undefined;
}

const CHROMIUM_BRANDS = /^(Chromium|Google Chrome|Microsoft Edge|Opera|Brave)$/;
/** Every browser on iOS / iPadOS is WebKit, whatever its name (CriOS, FxiOS, EdgiOS, OPiOS, GSA, …). */
const IOS = /\b(iPhone|iPad|iPod)\b|\b(CriOS|FxiOS|EdgiOS|OPiOS|OPT)\//;
const FIREFOX = /\bFirefox\//;
/** Pre-Chromium Edge (EdgeHTML) also says "Chrome/", but doesn't share Chromium's filter behaviour. */
const EDGE_HTML = /\bEdge\/\d/;
const CHROMIUM = /\b(Chrome|Chromium|HeadlessChrome|Edg|EdgA|OPR|SamsungBrowser|YaBrowser|Electron)\//;
const WEBKIT = /\bAppleWebKit\//;

/**
 * Detects the rendering engine. Prefers `navigator.userAgentData.brands` (Chromium only), then parses the UA
 * string. With no argument it reads `globalThis.navigator`; on the server (no navigator) it returns 'unknown'.
 */
export function detectEngine(nav?: NavigatorLike): Engine {
  const n: NavigatorLike | undefined =
    nav ?? (globalThis as { navigator?: NavigatorLike | undefined }).navigator ?? undefined;
  if (!n) return 'unknown';
  const brands = n.userAgentData?.brands;
  if (brands?.some((b) => CHROMIUM_BRANDS.test(b.brand))) return 'chromium';
  const ua = typeof n.userAgent === 'string' ? n.userAgent : '';
  if (IOS.test(ua)) return 'webkit';
  if (FIREFOX.test(ua)) return 'firefox';
  if (EDGE_HTML.test(ua)) return 'unknown';
  if (CHROMIUM.test(ua)) return 'chromium';
  if (WEBKIT.test(ua)) return 'webkit';
  return 'unknown';
}
