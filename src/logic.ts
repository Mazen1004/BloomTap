// Pure functions with no DOM or Three.js, so they are easy to test.
import { ANCHORS, keepClear } from './layout';

export type Stage = 'Desert' | 'Spring' | 'Oasis' | 'Woodland' | 'Jungle';

export interface Session {
  id: string;
  startedAt: number; // ms since epoch
  endsAt: number; // ms since epoch
  durationMin: number;
  status: 'growing' | 'done' | 'withered';
}

/** Half the width of the square map the player can walk on, in metres. */
export const WORLD_HALF = 60;

/** Height of the pool's water surface, in metres. */
export const POOL_LEVEL = -0.45;

/** "2026-11" for the month a timestamp falls in, in local time. */
export function monthKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Share of the monthly goal reached, clamped to 0..1. */
export function progress(treeCount: number, goal: number): number {
  if (goal <= 0) return 1;
  return Math.min(1, Math.max(0, treeCount / goal));
}

/** Progress at which Oasis, Woodland and Jungle begin. */
export const STAGE_STARTS = [0.15, 0.4, 0.75] as const;

export function stageFor(p: number): Stage {
  if (p <= 0) return 'Desert';
  const [oasis, woodland, jungle] = STAGE_STARTS;
  if (p < oasis) return 'Spring';
  if (p < woodland) return 'Oasis';
  if (p < jungle) return 'Woodland';
  return 'Jungle';
}

// [progress, how far along the looks in palette.ts]. The looks are composed at
// 0, 0.1, 0.3, 0.6 and 1. Two rows with the same progress are a stage's first
// day: sky and leaves tip over at once, then deepen until the stage is full.
const LOOK: readonly (readonly [number, number])[] = [
  [0, 0],
  [0, 0.045],
  [0.1, 0.1],
  [STAGE_STARTS[0], 0.13],
  [STAGE_STARTS[0], 0.23],
  [0.3, 0.3],
  [STAGE_STARTS[1], 0.34],
  [STAGE_STARTS[1], 0.51],
  [0.6, 0.6],
  [STAGE_STARTS[2], 0.68],
  [STAGE_STARTS[2], 0.89],
  [1, 1],
];

/** Where on the run of composed looks the world stands at progress `p`, 0..1. */
export function stageLook(p: number): number {
  if (p <= 0) return 0;
  for (let i = LOOK.length - 2; i >= 0; i--) {
    const [a, la] = LOOK[i];
    const [b, lb] = LOOK[i + 1];
    if (b > a && p >= a) return la + (lb - la) * Math.min(1, (p - a) / (b - a));
  }
  return 1;
}

/** How far green land reaches from the spring, in metres. At 1 it covers the whole map. */
export function greenRadius(p: number): number {
  return p <= 0 ? 0 : 12 + p * 82;
}

/**
 * Progress as the spring and its flowers see it: the day the oasis begins the
 * pool swells and the banks break into bloom, then it eases back in step.
 */
export function springTide(p: number): number {
  const from = STAGE_STARTS[0];
  const to = 0.3;
  return p < from || p >= to ? p : 0.25 + ((to - 0.25) * (p - from)) / (to - from);
}

/** Radius of the pool at the centre, in metres. 0 = dry well. */
export function waterRadius(p: number): number {
  return p <= 0 ? 0 : 3.4 + springTide(p) * 3.8;
}

/** Small deterministic PRNG so every tree keeps its spot between visits. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type TreeKind = 'palm' | 'broadleaf' | 'tall';

export interface TreePlacement {
  x: number;
  z: number;
  scale: number;
  kind: TreeKind;
  /** Which model of that kind (0..TREE_VARIANTS-1). */
  variant: number;
  /** Rotation around the trunk, radians. */
  rotation: number;
  hue: number; // 0..1, small colour variation
}

export const TREE_VARIANTS = 3;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/**
 * Kind of tree planted when the month is at progress `p`: mostly palms at
 * first with a blossoming broadleaf now and then, then broadleaf woodland,
 * then tall canopy trees.
 */
export function treeKindFor(p: number, roll: number, i = 0): TreeKind {
  if (p < 0.4) return i % 4 === 2 ? 'broadleaf' : 'palm';
  if (p < 0.75) return roll < 0.15 ? 'palm' : 'broadleaf';
  return roll < 0.65 ? 'tall' : 'broadleaf';
}

/** Trees keep this far from the stream's centre line, in metres. */
export const STREAM_CLEARANCE = 3.4;

/** Distance from the centre to the map's edge (minus a margin) along an angle. */
function edgeDistance(angle: number, margin: number): number {
  return (WORLD_HALF - margin) / Math.max(Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle)));
}

const placementCache = new Map<number, { list: TreePlacement[]; used: Set<number> }>();

/**
 * Where tree number `i` (0-based) of the month goes. The first trees of each
 * kind take hand-picked spots that frame the view from the start; the rest
 * land in the outer part of the green as it was when they were planted, so
 * the forest grows outward from the spring. Trees stay out of the pool (at
 * its largest), off the stream bed, the path and the landmarks, and on the
 * map. Trees beyond the goal fill in anywhere. Placement depends only on `i`
 * and the goal.
 */
export function treePlacement(i: number, goal: number): TreePlacement {
  let c = placementCache.get(goal);
  if (!c) {
    if (placementCache.size > 8) placementCache.clear();
    placementCache.set(goal, (c = { list: [], used: new Set() }));
  }
  while (c.list.length <= i) c.list.push(placeNext(c.list, c.used, goal));
  return { ...c.list[i] };
}

