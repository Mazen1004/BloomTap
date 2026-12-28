// How life spreads over the month. Pure functions (no DOM, no Three.js) so
// they can be tested. Everything is driven by `p`, the share of the monthly
// goal reached (0..1), and by where the trees were planted.

import { greenRadius, mulberry32, waterRadius } from './logic';

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Layers of life that come and go with the month. */
export type Layer =
  | 'scrub' // dry desert scrub and dead bushes
  | 'rocks'
  | 'grass'
  | 'flowers'
  | 'weeds'
  | 'ferns'
  | 'bushes'
  | 'butterflies'
  | 'pollen';

// [progress where it starts, progress where it is full, amount at p=0, full amount, least amount once started]
const CURVES: Record<Layer, [number, number, number, number, number]> = {
  scrub: [0.0, 0.6, 1, 0.12, 0],
  rocks: [0.0, 0.8, 1, 0.4, 0],
  grass: [0.0, 0.55, 0, 1, 0.4],
  flowers: [0.08, 0.6, 0, 1, 0.12],
  weeds: [0.04, 0.5, 0, 1, 0.15],
  ferns: [0.35, 0.95, 0, 1, 0.08],
  bushes: [0.25, 0.9, 0, 1, 0.08],
  butterflies: [0.12, 0.6, 0, 1, 0.2],
  pollen: [0.05, 0.7, 0, 1, 0.15],
};

/** How much of a layer there is at progress `p`, 0..1. Living layers are 0 in the desert. */
export function layerAmount(layer: Layer, p: number): number {
  const [start, full, from, to, least] = CURVES[layer];
  if (p <= 0) return from;
  if (from === 0 && p < start) return 0;
  // Living layers show a little as soon as they start, then fill in.
  const t = smoothstep(start, full, p);
  const v = lerp(from, to, t);
  return from === 0 ? Math.max(v, least) : v;
}

/** Height of the tallest grass in metres: ankle-high at first, past the knee in the jungle. */
export function grassHeight(p: number): number {
  if (p <= 0) return 0;
  return 0.3 + 0.6 * smoothstep(0.02, 0.95, p);
}

/** Exponential fog density: dusty desert, clear oasis, misty jungle. */
export function fogDensity(p: number): number {
  const dusty = 0.0075;
  const clear = 0.0032;
  const misty = 0.0115;
  if (p < 0.25) return lerp(dusty, clear, smoothstep(0, 0.25, p));
  return lerp(clear, misty, smoothstep(0.35, 1, p));
}

/** Birds circling overhead. */
export function birdCount(p: number): number {
  if (p <= 0) return 0;
  return Math.round(2 + 16 * smoothstep(0.05, 1, p));
}

/** Share of the sky blocked by high leaves over lush land (0 before the woodland). */
export function canopyCover(p: number): number {
  if (p < 0.4) return 0;
  return 0.72 * smoothstep(0.4, 1, p);
}

/** Radius of the patch of life around a planted tree, metres. */
export const TREE_PATCH = 7.5;

// Value noise, pure and deterministic, for soft irregular edges.
function hash2(ix: number, iz: number): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function valueNoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}

/** Two octaves of value noise, roughly 0..1. */
export function fbm2(x: number, z: number): number {
  return valueNoise(x, z) * 0.65 + valueNoise(x * 2.3 + 17.1, z * 2.3 - 9.4) * 0.35;
}

export interface Planted {
  x: number;
  z: number;
}

/**
 * How alive the land is at (x, z), 0..1: the spring's green spreading out
 * from the pool, plus a patch of life around every planted tree. Water
 * makes its banks greener.
 */
export function lifeAt(x: number, z: number, p: number, trees: readonly Planted[]): number {
  if (p <= 0 && trees.length === 0) return 0;
  const r = Math.hypot(x, z);
  const edgeWobble = (fbm2(x * 0.06, z * 0.06) - 0.5) * 16;
  const g = greenRadius(p);
  let spring = p > 0 ? smoothstep(g, g - 16, r + edgeWobble) : 0;
  // A damp ring around the pool is always green once there is water.
  const wr = waterRadius(p);
  if (wr > 0) spring = Math.max(spring, smoothstep(wr + 7, wr + 1, r));
  let patches = 0;
  for (const t of trees) {
    const d = Math.hypot(x - t.x, z - t.z);
    if (d < TREE_PATCH) patches = 1 - (1 - patches) * (1 - smoothstep(TREE_PATCH, TREE_PATCH * 0.25, d + edgeWobble * 0.15));
  }
  // Lushness grows with the month as well as with distance.
  const lush = 0.55 + 0.45 * smoothstep(0, 0.8, p);
  const v = 1 - (1 - spring * lush) * (1 - patches * lerp(0.6, 1, lush));
  return clamp01(v);
}

export interface GridPoint {
  x: number;
  z: number;
  /** Three independent random numbers in 0..1 for the item's own choices. */
  a: number;
  b: number;
  c: number;
}

/**
 * Jittered grid over the square [-half, half]², one point per `spacing`
 * metres. Deterministic for a seed, so scattered plants keep their spots.
 */
export function gridPlacement(seed: number, spacing: number, half: number, jitter = 0.9): GridPoint[] {
  const out: GridPoint[] = [];
  const n = Math.floor((half * 2) / spacing);
  const rnd = mulberry32(seed);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const x = -half + (i + 0.5 + (rnd() - 0.5) * jitter) * spacing;
      const z = -half + (j + 0.5 + (rnd() - 0.5) * jitter) * spacing;
      out.push({ x, z, a: rnd(), b: rnd(), c: rnd() });
    }
  }
  return out;
}
