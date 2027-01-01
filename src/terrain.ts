// The shape of the land. Pure (uses simplex-noise, no Three.js) so it can be
// tested. Wind-blown dunes in the desert soften into rolling hills where
// green spreads; the pool sits in a valley at the centre at the foot of the
// spring rock; a stream bed is carved from the pool outward and never runs
// uphill.

import { createNoise2D } from 'simplex-noise';
import { smoothstep } from './ecology';
import { CLIFF, FALL, START, WELL, cliffDistance } from './layout';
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

export { WELL };

const noiseA = createNoise2D(mulberry32(4242));
const noiseB = createNoise2D(mulberry32(777));
const noiseC = createNoise2D(mulberry32(31337));

/** Depth of the pool below its surface at the middle, metres. */
export const POOL_DEPTH = 1.05;
/** Depth of the stream below its surface at the middle, metres. */
export const STREAM_DEPTH = 0.34;
/** Fall of the stream's surface per metre where the land is flat. */
const STREAM_FALL = 0.006;

/** One dune wave: a long windward slope, a crisp crest and a short lee side. 0..1 over t in 0..1. */
function duneWave(t: number): number {
  return t < 0.68 ? smoothstep(-0.15, 0.74, t) : smoothstep(1.06, 0.62, t);
}

/** Big stylized sand dunes: crescent waves across the wind with sharp crests. */
function dunes(x: number, z: number): number {
  const warp = noiseC(x * 0.013, z * 0.013) * 9 + noiseB(x * 0.031 + 5, z * 0.031) * 2.5;
  const phase = (x * 0.42 + z * 0.91 + warp) / 27;
  const amp = 0.45 + 0.55 * smoothstep(-0.6, 0.6, noiseA(x * 0.012, z * 0.012));
  const swell = noiseB(x * 0.006, z * 0.006);
  return duneWave(phase - Math.floor(phase)) * 4.6 * amp + swell * 1.2 - 0.9;
}

/** Rolling hills of the green land. */
function hills(x: number, z: number): number {
  return noiseB(x * 0.019 + 9, z * 0.019 - 3) * 1.5 + noiseA(x * 0.045, z * 0.045) * 0.3 + 0.35;
}

/** How green the land is at distance `r` from the spring (for shaping only). */
function greenShape(r: number, p: number): number {
  if (p <= 0) return 0;
  const g = greenRadius(p);
  return smoothstep(g + 12, g - 10, r);
}

/** Land before the spring rock, pool and stream are cut into it. */
export function baseHeight(x: number, z: number, p: number): number {
  const r = Math.hypot(x, z);
  const green = greenShape(r, p);
  let h = dunes(x, z) * (1 - green) + hills(x, z) * green;
  // A calm valley around the spring, rising away from it.
  h *= smoothstep(10, 34, r);
  // The rise the player starts on.
  const ds = (x - START.x) ** 2 + (z - START.z - 1.5) ** 2;
  h += 1.75 * Math.exp(-ds / 40);
  // Far away the land settles into long swells toward the horizon.
  if (r > 90) {
    const far = smoothstep(90, 260, r);
    h = h * (1 - far * 0.55) + (noiseB(x * 0.006, z * 0.006) * 5 + 1.5) * far * (1 - smoothstep(400, 900, r));
  }
  return h;
}

/**
 * Signed distance to the pool's edge, metres: negative in the water. The
 * pool is a soft round shape with an arm that reaches the foot of the
 * waterfall even while it is small.
 */
export function poolEdge(x: number, z: number, p: number): number {
  const wr = waterRadius(p);
  if (wr <= 0) return Infinity;
  const r = Math.hypot(x, z);
  const a = Math.atan2(z, x);
  const round = r - wr * (1 + 0.07 * Math.sin(2 * a + 0.5) + 0.045 * Math.sin(3 * a - 1.2));
  // Arm to the waterfall.
  const t = Math.max(0, Math.min(1, z / FALL.baseZ));
  const arm = Math.hypot(x - FALL.x * t, z - FALL.baseZ * t) - (0.9 + 0.9 * p);
  const k = 1.6;
  const h = Math.max(k - Math.abs(round - arm), 0) / k;
  return Math.min(round, arm) - h * h * k * 0.25;
}

/** Height of the pool basin (or the dry hollow before there is water). */
function basin(x: number, z: number, p: number): number {
  const wr = waterRadius(p);
  if (wr <= 0) {
    // Dry hollow where the spring will rise.
    const r = Math.hypot(x, z) * (1 + 0.08 * Math.sin(3 * Math.atan2(z, x)));
    return r < 7 ? -0.62 * smoothstep(4.6, 0.8, r) + 0.02 * smoothstep(4, 7, r) : Infinity;
  }
  const e = poolEdge(x, z, p);
  if (e < 0) return POOL_LEVEL - POOL_DEPTH * smoothstep(0, Math.min(3.2, wr), -e) ** 0.8;
  return POOL_LEVEL + 0.24 * e + 0.05 * Math.min(e, 1);
}

/** The spring rock: flat on top, steep toward the pool. */
function springRock(x: number, z: number, edge: number): number {
  const d = cliffDistance(x, z);
  if (d >= 1) return 0;
  return CLIFF.height * smoothstep(1, 0.62, d) * smoothstep(0.1, 1.2, edge);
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
  for (let k = 1; k < pts.length; k++) {
    const pt = pts[k];
    const ds = pt.s - pts[k - 1].s;
    let w = water[k - 1] - STREAM_FALL * ds;
    if (poolEdge(pt.x, pt.z, p) > 0) w = Math.min(w, baseHeight(pt.x, pt.z, p) - 0.38);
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

export type StreamNear = ReturnType<typeof nearestOnStream>;

/** Height of the land and what water covers it. `near` may be passed in when it is already known. */
export function sampleGround(x: number, z: number, p: number, near?: StreamNear): GroundSample {
  const r = Math.hypot(x, z);
  const edge = poolEdge(x, z, p);
  let h = Math.min(baseHeight(x, z, p), r < 40 ? basin(x, z, p) : Infinity);
  h += springRock(x, z, edge);
  let water = edge < 0 ? 1 : 0;
  let waterLevel = water ? POOL_LEVEL : -Infinity;
  let shore = Math.max(0, edge);
  const len = streamLength(p);
  if (len > 0 && r < 220) {
    near ??= nearestOnStream(x, z);
    const hw = streamWidthAt(near.s, p);
    if (near.s <= len && near.distance < hw + 4) {
      const w = streamWaterAt(near.s, p);
      const d = near.distance;
      const bank = hw > 0 ? (d < hw ? w - STREAM_DEPTH * (1 - (d / hw) ** 2) : w + (d - hw) * 0.5) : Infinity;
      if (bank < h) h = bank;
      if (d < hw && edge > 0) {
        water = 1;
        waterLevel = w;
      }
      shore = Math.min(shore, Math.max(0, d - hw));
    }
  }
  // The well's stone base sits on a small flat pad.
  const dw = Math.hypot(x - WELL.x, z - WELL.z);
  if (dw < 2.6) h += (0 - h) * smoothstep(2.6, 1.5, dw);
  return { height: h, water, waterLevel, shore };
}

export function heightAt(x: number, z: number, p: number): number {
  return sampleGround(x, z, p).height;
}