function placeNext(before: TreePlacement[], used: Set<number>, goal: number): TreePlacement {
  const i = before.length;
  const rnd = mulberry32(i * 9973 + 17);
  const p = progress(i + 1, goal);
  const within = i + 1 <= goal;
  const green = greenRadius(p);
  const kind = treeKindFor(p, rnd(), i);
  const rest = {
    scale: 0.85 + rnd() * 0.35,
    kind,
    variant: Math.floor(rnd() * TREE_VARIANTS),
    rotation: rnd() * Math.PI * 2,
    hue: rnd(),
  };
  const clash = (x: number, z: number, gap: number) => before.some((t) => Math.hypot(t.x - x, t.z - z) < gap);
  const k = ANCHORS.findIndex((a, n) => a.kind === kind && !used.has(n) && Math.hypot(a.x, a.z) <= green - 0.5 && !clash(a.x, a.z, 3));
  if (k >= 0) {
    used.add(k);
    return { x: ANCHORS[k].x, z: ANCHORS[k].z, ...rest };
  }
  const inner = waterRadius(1) + 2.5;
  let best = { x: 0, z: 0 };
  for (let n = 0; n < 60; n++) {
    const angle = (i + n * 0.37) * GOLDEN_ANGLE + (rnd() - 0.5) * 0.5;
    const edge = edgeDistance(angle, 4);
    const outer = within ? Math.min(edge, Math.max(inner + 1, green - 2.5)) : edge;
    // Area-weighted, biased toward the edge of the green.
    const lo = within ? 0.3 : 0;
    const r = Math.sqrt(inner * inner + (outer * outer - inner * inner) * (lo + (1 - lo) * rnd()));
    best = { x: Math.cos(angle) * r, z: Math.sin(angle) * r };
    if (nearestOnStream(best.x, best.z).distance < STREAM_CLEARANCE || keepClear(best.x, best.z)) continue;
    // Ask for less room between trees the longer we look.
    if (!clash(best.x, best.z, (kind === 'tall' ? 6.5 : 5) * (1 - n / 70))) break;
  }
  return { ...best, ...rest };
}

// ---------------------------------------------------------------------------
// The stream. Its course is fixed; water starts to flow at the Woodland stage
// and reaches further as the month fills up.

/** Progress at which the stream starts to flow out of the pool. */
export const STREAM_START = 0.4;

export interface StreamPoint {
  x: number;
  z: number;
  /** Distance along the stream from the spring, metres. */
  s: number;
}

/** Smooth 0..1 ramp between a and b. */
function ramp(a: number, b: number, v: number): number {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

const STREAM_STEP = 1.5;
const STREAM_MAX = 150;
let streamCache: StreamPoint[] | null = null;

/** The stream's centre line, from the spring outward, one point every 1.5 m. */
export function streamPath(): StreamPoint[] {
  if (streamCache) return streamCache;
  const pts: StreamPoint[] = [{ x: 0, z: 0, s: 0 }];
  // Leaves the pool to the east, then winds north past the spring rock.
  let x = 0;
  let z = 0;
  for (let s = STREAM_STEP; s <= STREAM_MAX; s += STREAM_STEP) {
    const heading = -0.35 - 0.5 * ramp(2, 16, s) + 0.38 * Math.sin(s * 0.1 + 3.3) * ramp(2, 14, s) + 0.1 * ramp(60, 120, s);
    x += Math.cos(heading) * STREAM_STEP;
    z += Math.sin(heading) * STREAM_STEP;
    pts.push({ x, z, s });
  }
  streamCache = pts;
  return pts;
}

/** How far the stream flows from the spring at progress `p`, in metres (0 = no stream). */
export function streamLength(p: number): number {
  if (p < STREAM_START) return 0;
  const k = Math.min(1, (p - STREAM_START) / 0.5);
  return 22 + k * 110;
}

/** Half the width of the stream bed `s` metres along it, before the end taper. */
export function streamHalfWidth(s: number): number {
  return 1.0 + 0.35 * Math.sin(s * 0.09) + 0.25 * Math.min(1, s / 40);
}

/** Nearest point on the stream's centre line (its full, final course). */
export function nearestOnStream(x: number, z: number): {
  x: number;
  z: number;
  s: number;
  distance: number;
  dx: number;
  dz: number;
} {
  const pts = streamPath();
  let best = { x: 0, z: 0, s: 0, distance: Infinity, dx: 1, dz: 0 };
  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k];
    const b = pts[k + 1];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const len2 = ex * ex + ez * ez;
    let t = ((x - a.x) * ex + (z - a.z) * ez) / len2;
    t = Math.max(0, Math.min(1, t));
    const px = a.x + ex * t;
    const pz = a.z + ez * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best.distance) {
      const l = Math.sqrt(len2);
      best = { x: px, z: pz, s: a.s + (b.s - a.s) * t, distance: d, dx: ex / l, dz: ez / l };
    }
  }
  return best;
}

/** Milliseconds left in a session, never below 0. */
export function remainingMs(session: Pick<Session, 'endsAt'>, now: number): number {
  return Math.max(0, session.endsAt - now);
}

/** 25:00, 4:05, 1:02:00 */
export function formatClock(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Finished trees in the month that `now` falls in. */
export function treesThisMonth(sessions: Session[], now: number): Session[] {
  const key = monthKey(now);
  return sessions
    .filter((s) => s.status === 'done' && monthKey(s.endsAt) === key)
    .sort((a, b) => a.endsAt - b.endsAt);
}
