// The shape of the land. Pure (uses simplex-noise, no Three.js) so it can be
// tested. Dunes in the desert flatten to gentle hills where green spreads;
// the pool sits in a basin at the centre; a stream bed is carved from the
// pool outward and never runs uphill.

import { createNoise2D } from 'simplex-noise';
import { smoothstep } from './ecology';
import {
  POOL_LEVEL,
  greenRadius,
  mulberry32,
  nearestOnStream,
  streamHalfWidth,
  streamLength,
  streamPath,
  waterRadius,
} from './logic';

const noiseA = createNoise2D(mulberry32(4242));
const noiseB = createNoise2D(mulberry32(777));
const noiseC = createNoise2D(mulberry32(31337));

/** Where the old stone well stands: on the pool's bank, north-west, in view from the start. */
export const WELL = { x: -6.3, z: -5.5, radius: 1.05 };

/** Depth of the pool below its surface at the middle, metres. */
export const POOL_DEPTH = 1.05;
/** Depth of the stream below its surface at the middle, metres. */
export const STREAM_DEPTH = 0.32;
/** Fall of the stream's surface per metre where the land is flat. */
const STREAM_FALL = 0.006;

/** Sand dunes: long ridges across the wind, with a little warping. */
function dunes(x: number, z: number): number {
  const wx = x + noiseC(x * 0.011, z * 0.011) * 14;
  const wz = z + noiseC(z * 0.011 + 40, x * 0.011) * 14;
  const ridge = 1 - Math.abs(noiseA(wx * 0.012, wz * 0.026));
  const swell = noiseB(x * 0.006, z * 0.006);
  return ridge * ridge * 2.6 + swell * 1.3 - 0.9;
}

/** Gentle rolling hills of the green land. */
function hills(x: number, z: number): number {
  return noiseB(x * 0.014 + 9, z * 0.014 - 3) * 1.0 + noiseA(x * 0.045, z * 0.045) * 0.22;
}

/** How green the land is at distance `r` from the spring (for shaping only). */
function greenShape(r: number, p: number): number {
  if (p <= 0) return 0;
  const g = greenRadius(p);
  return smoothstep(g + 10, g - 14, r);
}

/** Land before the pool and stream are cut into it. */
export function baseHeight(x: number, z: number, p: number): number {
  const r = Math.hypot(x, z);
  let h = dunes(x, z) * (1 - greenShape(r, p)) + hills(x, z) * greenShape(r, p);
  // Flat ground around the spring and well, rising away from it.
  h *= smoothstep(9, 26, r);
  // Far away the land settles into long low swells toward the horizon.
  if (r > 160) h = h * (1 - smoothstep(160, 900, r)) + noiseB(x * 0.002, z * 0.002) * 6 * smoothstep(160, 900, r);
  return h;
}

/** Height of the pool basin (or the dry hollow before there is water). */
function basin(r: number, p: number): number {
  const wr = waterRadius(p);
  if (wr <= 0) {
    // Dry hollow where the spring will rise.
    return -0.55 * (1 - smoothstep(0, 3.4, r)) + 0.08 * smoothstep(3.4, 5, r);
  }
  if (r < wr) return POOL_LEVEL - POOL_DEPTH * (1 - smoothstep(0, wr, r) ** 0.8);
  return POOL_LEVEL + 0.26 * (r - wr);
}

interface StreamProfile {
  length: number;
  /** Water surface height at each point of streamPath(). */
  water: number[];
}

const profileCache = new Map<number, StreamProfile>();

/** Water surface along the stream for progress `p`. Never rises downstream. */
export function streamProfile(p: number): StreamProfile {
  const key = Math.round(p * 1000);
  const cached = profileCache.get(key);
  if (cached) return cached;
  const pts = streamPath();
  const water: number[] = [POOL_LEVEL];
  const wr = waterRadius(p);
  for (let k = 1; k < pts.length; k++) {
    const pt = pts[k];
    const ds = pt.s - pts[k - 1].s;
    let w = water[k - 1] - STREAM_FALL * ds;
    if (Math.hypot(pt.x, pt.z) > wr) w = Math.min(w, baseHeight(pt.x, pt.z, p) - 0.38);
    water.push(w);
  }
  const prof = { length: streamLength(p), water };
  if (profileCache.size > 64) profileCache.clear();
  profileCache.set(key, prof);
  return prof;
}

/** Stream surface height `s` metres along it. */
export function streamWaterAt(s: number, p: number): number {
  const { water } = streamProfile(p);
  const f = s / 1.5;
  const k = Math.min(water.length - 2, Math.max(0, Math.floor(f)));
  const t = Math.min(1, Math.max(0, f - k));
  return water[k] + (water[k + 1] - water[k]) * t;
}

/** Half-width of the stream at `s`, tapering to nothing at its end. */
export function streamWidthAt(s: number, p: number): number {
  const len = streamLength(p);
  if (len <= 0 || s > len) return 0;
  return streamHalfWidth(s) * smoothstep(len, len - 8, s);
}

export interface GroundSample {
  height: number;
  /** 1 under the pool or the stream. */
  water: number;
  /** Height of the water surface here, if any. */
  waterLevel: number;
  /** Distance to the nearest open water's edge, metres (0 inside). */
  shore: number;
}

/** Height of the land and what water covers it. */
export function sampleGround(x: number, z: number, p: number): GroundSample {
  const r = Math.hypot(x, z);
  let h = Math.min(baseHeight(x, z, p), basin(r, p));
  const wr = waterRadius(p);
  let water = wr > 0 && r < wr ? 1 : 0;
  let waterLevel = water ? POOL_LEVEL : -Infinity;
  let shore = wr > 0 ? Math.max(0, r - wr) : Infinity;
  const len = streamLength(p);
  if (len > 0 && r < 220) {
    const near = nearestOnStream(x, z);
    const hw = streamWidthAt(near.s, p);
    if (near.s <= len && near.distance < hw + 4) {
      const w = streamWaterAt(near.s, p);
      const d = near.distance;
      const bank = hw > 0 ? (d < hw ? w - STREAM_DEPTH * (1 - (d / hw) ** 2) : w + (d - hw) * 0.5) : Infinity;
      if (bank < h) h = bank;
      if (d < hw && r > wr) {
        water = 1;
        waterLevel = w;
      }
      shore = Math.min(shore, Math.max(0, d - hw));
    }
  }
  // The well's stone base sits on a small flat pad.
  const dw = Math.hypot(x - WELL.x, z - WELL.z);
  if (dw < 2.4) {
    const pad = Math.max(Math.min(baseHeight(WELL.x, WELL.z, p), basin(Math.hypot(WELL.x, WELL.z), p)), -0.2);
    h = h + (pad - h) * smoothstep(2.4, 1.3, dw);
  }
  return { height: h, water, waterLevel, shore };
}

export function heightAt(x: number, z: number, p: number): number {
  return sampleGround(x, z, p).height;
}
