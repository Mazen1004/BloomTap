// Pure functions with no DOM or Three.js, so they are easy to test.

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

export function stageFor(p: number): Stage {
  if (p <= 0) return 'Desert';
  if (p < 0.15) return 'Spring';
  if (p < 0.4) return 'Oasis';
  if (p < 0.75) return 'Woodland';
  return 'Jungle';
}

/** How far green land reaches from the spring, in metres. At 1 it covers the whole map. */
export function greenRadius(p: number): number {
  return p <= 0 ? 0 : 12 + p * 82;
}

/** Radius of the pool at the centre, in metres. 0 = dry well. */
export function waterRadius(p: number): number {
  return p <= 0 ? 0 : 2.4 + p * 4.6;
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

export const TREE_VARIANTS = 2;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/** Kind of tree planted when the month is at progress `p`: palms first, then broadleaf, then tall canopy. */
export function treeKindFor(p: number, roll: number): TreeKind {
  if (p < 0.4) return 'palm';
  if (p < 0.75) return roll < 0.15 ? 'palm' : 'broadleaf';
  return roll < 0.65 ? 'tall' : 'broadleaf';
}

/** Trees keep this far from the stream's centre line, in metres. */
export const STREAM_CLEARANCE = 4.5;

/** Distance from the centre to the map's edge (minus a margin) along an angle. */
function edgeDistance(angle: number, margin: number): number {
  return (WORLD_HALF - margin) / Math.max(Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle)));
}

/**
 * Where tree number `i` (0-based) of the month goes. Each tree lands in the
 * outer part of the green as it was when that tree was planted, so the forest
 * grows outward from the spring. Trees stay out of the pool (at its largest),
 * off the stream bed and on the map. Trees beyond the goal fill in anywhere.
 */
export function treePlacement(i: number, goal: number): TreePlacement {
  const rnd = mulberry32(i * 9973 + 17);
  const p = progress(i + 1, goal);
  const angle = i * GOLDEN_ANGLE + (rnd() - 0.5) * 0.5;
  const edge = edgeDistance(angle, 3);
  const inner = waterRadius(1) + 2.5;
  const roll = rnd();
  let r: number;
  if (i + 1 <= goal) {
    const outer = Math.min(edge, Math.max(inner + 1, greenRadius(p) - 2.5));
    // Area-weighted, biased toward the edge of the green.
    r = Math.sqrt(inner * inner + (outer * outer - inner * inner) * (0.4 + 0.6 * roll));
  } else {
    r = Math.sqrt(inner * inner + (edge * edge - inner * inner) * roll);
  }
  let x = Math.cos(angle) * r;
  let z = Math.sin(angle) * r;
  // Step off the stream bed.
  const near = nearestOnStream(x, z);
  if (near.distance < STREAM_CLEARANCE) {
    let nx = x - near.x;
    let nz = z - near.z;
    const len = Math.hypot(nx, nz);
    if (len < 1e-6) {
      nx = -near.dz;
      nz = near.dx;
    } else {
      nx /= len;
      nz /= len;
    }
    x = near.x + nx * STREAM_CLEARANCE;
    z = near.z + nz * STREAM_CLEARANCE;
  }
  // Keep trees on the square map.
  const lim = WORLD_HALF - 2;
  x = Math.max(-lim, Math.min(lim, x));
  z = Math.max(-lim, Math.min(lim, z));
  const kindRoll = rnd();
  return {
    x,
    z,
    scale: 0.8 + rnd() * 0.45,
    kind: treeKindFor(p, kindRoll),
    variant: Math.floor(rnd() * TREE_VARIANTS),
    rotation: rnd() * Math.PI * 2,
    hue: rnd(),
  };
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

const STREAM_STEP = 1.5;
const STREAM_MAX = 150;
let streamCache: StreamPoint[] | null = null;

/** The stream's centre line, from the spring outward, one point every 1.5 m. */
export function streamPath(): StreamPoint[] {
  if (streamCache) return streamCache;
  const pts: StreamPoint[] = [{ x: 0, z: 0, s: 0 }];
  // Heads north-east (away from where the player starts), meandering.
  const base = -Math.PI / 2 + 0.55;
  let x = 0;
  let z = 0;
  for (let s = STREAM_STEP; s <= STREAM_MAX; s += STREAM_STEP) {
    const heading = base + 0.55 * Math.sin(s * 0.045 + 0.4) + 0.25 * Math.sin(s * 0.12 + 1.3) - 0.004 * s;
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
