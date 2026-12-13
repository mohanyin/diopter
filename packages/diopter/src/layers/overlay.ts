/**
 * WebGL2 reflection overlay (02-core §6.5; DEC-C, DEC-H, DEC-J).
 *
 * One small opaque canvas per lens, appended to the mount after the lens root and blended with
 * `mix-blend-mode: screen`. Black is the identity for screen, so the canvas is black outside the disc and its
 * box (the disc, rounded up to even device px) stays inside the lens element's box (§6.3).
 *
 * Geometry comes from the LUT (packed by overlay-pack.ts), so the reflected rim lines up with the refracted one.
 * Renders on demand only: `update` → one render on the next frame; `place` → a transform write, plus a render
 * at full quality when a light is positional (its direction from the lens changes as the lens moves; full quality
 * costs no measurable frame time at this canvas size; measured after M9). Shaders link asynchronously
 * (KHR_parallel_shader_compile) and are polled once per frame.
 */
import type { ResolvedParams } from '../internal';
import type { OpticsLut } from '../optics/lut';
import { MM_PER_PX } from '../params/units';
import type { ClipRect } from '../sampling/types';
import type { Point } from '../types';
import { MSG } from '../util/messages';
import { frameCoalescer } from '../util/schedule';
import { DEV, warn } from '../util/warn';
import {
  canvasSize,
  dustBrightness,
  LUT_ROWS,
  packLights,
  packLut,
  packRoom,
  type Vec3,
} from './overlay-pack';
import { FS, VS } from './shaders';

export interface OverlayGeometry {
  dpr: number;
  /** Lens diameter, CSS px. */
  diameterPx: number;
}

export interface Overlay {
  readonly canvas: HTMLCanvasElement;
  /** New optics (LUT), environment or quality. Redraws once. */
  update(lut: OpticsLut, params: ResolvedParams, geom: OverlayGeometry): void;
  /**
   * The lens moved. `centre` is the lens centre in viewport CSS px. `clip` is the viewport rect the lens is
   * clipped to (a scope), or null. Redraws only with positional lights.
   */
  place(centre: Point, clip: ClipRect | null): void;
  destroy(): void;
}

const QUALITY = { low: 0, medium: 1, high: 2 } as const;
/** COMPLETION_STATUS_KHR (KHR_parallel_shader_compile). */
const COMPLETION_STATUS = 0x91b1;

let enabled = true;

/** Test hook for the e2e fixture (not exported from the package): `false` makes createOverlay return null. */
export function setOverlayEnabled(on: boolean): void {
  enabled = on;
}

