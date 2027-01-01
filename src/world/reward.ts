// The camera work of a reward. When a session ends, the camera leaves the
// player for a moment: it finds a spot where the new tree stands clear in the
// middle of the picture, and on a new stage it goes on to show what arrived.
// Plants that would still be in the way duck into the ground until it is over.
// The player never moves; any input brings the camera straight back.
import * as THREE from 'three';
import { smoothstep } from '../ecology';
import { V } from './geo';

/** A plant that can sink out of a shot. */
export interface Ducking {
  /** 0 standing .. 1 sunk into the ground. */
  duck: number;
  /** tint[3] = 1: it only arrives with the newest tree. */
  tint: readonly number[];
}

/** Something that can hide a shot's subject, as plain ellipsoids. */
export interface Blocker {
  blobs: { c: THREE.Vector3; r: THREE.Vector3 }[];
  /** How much it costs to have it in the way. */
  cost: number;
  /** Plants can duck out of the way; rocks and buildings can't. */
  duck?: Ducking;
}

export interface Pose {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
}

export interface Shot extends Pose {
  /** What has to duck for it. */
  ducks: Ducking[];
  /** Share of the subject still hidden, 0..1. */
  hidden: number;
}

export interface Lens {
  /** Vertical field of view, degrees. */
  fov: number;
  aspect: number;
}

/** What the planner needs to know about the world. */
export interface Stage {
  blockers: Blocker[];
  ground(x: number, z: number): number;
  /** Unit vector toward the light: faces that look at it are the pretty ones. */
  sun: THREE.Vector3;
}

interface Subject {
  at: THREE.Vector3;
  height: number;
  spread: number;
  blobs: Blocker['blobs'];
}

/** Does the line from `a` to `b` pass through the ellipsoid? Stops short of `b`. */
function crosses(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, r: THREE.Vector3): boolean {
  const dx = (b.x - a.x) / r.x;
  const dy = (b.y - a.y) / r.y;
  const dz = (b.z - a.z) / r.z;
  const ox = (a.x - c.x) / r.x;
  const oy = (a.y - c.y) / r.y;
  const oz = (a.z - c.z) / r.z;
  const t = Math.min(0.97, Math.max(0, -(ox * dx + oy * dy + oz * dz) / (dx * dx + dy * dy + dz * dz)));
  return (ox + dx * t) ** 2 + (oy + dy * t) ** 2 + (oz + dz * t) ** 2 < 1;
}

/** Distance from `p` to the blocker's nearest blob, roughly, metres (negative inside). */
function clearance(p: THREE.Vector3, b: Blocker): number {
  let best = Infinity;
  for (const { c, r } of b.blobs) {
    const d = Math.hypot((p.x - c.x) / r.x, (p.y - c.y) / r.y, (p.z - c.z) / r.z);
    best = Math.min(best, (d - 1) * Math.min(r.x, r.y, r.z));
  }
  return best;
}

/** Points that sketch the subject's outline as seen from `eye`. */
function outline(s: Subject, eye: THREE.Vector3): THREE.Vector3[] {
  const side = V(-(s.at.z - eye.z), 0, s.at.x - eye.x).normalize();
  const pts: THREE.Vector3[] = [s.at.clone().add(V(0, 0.35, 0)), s.at.clone().add(V(0, s.height * 0.22, 0))];
  s.blobs.forEach(({ c, r }, i) => {
    pts.push(c);
    if (i === 0) return;
    for (const k of [-0.85, 0.85]) pts.push(c.clone().addScaledVector(side, k * r.x), c.clone().add(V(0, k * r.y, 0)));
  });
  return pts;
}

/** How much the subject would get lost against what stands beside and close behind it, seen from `eye`. */
function crowding(eye: THREE.Vector3, s: Subject, stage: Stage): number {
  const ax = s.at.x - eye.x;
  const az = s.at.z - eye.z;
  const len = Math.hypot(ax, az);
  let n = 0;
  for (const b of stage.blockers) {
    if (b.cost < 0.1 || b.blobs.length < 2) continue;
    const { c, r } = b.blobs[1];
    const along = ((c.x - eye.x) * ax + (c.z - eye.z) * az) / len;
    if (along < len * 0.2 || along > len * 2.2) continue;
    // Both as they look from here.
    const gap = Math.abs((c.x - eye.x) * az - (c.z - eye.z) * ax) / len / along - (r.x * 1.3) / along - s.spread / len;
    const tall = (c.y + r.y - eye.y) / along - (s.at.y + s.height * 0.5 - eye.y) / len;
    if (tall > 0) n += smoothstep(along < len * 0.9 ? 0.4 : 0.06, -0.12, gap) * (along < len ? 1 : smoothstep(2.2, 1.1, along / len));
  }
  return n;
}

