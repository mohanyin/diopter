/** Every dev message the library prints, with a docs anchor. Kept in one place so docs can quote them. */
// Anchors point at README sections on npm until the docs site has a permanent domain.
const DOCS = 'https://www.npmjs.com/package/@mohanyin/diopter';

interface Messages {
  needsScope: string;
  chromiumNoScope: string;
  backdropRoot: (what: string) => string;
  noSvgFilters: string;
  csp: string;
  param: (path: string, message: string) => string;
  noWebgl2: string;
  overlayLink: (log: string) => string;
  modeFixed: string;
}

export const MSG: Messages = {
  needsScope: `This browser can only refract content inside a scope element. Pass \`scope\` (or wrap content in <MagnifierScope>); the lens renders nothing until then. ${DOCS}#scope`,
  chromiumNoScope: `Whole-page refraction works in Chromium only; Firefox and Safari render nothing without a scope. Pass \`scope\` (or use <MagnifierScope>) for cross-browser output. Set \`rendering.mode: 'backdrop'\` to silence this. ${DOCS}#scope`,
  backdropRoot: (what: string) =>
    `An ancestor of the magnifier's container has ${what}, which confines backdrop-filter to that ancestor: the lens will only refract content inside it. ${DOCS}#backdrop-root`,
  noSvgFilters: `This browser doesn't support SVG filters on HTML content; the lens is disabled. ${DOCS}#browsers`,
  csp: `The page's Content Security Policy blocks blob: and data: images, which the lens needs for its maps (img-src). ${DOCS}#csp`,
  param: (path: string, message: string) => `${path}: ${message}`,
  noWebgl2: `WebGL2 is unavailable; reflections are disabled. ${DOCS}#webgl`,
  overlayLink: (log: string) => `The reflection shaders failed to link, so reflections are disabled: ${log}`,
  modeFixed:
    '`rendering.mode` is read when the lens is created; changing it later has no effect. Destroy and re-create the lens (<Magnifier> does this for you).',
};
