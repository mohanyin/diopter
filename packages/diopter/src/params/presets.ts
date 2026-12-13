/**
 * Built-in materials, environments and presets (CORE-M7): plain, serializable data.
 *
 * Geometry comes from physics, not from a target look (DEC-B). The optics in each preset's comment are
 * thick-lens paraxial values from the lensmaker's equation (green, n_d):
 *   1/f = (n − 1) · [1/R₁ + 1/R₂ − (n − 1)·t / (n·R₁·R₂)]   (R₁ = front, R₂ = back, both > 0 when convex)
 *   m   = f / (f − h_pp),  h_pp = height + δ (δ: lowest point → object-side principal plane)
 * t is the centre thickness: edgeThickness + sag(front) + sag(back).
 */
import type {
  Environment,
  EnvironmentName,
  Light,
  LightShape,
  Material,
  MaterialName,
  Preset,
  PresetName,
} from '../types';

/**
 * n_d and V_d from 00-requirements. Absorption is off unless a faint tint is realistic for the material.
 * Absorption colours are what white light becomes after 10 mm of glass.
 */
export const materials: Record<MaterialName, Material> = {
  water: { ior: 1.333, abbe: 55.7 },
  'fused-silica': { ior: 1.458, abbe: 67.8 },
  pmma: { ior: 1.491, abbe: 57 },
  // Faint green, visible only along long paths near the rim (T ≈ 0.87 / 0.95 / 0.90 through 30 mm).
  bk7: { ior: 1.517, abbe: 64.2, absorption: { color: '#fafdfb', density: 1 } },
  // Cheap moulded polycarbonate: a slight blue-grey cast (T ≈ 0.94 / 0.96 / 0.97 through 8 mm).
  polycarbonate: { ior: 1.585, abbe: 30, absorption: { color: '#f7f9fa', density: 1 } },
  sapphire: { ior: 1.768, abbe: 72 },
  // Dense flints absorb a little blue: a barely warm tint in thick pieces.
  sf11: { ior: 1.785, abbe: 25.8, absorption: { color: '#fefdf9', density: 1 } },
  diamond: { ior: 2.417, abbe: 55 },
  // A colour-corrected loupe modelled as one crown element with a high *effective* Abbe number.
  achromat: { ior: 1.52, abbe: 100 },
} satisfies Record<MaterialName, Material>;

/** A directional light; arguments in the order of its fields. */
const directional = (
  azimuthDeg: number,
  elevationDeg: number,
  sizeDeg: number,
  shape: LightShape,
  intensity: number,
  color: string,
): Light => ({ type: 'directional', azimuthDeg, elevationDeg, sizeDeg, shape, intensity, color });

/**
 * Directional lights only (DEC-H), adapted from the reflection prototype's presets
 * (explorations/reflection/src/state.ts; azimuths converted to 0° = top, clockwise; angular size from
 * the prototype's width and distance). Light colours are the prototype's linear tints, sRGB-encoded.
 * Intensities are radiance relative to page white. The face of a lens seen from above reflects a cone of
 * about ±37° around the zenith, so lights below ~50° elevation only show in the rim.
 *
 * Tuned against photos of real magnifiers (M9): glass reflects ~4% per face, so a softbox or window reads as a
 * translucent haze over the image (radiance ~10–12 → ~0.4–0.5 added), not a white patch, and a small lamp as a
 * pinpoint. The room fills shadows in (shadow.ts), so dim rooms give the crispest caustics.
 *
 * Top-down (after M9, at the user's request): every built-in light sits 80–90° up, so the shadow and caustic fall
 * almost straight under the lens. Azimuths still differ, so each environment puts its highlights somewhere else.
 * Overhead, a light's reflection lands near the middle of the glass, so the bright ones are kept small enough to
 * stay clear of the zenith (elevation + 0.6 × size < 90°: a softbox's long side is 1.2 × its size). A flat face
 * (liquid glass, the Fresnel sheet) mirrors only the zenith, so a bright light covering it would haze the whole
 * face; curved faces still catch it as a highlight. Only dim panels (the window room's ceiling) cover the zenith.
 */
export const environments: Record<EnvironmentName, Environment> = {
  // Prototype default: warm softbox key overhead, leaning to the upper left; a dimmer cool fill overhead, leaning to
  // the upper right; a mid-grey ceiling for the veil over dark content and dark walls for a defined rim on white pages.
  studio: {
    lights: [
      directional(322, 80, 14, 'softbox', 10, '#fffcf6'),
      directional(50, 82, 10, 'softbox', 4, '#f1f5ff'),
    ],
    room: { ceiling: 0.3, walls: 0.08, floor: 0.2, horizonDeg: 0 },
  },
  // Prototype "bright room": a cool daylight skylight leaning to the top of the viewport and a soft ceiling panel.
  window: {
    lights: [
      directional(355, 80, 16, 'window', 7, '#edf3ff'),
      directional(150, 86, 56, 'softbox', 1.5, '#fffdf8'),
    ],
    room: { ceiling: 1.6, walls: 0.7, floor: 0.55, horizonDeg: 0 },
  },
  // Prototype "desk lamp glint": one small warm bulb almost overhead in a dim room.
  'desk-lamp': {
    lights: [directional(315, 82, 1.7, 'bulb', 900, '#fff3e1')],
    room: { ceiling: 0.25, walls: 0.06, floor: 0.12, horizonDeg: 0 },
  },
  // Prototype "ring light overhead": a ring straight above, dark surroundings.
  'ring-light': {
    lights: [directional(0, 90, 33, 'ring', 14, '#ffffff')],
    room: { ceiling: 0.12, walls: 0.03, floor: 0.05, horizonDeg: 0 },
  },
} satisfies Record<EnvironmentName, Environment>;