/** What stands between `eye` and the points, and the share of points hidden by things that can't duck. */
function inTheWay(eye: THREE.Vector3, pts: readonly THREE.Vector3[], stage: Stage): { ducks: Set<Ducking>; cost: number; hidden: number } {
  const ducks = new Set<Ducking>();
  let cost = 0;
  const mid = pts.reduce((m, p) => m.add(p), V()).divideScalar(pts.length);
  const reach = Math.max(...pts.map((p) => p.distanceTo(mid)));
  const blocked = new Array<boolean>(pts.length).fill(false);
  const ax = mid.x - eye.x;
  const az = mid.z - eye.z;
  const len = Math.hypot(ax, az);
  for (const b of stage.blockers) {
    let hit = false;
    let close = false;
    for (const { c, r } of b.blobs) {
      const along = ((c.x - eye.x) * ax + (c.z - eye.z) * az) / len;
      if (along < -r.x - 2 || along > len + reach) continue;
      const across = Math.abs((c.x - eye.x) * az - (c.z - eye.z) * ax) / len;
      const w = Math.max(r.x, r.z);
      // Nothing big right in front of the lens, even beside the subject.
      if (along > 0 && along < 7 + w && across < w + along * 0.5 && c.y + r.y > eye.y - 1.2 - along * 0.35) close = true;
      if (across > reach + w) continue;
      pts.forEach((p, i) => {
        if (blocked[i] && hit) return;
        if (!crosses(eye, p, c, r)) return;
        hit = true;
        if (!b.duck) blocked[i] = true;
      });
    }
    if (!hit && !close && clearance(eye, b) > 1) continue;
    if (b.duck) ducks.add(b.duck);
    cost += b.cost;
  }
  // The land itself.
  pts.forEach((p, i) => {
    for (let k = 1; k < 14 && !blocked[i]; k++) {
      const t = k / 14;
      const q = eye.clone().lerp(p, t);
      if (stage.ground(q.x, q.z) > q.y - 0.1) blocked[i] = true;
    }
  });
  return { ducks, cost, hidden: blocked.filter(Boolean).length / pts.length };
}

/** Look from `eye` with the span between two heights at `at` centred on screen height `mid` (-1..1). */
function frame(eye: THREE.Vector3, at: THREE.Vector3, lo: number, hi: number, mid: number, lens: Lens): { quaternion: THREE.Quaternion; share: number } {
  const d = Math.hypot(at.x - eye.x, at.z - eye.z);
  const a0 = Math.atan2(lo - eye.y, d);
  const a1 = Math.atan2(hi - eye.y, d);
  const k = Math.tan(THREE.MathUtils.degToRad(lens.fov / 2));
  let p0 = -1.2;
  let p1 = 1.2;
  const centre = (pitch: number) => (Math.tan(a0 - pitch) + Math.tan(a1 - pitch)) / (2 * k);
  for (let i = 0; i < 30; i++) {
    const m = (p0 + p1) / 2;
    if (centre(m) > mid) p0 = m;
    else p1 = m;
  }
  const yaw = Math.atan2(-(at.x - eye.x), -(at.z - eye.z));
  return {
    quaternion: new THREE.Quaternion().setFromEuler(new THREE.Euler(p0, yaw, 0, 'YXZ')),
    share: (Math.tan(a1 - p0) - Math.tan(a0 - p0)) / (2 * k),
  };
}

/** If the subject is already clear and well placed in this view, a shot that leaves the camera where it is. */
export function stayPut(view: Pose, s: Subject, lens: Lens, stage: Stage): Shot | null {
  const toView = view.quaternion.clone().invert();
  const k = Math.tan(THREE.MathUtils.degToRad(lens.fov / 2));
  const at = (p: THREE.Vector3) => {
    const v = p.clone().sub(view.position).applyQuaternion(toView);
    return v.z > -1 ? null : { x: v.x / (-v.z * k * lens.aspect), y: v.y / (-v.z * k) };
  };
  const base = at(s.at);
  const top = at(s.at.clone().add(V(0, s.height, 0)));
  if (!base || !top || Math.max(Math.abs(base.x), Math.abs(top.x)) > 0.46 || top.y > 0.66 || base.y < -0.5) return null;
  const share = (top.y - base.y) / 2;
  if (share < 0.3 || share > 0.6) return null;
  const { ducks, hidden } = inTheWay(view.position, outline(s, view.position), stage);
  // Only what is still to sprout may be held back: nothing that stands moves for it.
  if (hidden > 0.06 || [...ducks].some((d) => !d.tint[3])) return null;
  return { position: view.position.clone(), quaternion: view.quaternion.clone(), ducks: [...ducks], hidden };
}