/** Creates the overlay canvas inside `mount` (after the lens root). Returns null without WebGL2. */
export function createOverlay(mount: HTMLElement): Overlay | null {
  if (!enabled) return null;
  const doc = mount.ownerDocument;
  const win = doc.defaultView!;
  const canvas = doc.createElement('canvas');
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'low-power',
    premultipliedAlpha: false,
  });
  if (!gl) {
    if (DEV) warn(MSG.noWebgl2);
    return null;
  }
  canvas.width = canvas.height = 1;
  canvas.setAttribute('data-diopter-overlay', '');
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    width: '0',
    height: '0',
    pointerEvents: 'none',
    mixBlendMode: 'screen',
    willChange: 'transform',
    zIndex: '2147483000',
  } satisfies Partial<CSSStyleDeclaration>);
  mount.append(canvas);

  let parallel: KHR_parallel_shader_compile | null = null;
  let prog: WebGLProgram | null = null;
  let loc: (WebGLUniformLocation | null)[] = [];
  let tex: WebGLTexture | null = null;
  let texLut: OpticsLut | null = null;
  let linked = false;
  let lost = false;
  let lut: OpticsLut | null = null;
  let params: ResolvedParams | null = null;
  let dpr = 1;
  let size = { css: 0, backing: 1 };
  let positional = false;
  let renders = 0;
  const centre = { x: 0, y: 0 };
  let clip: ClipRect | null = null;

  // Starts compiling; never waits for the result (render polls it). Extensions are re-enabled after a restore.
  const init = () => {
    parallel = gl.getExtension('KHR_parallel_shader_compile');
    const p = gl.createProgram();
    for (const [type, src] of [
      [gl.VERTEX_SHADER, VS],
      [gl.FRAGMENT_SHADER, FS],
    ] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    prog = p;
    linked = false;
    tex = gl.createTexture();
    texLut = null;
  };

  const render = () => {
    if (lost || !prog || !lut || !params) return;
    if (!linked) {
      if (parallel && !gl.getProgramParameter(prog, COMPLETION_STATUS)) return frame.request();
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        if (DEV) warn(MSG.overlayLink(gl.getProgramInfoLog(prog) ?? ''));
        prog = null;
        return;
      }
      linked = true;
      // biome-ignore lint/correctness/useHookAtTopLevel: WebGL's useProgram, not a React hook.
      gl.useProgram(prog);
      loc = ['G', 'M', 'P', 'E', 'L', 'W'].map((n) => gl.getUniformLocation(prog!, n));
    }
    if (texLut !== lut) {
      const T = gl.TEXTURE_2D;
      gl.bindTexture(T, tex);
      gl.texImage2D(T, 0, gl.RGBA16F, lut.n, LUT_ROWS, 0, gl.RGBA, gl.FLOAT, packLut(lut, params.material));
      for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(T, k, gl.LINEAR);
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(T, k, gl.CLAMP_TO_EDGE);
      texLut = lut;
    }
    const { environment: env, material, geometry } = params;
    const n = material.ior;
    const lens: Vec3 = [
      centre.x * MM_PER_PX,
      -centre.y * MM_PER_PX,
      params.placement.heightMm + geometry.edgeThicknessMm,
    ];
    gl.viewport(0, 0, size.backing, size.backing);
    gl.uniform4f(loc[0]!, size.backing / 2, size.backing / size.css / MM_PER_PX, lut.radiusMm, lut.n);
    gl.uniform4f(
      loc[1]!,
      ((n - 1) / (n + 1)) ** 2,
      QUALITY[params.rendering.quality],
      0,
      Math.sin((env.room.horizonDeg * Math.PI) / 180),
    );
    gl.uniform3fv(loc[2]!, lens);
    gl.uniform3fv(loc[3]!, packRoom(env.room));
    gl.uniform4fv(loc[4]!, packLights(env.lights, lens, win.innerWidth, win.innerHeight));
    gl.uniform3f(loc[5]!, params.wear.scratches, params.wear.dust, dustBrightness(env, lens[2]));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (DEV) canvas.setAttribute('data-diopter-renders', String(++renders));
  };

  const frame = frameCoalescer(render);

  // Same rounding as layers.place: both boxes are even in device px, so their centres coincide.
  // The canvas clips itself to the scope with clip-path (on the blended element itself, so the screen blend still
  // reaches the page); written only when it changes.
  let clipCss = 'none';
  const move = () => {
    const half = size.css / 2;
    const left = Math.round((centre.x - half) * dpr) / dpr;
    const top = Math.round((centre.y - half) * dpr) / dpr;
    canvas.style.transform = `translate3d(${left}px, ${top}px, 0)`;
    let next = 'none';
    if (clip) {
      const t = Math.max(0, clip.y - top);
      const l = Math.max(0, clip.x - left);
      const b = Math.max(0, top + size.css - (clip.y + clip.height));
      const r = Math.max(0, left + size.css - (clip.x + clip.width));
      if (t || l || b || r) next = `inset(${t}px ${r}px ${b}px ${l}px)`;
    }
    if (next !== clipCss) canvas.style.clipPath = clipCss = next;
  };

  const onLost = (e: Event) => {
    e.preventDefault();
    lost = true;
    frame.cancel();
  };
  const onRestored = () => {
    lost = false;
    init();
    frame.request();
  };
  // Viewport-relative positional lights move with the viewport.
  const onResize = () => {
    if (positional) frame.request();
  };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  win.addEventListener('resize', onResize);
  init();

  return {
    canvas,
    update(nextLut, nextParams, geom) {
      lut = nextLut;
      params = nextParams;
      dpr = geom.dpr;
      positional = nextParams.environment.lights.some((l) => l.type === 'positional');
      size = canvasSize(geom.diameterPx, dpr);
      if (canvas.width !== size.backing) canvas.width = canvas.height = size.backing;
      canvas.style.width = canvas.style.height = `${size.css}px`;
      move();
      frame.request();
    },
    place(c, nextClip) {
      centre.x = c.x;
      centre.y = c.y;
      clip = nextClip;
      move();
      if (positional) frame.request();
    },
    destroy() {
      frame.cancel();
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      win.removeEventListener('resize', onResize);
      canvas.remove();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