export const presets: Record<PresetName, Preset> = {
  // Symmetric biconvex BK7, 6 mm bullnose rim (the main realism lever). An f/2 lens held at a comfortable height:
  // faster lenses (or holding it closer to the focal point) stretch the outer zone into colour smears that photos of
  // real reading glasses don't show (M9, tuned against reference photos).
  // t = 13.7 mm, f = 128 mm, flip height 123 mm; m = 2.64× at 75 mm (radially ~5× at 0.9 R: mild edge distortion).
  'reading-glass': {
    label: 'Reading glass',
    geometry: {
      outline: 'circle',
      diameter: 63,
      front: { radius: 130 },
      back: { radius: 130 },
      edgeThickness: 6,
      edge: { type: 'round', radius: 3 },
    },
    material: 'bk7',
    placement: { height: 75 },
    environment: 'studio',
  },
  // Plano-convex, curved side up: the best form for a magnifier the eye looks down through (the eye's rays are
  // nearly parallel, the page sits inside the focal length), so the image stays upright to the rim. Steeper or
  // biconvex singlets this fast fold their outer zone into a ring of inverted image.
  // t = 4.4 mm, f = 42.3 mm, flip height 39.4 mm; m = 4.5× at 30 mm.
  'jewelers-loupe': {
    label: "Jeweler's loupe",
    geometry: {
      outline: 'circle',
      diameter: 20,
      front: { radius: 22 },
      back: { radius: 'flat' },
      edgeThickness: 2,
      edge: { type: 'round', radius: 0.8 },
    },
    material: 'achromat',
    placement: { height: 30 },
    environment: 'ring-light',
  },
  // Biconvex polycarbonate (V_d 30 → heavy fringing), thin rim, f/1.6.
  // t = 9.2 mm, f = 86.9 mm, flip height 84 mm; m = 2.41× at 48 mm (radially ~7× at 0.9 R: strong edge distortion,
  // with colour fringes several px wide).
  'plastic-magnifier': {
    label: 'Cheap plastic magnifier',
    geometry: {
      outline: 'circle',
      diameter: 53,
      front: { radius: 100 },
      back: { radius: 100 },
      edgeThickness: 2,
      edge: { type: 'round', radius: 1 },
    },
    material: 'polycarbonate',
    placement: { height: 48 },
    environment: 'desk-lamp',
    // Plastic scuffs: a few hairlines under the lamp, a little dust.
    wear: { scratches: 0.3, dust: 0.15 },
  },
  // A 1.5 mm acrylic page magnifier; the front carries rings of a plano-convex parent (R 120 mm). 40 mm / 0.5 mm =
  // 80 rings, so the rim falls on a ring boundary and the centre is as thick as the edge.
  // t = 1.7 mm, f = 244 mm, flip height 243 mm; m = 2.0× at 120 mm.
  'fresnel-sheet': {
    label: 'Fresnel sheet',
    geometry: {
      outline: 'circle',
      diameter: 80,
      front: { radius: 120, fresnel: { pitch: 0.5 } },
      back: { radius: 'flat' },
      edgeThickness: 1.5,
      edge: { type: 'square' },
    },
    material: 'pmma',
    placement: { height: 120 },
    environment: 'window',
  },
  // A spherical cap resting on the page: 3.2 mm tall, 65° contact angle.
  // t = 3.2 mm, f = 16.5 mm; m = 1.17× at 0 mm (falling to ~1.04× at the rim).
  'water-droplet': {
    label: 'Water droplet',
    geometry: {
      outline: 'circle',
      diameter: 10,
      front: { radius: 5.5 },
      back: { radius: 'flat' },
      edgeThickness: 0,
      edge: { type: 'square' },
    },
    material: 'water',
    placement: { height: 0 },
    environment: 'window',
  },
  // A 25 mm "shooter" marble. Ball lens: f = nD / 4(n − 1) = 18.3 mm, principal planes at the centre,
  // so it flips at 5.8 mm above the page. m = −2.0× at 15 mm (−0.4× towards the rim).
  'glass-marble': {
    label: 'Glass marble',
    geometry: {
      outline: 'circle',
      diameter: 25,
      front: { radius: 12.5 },
      back: { radius: 12.5 },
      edgeThickness: 0,
      edge: { type: 'square' },
    },
    material: 'bk7',
    placement: { height: 15 },
    environment: 'studio',
  }, // The "liquid glass" UI look: a flat slab whose curved bezel does all the refracting (the centre stays ~1×).
  // Round until outlines other than circles exist (CORE-C2 squircles). Fused silica: clear, little colour.
  'liquid-glass': {
    label: 'Liquid glass (round)',
    geometry: {
      outline: 'circle',
      diameter: 60,
      front: { radius: 'flat' },
      back: { radius: 'flat' },
      edgeThickness: 10,
      edge: { type: 'round', radius: 5 },
    },
    material: 'fused-silica',
    placement: { height: 4 },
    environment: 'studio',
  },
} satisfies Record<PresetName, Preset>;