/** The best place to admire the new tree from. `from` is where the player is. */
export function planTreeShot(s: Subject, from: THREE.Vector3, lens: Lens, stage: Stage): Shot {
  const k = Math.tan(THREE.MathUtils.degToRad(lens.fov / 2));
  const home = Math.atan2(from.x - s.at.x, from.z - s.at.z);
  // Leave room at the sides, which matters on a phone held upright.
  const least = (s.spread * 1.08) / (0.9 * k * lens.aspect);
  // Leaning palms: aim between foot and crown.
  const crown = s.blobs.slice(1);
  const aim = s.at.clone().lerp(crown.reduce((m, b) => m.addScaledVector(b.c, 1 / crown.length), V()).setY(s.at.y), 0.72);
  let best: (Shot & { score: number }) | null = null;
  for (const share of [0.41, 0.46, 0.36]) {
    const d = Math.max(least, s.height / (2 * share * k)) * 1.04;
    for (const rise of [0.24, 0.42, 0.64]) {
      for (let i = 0; i < 24; i++) {
        const a = home + (i / 24) * Math.PI * 2;
        const x = s.at.x + Math.sin(a) * d;
        const z = s.at.z + Math.cos(a) * d;
        if (Math.abs(x) > 74 || Math.abs(z) > 74) continue;
        const eye = V(x, Math.max(s.at.y + Math.max(1.9, s.height * rise), stage.ground(x, z) + 2.1), z);
        // Too high up it stops looking like a tree.
        if (eye.y - s.at.y > s.height * 0.95) continue;
        const turn = Math.abs(Math.atan2(Math.sin(a - home), Math.cos(a - home))) / Math.PI;
        const lit = 0.5 - 0.5 * (Math.sin(a) * stage.sun.x + Math.cos(a) * stage.sun.z);
        let score = turn * 0.45 + lit * 0.9 + rise * 0.5 + Math.abs(share - 0.41) * 2 + from.distanceTo(eye) * 0.004;
        if (best && score >= best.score) continue;
        const way = inTheWay(eye, outline(s, eye), stage);
        score += way.cost + way.hidden * 14;
        if (best && score >= best.score) continue;
        score += crowding(eye, s, stage) * 0.4;
        if (best && score >= best.score) continue;
        const { quaternion } = frame(eye, aim, s.at.y, s.at.y + s.height, 0.06, lens);
        best = { position: eye, quaternion, ducks: [...way.ducks], hidden: way.hidden, score };
      }
    }
  }
  if (best) return best;
  const eye = V(from.x, from.y, from.z);
  return { position: eye, quaternion: frame(eye, s.at, s.at.y, s.at.y + s.height, 0.06, lens).quaternion, ducks: [], hidden: 1 };
}

/** A hand-placed shot of a landmark, with whatever grew in front of it told to duck. */
export function planView(eye: THREE.Vector3, target: THREE.Vector3, radius: number, lens: Lens, stage: Stage): Shot {
  const at = eye.clone();
  at.y = Math.max(at.y, stage.ground(at.x, at.z) + 2);
  // Step back on a narrow screen until the landmark fits.
  const k = Math.tan(THREE.MathUtils.degToRad(lens.fov / 2)) * lens.aspect;
  const back = Math.max(0, radius / (0.8 * k) - at.distanceTo(target));
  at.addScaledVector(at.clone().sub(target).normalize(), back);
  const pts = [target];
  for (const [x, y] of [[-1, 0], [1, 0], [0, 1], [0, -0.6], [-0.7, 0.7], [0.7, 0.7]]) {
    const side = V(-(target.z - at.z), 0, target.x - at.x).normalize();
    pts.push(target.clone().addScaledVector(side, x * radius).add(V(0, y * radius * 0.7, 0)));
  }
  const way = inTheWay(at, pts, stage);
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(at, target, V(0, 1, 0)));
  return { position: at, quaternion: q, ducks: [...way.ducks], hidden: way.hidden };
}

/** Moves the camera between shots and back to the player. */
export class Director {
  private from: Pose | null = null;
  private to: Shot | null = null;
  private u = 1;
  private span = 1;
  private lift = 0;
  private ducking = new Map<Ducking, number>();

