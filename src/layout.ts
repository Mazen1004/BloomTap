// The hand-composed part of the world: where the landmarks stand and how the
// worn path winds between them. Pure data and maths, no imports, so both the
// land (terrain.ts) and the tree placement (logic.ts) can build on it.
//
// Axes: the player starts on a small rise in the south (+z) looking north
// (-z) over the pool to the spring rock, a cliff with an old stone arch.

/** Where the player starts: a rise with a view down the valley. */
export const START = { x: 0, z: 16.5, yaw: 0, pitch: -3.5 };

/** The spring rock: a walkable mound whose south face is a cliff with the waterfall. */
export const CLIFF = { x: -0.6, z: -15.4, rx: 9.2, rz: 7.4, height: 4.3 };
/** Lip of the waterfall and where it lands. */
export const FALL = { x: 0.7, topZ: -10.6, baseZ: -8.5 };
/** The old stone arch on top of the rock. */
export const ARCH = { x: 3.6, z: -14.6, yaw: -0.28 };
/** The Old Tree on top of the rock: bare in the desert, a giant by the end of the month. */
export const OLD_TREE = { x: -4.9, z: -14.6 };

/** The old stone well, on the west bank. */
export const WELL = { x: -8.6, z: 1.2, radius: 1.25 };
export const SIGN = { x: 2.9, z: 10.6 };
export const CAMP = { x: 14.6, z: -5.2 };
export const FIRE = { x: 12.6, z: -1.6 };

export interface P2 {
  x: number;
  z: number;
}

/** The worn path: from the start, round the pool, over the bridge, up to the arch. */
export const PATH: readonly P2[] = [
  { x: -0.4, z: 20 },
  { x: 0.5, z: 15 },
  { x: 1.5, z: 11.6 },
  { x: 4.2, z: 8.6 },
  { x: 7.6, z: 5.6 },
  { x: 9.8, z: 1.8 },
  { x: 11.6, z: -1.6 },
  { x: 12.4, z: -4.4 },
  { x: 10.4, z: -6.2 },
  { x: 7.6, z: -8.6 },
  { x: 7.3, z: -11.5 },
  { x: 6.2, z: -14.2 },
  { x: 3.8, z: -14.8 },
  { x: 0.5, z: -16.5 },
];
/** A side path to the well. */
export const WELL_PATH: readonly P2[] = [
  { x: 0.9, z: 12.8 },
  { x: -3.2, z: 10.2 },
  { x: -6.6, z: 6.4 },
  { x: -7.8, z: 2.9 },
];

/** Catmull-Rom through the points, `per` samples a segment. */
export function smoothPath(pts: readonly P2[], per = 6): P2[] {
  const out: P2[] = [];
  const at = (i: number) => pts[Math.max(0, Math.min(pts.length - 1, i))];
  for (let i = 0; i < pts.length - 1; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let k = 0; k < per; k++) {
      const t = k / per;
      const f = (p0: number, p1: number, p2: number, p3: number) =>
        0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t);
      out.push({ x: f(a.x, b.x, c.x, d.x), z: f(a.z, b.z, c.z, d.z) });
    }
  }
  out.push({ ...pts[pts.length - 1] });
  return out;
}

const LINES = [smoothPath(PATH), smoothPath(WELL_PATH)];

/** Distance from (x, z) to the middle of the nearest path, metres. */
export function pathDistance(x: number, z: number): number {
  let best = Infinity;
  for (const line of LINES) {
    for (let k = 0; k < line.length - 1; k++) {
      const a = line[k];
      const b = line[k + 1];
      const ex = b.x - a.x;
      const ez = b.z - a.z;
      const t = Math.max(0, Math.min(1, ((x - a.x) * ex + (z - a.z) * ez) / (ex * ex + ez * ez)));
      best = Math.min(best, Math.hypot(x - a.x - ex * t, z - a.z - ez * t));
    }
  }
  return best;
}

/** 0 at the middle of the spring rock, 1 at its foot, more outside. */
export function cliffDistance(x: number, z: number): number {
  return Math.hypot((x - CLIFF.x) / CLIFF.rx, (z - CLIFF.z) / CLIFF.rz);
}

/** True where trees would hide a landmark, block the path or stand in the start view. */
export function keepClear(x: number, z: number, margin = 0): boolean {
  if (cliffDistance(x, z) < 1.06 + margin * 0.1) return true;
  if (pathDistance(x, z) < 1.7 + margin) return true;
  if (Math.hypot(x - START.x, z - START.z) < 9 + margin) return true;
  if (Math.hypot(x - WELL.x, z - WELL.z) < 3 + margin) return true;
  if (Math.hypot(x - CAMP.x, z - CAMP.z) < 3.2 + margin) return true;
  if (Math.hypot(x - FIRE.x, z - FIRE.z) < 2 + margin) return true;
  // The view from the start to the spring rock.
  const t = (START.z - z) / (START.z - FALL.baseZ);
  return t > 0 && t < 1 && Math.abs(x) < 4.5 + 4 * t;
}

export interface Anchor extends P2 {
  kind: 'palm' | 'broadleaf' | 'tall';
}

/** Hand-picked spots for the first trees of each kind, composed for the start view. */
export const ANCHORS: readonly Anchor[] = [
  { kind: 'palm', x: -9.6, z: -6.2 },
  { kind: 'palm', x: 12.9, z: 2.4 },
  { kind: 'broadleaf', x: -11.6, z: -9.6 },
  { kind: 'palm', x: -13.6, z: -1.8 },
  { kind: 'palm', x: 8.2, z: 9.2 },
  { kind: 'broadleaf', x: 17.6, z: -9.6 },
  { kind: 'palm', x: -14.6, z: 5.6 },
  { kind: 'palm', x: -12.4, z: -16.6 },
  { kind: 'palm', x: 17.8, z: -15.6 },
  { kind: 'broadleaf', x: -18.4, z: -6.6 },
  { kind: 'palm', x: 19.6, z: -2.2 },
  { kind: 'palm', x: -18.2, z: 2.6 },
  { kind: 'broadleaf', x: 7.6, z: -23.8 },
  { kind: 'palm', x: -5.2, z: -26.2 },
  { kind: 'broadleaf', x: -20.6, z: -15.4 },
  { kind: 'broadleaf', x: 23.4, z: -13.2 },
  { kind: 'broadleaf', x: -15.2, z: 9.8 },
  { kind: 'broadleaf', x: 17.2, z: 7.6 },
  { kind: 'broadleaf', x: 1.2, z: -27.4 },
  { kind: 'tall', x: -10.4, z: 5.0 },
  { kind: 'tall', x: -11.4, z: -24.6 },
  { kind: 'tall', x: 11.4, z: -27.2 },
  { kind: 'tall', x: -19.4, z: -20.8 },
  { kind: 'tall', x: 21.4, z: -19.4 },
  { kind: 'tall', x: -1.6, z: -33.4 },
  { kind: 'tall', x: 14.2, z: 11.6 },
  { kind: 'tall', x: 25.8, z: -7.2 },
  { kind: 'tall', x: -24.6, z: -8.8 },
  { kind: 'tall', x: 20.6, z: -32.6 },
  { kind: 'tall', x: -23.4, z: 4.4 },
];