  /** True while the camera is away from the player. */
  get away(): boolean {
    return this.from !== null || this.to !== null;
  }
  /** True once the current move is over. */
  get settled(): boolean {
    return this.u >= 1;
  }
  get homeward(): boolean {
    return this.from !== null && this.to === null;
  }

  /** Fly from where the camera is now to a shot (or, with null, back to the player). */
  go(now: Pose, home: Pose, shot: Shot | null, seconds: number, stage: Stage) {
    if (!shot && !this.away) return;
    this.from = { position: now.position.clone(), quaternion: now.quaternion.clone() };
    this.to = shot;
    this.u = seconds > 0 ? 0 : 1;
    this.span = Math.max(0.01, seconds);
    for (const d of this.ducking.keys()) this.ducking.set(d, 0);
    for (const d of shot?.ducks ?? []) {
      this.ducking.set(d, 1);
      // What hasn't sprouted yet simply waits.
      if (d.tint[3]) d.duck = 1;
    }
    if (seconds <= 0) for (const [d, want] of this.ducking) d.duck = want;
    this.lift = seconds > 0 ? this.flightPath(now.position, shot ?? { ...home, ducks: [], hidden: 0 }, stage) : 0;
  }

  /** Fly high enough to miss the crowns on the way; what is still hit ducks as well. */
  private flightPath(a: THREE.Vector3, shot: Shot, stage: Stage): number {
    let best = { lift: 0, score: Infinity, ducks: [] as Ducking[] };
    for (const lift of [0, 1.5, 4, 8, 12]) {
      const ducks = new Set<Ducking>();
      let score = lift * 0.12;
      for (let i = 1; i < 24; i++) {
        const p = this.along(a, shot.position, i / 24, lift);
        if (stage.ground(p.x, p.z) > p.y - 0.8) score += 1.5;
        for (const b of stage.blockers) {
          if (clearance(p, b) > 1.1) continue;
          if (b.duck) ducks.add(b.duck);
          else score += 1.5;
        }
      }
      for (const d of ducks) if (!shot.ducks.includes(d)) score += 0.35;
      if (score < best.score) best = { lift, score, ducks: [...ducks] };
    }
    for (const d of best.ducks) this.ducking.set(d, 1);
    return best.lift;
  }

  private along(a: THREE.Vector3, b: THREE.Vector3, u: number, lift: number): THREE.Vector3 {
    const p = a.clone().lerp(b, u);
    p.y += lift * 4 * u * (1 - u);
    return p;
  }

  /** Hold plants back without moving the camera. */
  hold(ducks: readonly Ducking[]) {
    for (const d of ducks) {
      this.ducking.set(d, 1);
      d.duck = 1;
    }
  }

  /** Nothing needs holding back any more. */
  letGo() {
    for (const d of this.ducking.keys()) this.ducking.set(d, 0);
  }

  /** Let go of the camera at once; what ducked stands up again. */
  release() {
    this.letGo();
    this.from = this.to = null;
    this.u = 1;
  }

  /** Move on; returns true while something is still rising or ducking. */
  update(dt: number): boolean {
    this.u = Math.min(1, this.u + dt / this.span);
    let busy = false;
    // Coming back, wait until the camera has left before plants stand up again.
    const rise = !this.homeward || this.u > 0.35;
    for (const [d, want] of this.ducking) {
      if (want < d.duck && !rise) continue;
      if (d.duck === want) {
        if (want === 0) this.ducking.delete(d);
        continue;
      }
      d.duck = want > d.duck ? Math.min(want, d.duck + dt / 0.7) : Math.max(want, d.duck - dt / 0.9);
      busy = true;
    }
    return busy;
  }

  /** Overwrites the camera, which holds the player's own view, while away. */
  apply(camera: THREE.PerspectiveCamera, time: number, still: boolean) {
    if (!this.from) return;
    const k = smoothstep(0, 1, smoothstep(0, 1, this.u) * 0.5 + this.u * 0.5);
    const end: Pose = this.to ?? { position: camera.position, quaternion: camera.quaternion };
    const p = this.along(this.from.position, end.position, k, this.lift);
    const q = this.from.quaternion.clone().slerp(end.quaternion, k);
    if (this.to && !still) {
      // A slow breath while it holds.
      p.y += Math.sin(time * 0.7) * 0.05 * k;
      q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.sin(time * 0.53) * 0.0025, Math.sin(time * 0.41) * 0.004, 0)).slerp(new THREE.Quaternion(), 1 - k));
    }
    camera.position.copy(p);
    camera.quaternion.copy(q);
    if (!this.to && this.u >= 1) {
      this.from = null;
      for (const d of this.ducking.keys()) this.ducking.set(d, 0);
    }
  }
}
