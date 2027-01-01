// Stylized trees: thick curved trunks and big soft crowns. Each model comes
// as a body (casts shadows), a shell of large leaves (does not), and a light
// far version.
import * as THREE from 'three';
import { mulberry32, type TreeKind } from '../logic';
import { KIND, Model, V, crown, grad, hex, ico, place, wobble, type Puff } from './geo';

export interface TreeModel {
  body: THREE.BufferGeometry;
  shell: THREE.BufferGeometry;
  far: THREE.BufferGeometry;
  /** Radius of the trunk at the foot, metres (before scale). */
  trunk: number;
  /** Rough height and crown radius, for bursts and contact shade. */
  height: number;
  spread: number;
  /** The crown as plain ellipsoids, for working out what hides what. */
  puffs: Puff[];
}

/** Points along a soft curve from the ground up. */
function bend(h: number, n: number, dx: number, dz: number, s = 0): THREE.Vector3[] {
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    const k = t * t * (1 - s) + s * Math.sin(t * Math.PI) * 0.8;
    return V(dx * k, h * t - (i === 0 ? 0.25 : 0), dz * k);
  });
}

const bark = (seed: number, lo = 0.12, hi = 0.8) => (t: number, a: number) => grad(THREE.MathUtils.clamp(lo + (hi - lo) * t + 0.16 * Math.sin(a * 3 + seed + t * 4) * (1 - t * 0.5), 0, 1));

// ---------------------------------------------------------------------------
// Palms

/** A broad, arched frond: solid along the rib, cut into chunky leaflets at the edge. */
function frond(m: Model, at: THREE.Vector3, az: number, len: number, rise: number, droop: number, width: number, cuts: number, rand: number) {
  const out = V(Math.cos(az), 0, Math.sin(az));
  const side = V(-out.z, 0, out.x);
  const P = (t: number) => at.clone().addScaledVector(out, len * (t - 0.16 * t * t * droop)).add(V(0, len * (rise * t - droop * t * t * 0.82), 0));
  const W = (t: number) => width * Math.pow(Math.sin(Math.PI * Math.min(1, 0.1 + t * 0.86)), 0.72);
  const sway = (t: number) => 0.34 * t * t;
  for (const s of [-1, 1]) {
    for (let i = 0; i < cuts; i++) {
      const t0 = 0.05 + (i / cuts) * 0.95;
      const t1 = 0.05 + ((i + 1) / cuts) * 0.95;
      const tm = (t0 + t1) / 2;
      const a = P(t0);
      const b = P(t1);
      const T = b.clone().sub(a).normalize();
      const up = V().crossVectors(T, side).normalize();
      if (up.y < 0) up.negate();
      // Ribs fold down to the edges.
      const edge = (t: number, k: number, fwd: number) =>
        P(t).addScaledVector(side, s * W(tm) * k).addScaledVector(T, fwd).addScaledVector(up, -W(tm) * k * k * 0.62);
      const n0 = up.clone();
      const n1 = up.clone().addScaledVector(side, s * 0.55).normalize();
      const d = (t: number) => ({ kind: KIND.palm, sway: sway(t), ao: 0.55 + 0.45 * Math.min(1, t * 2.2), rand });
      const tone = (t: number, k: number) => grad(THREE.MathUtils.clamp(0.12 + 0.52 * t + 0.34 * k, 0, 1));
      const f = len * 0.05;
      const v0 = m.vert(a, n0, tone(t0, 0), d(t0));
      const v1 = m.vert(b, n0, tone(t1, 0), d(t1));
      const e0 = m.vert(edge(t0 + 0.004, 0.62, f), n1, tone(t0, 0.5), d(t0));
      const e1 = m.vert(edge(t1 - 0.012, 0.62, f), n1, tone(t1, 0.5), d(t1));
      const tip = m.vert(edge(tm, 1.05, f * 2.4), n1, tone(tm, 1), d(t1));
      if (s > 0) m.idx.push(v0, v1, e0, e0, v1, e1, e0, e1, tip);
      else m.idx.push(v0, e0, v1, e0, e1, v1, e0, tip, e1);
    }
  }
}

function palm(v: number): TreeModel {
  const rnd = mulberry32(900 + v * 31);
  const h = [6.1, 7.2, 5.0][v];
  const lean = [V(1.5, 0, 0.3), V(0.9, 0, -0.6), V(-0.5, 0, 0.4)][v];
  const crownAt = V(lean.x, h, lean.z);
  const make = (far: boolean) => {
    const body = new Model();
    const shell = new Model();
    const n = far ? 6 : 15;
    const pts = bend(h, n, lean.x, lean.z, 0.12);
    const radii = pts.map((_, i) => {
      const t = i / (n - 1);
      const ring = far ? 1 : i % 2 ? 1.13 : 0.9;
      return (0.19 + 0.13 * (1 - t) + 0.16 * Math.exp(-t * 11)) * ring * 1.08;
    });
    body.tube(pts, radii, far ? 5 : 9, (t, a) => grad(THREE.MathUtils.clamp(0.28 + 0.5 * t + (Math.round(t * (n - 1)) % 2 && !far ? 0.22 : -0.08) + 0.08 * Math.sin(a * 2), 0, 1)), {
      kind: KIND.trunk,
      swayAt: (t) => 0.05 * t * t,
      aoAt: (t) => 0.55 + 0.45 * Math.min(1, t * 5) - 0.35 * Math.max(0, t - 0.86) * 5,
    });
    // Heart of the crown.
    const heart = new THREE.Matrix4().compose(crownAt.clone().add(V(0, 0.08, 0)), new THREE.Quaternion(), V(0.34, 0.42, 0.34));
    body.add(ico(far ? 1 : 2), heart, grad(0.3), { kind: KIND.palm, sway: 0.05 });
    const count = far ? 8 : [11, 12, 10][v];
    const len = [3.2, 3.5, 2.9][v];
    for (let i = 0; i < count; i++) {
      const low = i % 3 === 2;
      const az = (i / count) * Math.PI * 2 + (rnd() - 0.5) * 0.3;
      frond(body, crownAt.clone().add(V(0, low ? 0.02 : 0.16, 0)), az, len * (0.86 + rnd() * 0.24), low ? 0.2 : 0.52 + rnd() * 0.14, low ? 0.82 : 0.78 + rnd() * 0.14, 0.64, far ? 4 : 8, rnd());
    }
    if (!far) {
      // A tuft of young fronds on top.
      for (let i = 0; i < 4; i++) frond(body, crownAt.clone().add(V(0, 0.25, 0)), i * 1.6 + 0.4, len * 0.55, 1.05, 0.5, 0.42, 5, rnd());
      for (let i = 0; i < [4, 3, 5][v]; i++) {
        const a = i * 1.7 + v;
        body.add(ico(2), new THREE.Matrix4().compose(crownAt.clone().add(V(Math.cos(a) * 0.34, -0.2 - 0.06 * (i % 2), Math.sin(a) * 0.34)), new THREE.Quaternion(), V(0.2, 0.22, 0.2)), (p) => hex('#6b3f2e').lerp(hex('#b97c4a'), THREE.MathUtils.clamp((p.y - crownAt.y + 0.45) * 2.4, 0, 1)), { sway: 0.05 });
      }
    }
    return { body, shell };
  };
  const near = make(false);
  return { body: near.body.build(), shell: near.shell.build(), far: make(true).body.build(), trunk: 0.5, height: h + 1, spread: 3.2, puffs: [puff(lean.x, h + 0.1, lean.z, 2.7, 0.95)] };
}

// ---------------------------------------------------------------------------
// Broadleaf and tall trees

interface Plan {
  /** Trunk and branches: [points, radius at start, radius at end]. */
  limbs: [THREE.Vector3[], number, number][];
  puffs: Puff[];
  kind: number;
  trunk: number;
  buttress?: number;
  leafSize: number;
  leaves: number;
  vines?: number;
}

const puff = (x: number, y: number, z: number, rx: number, ry: number, rz = rx): Puff => ({ c: V(x, y, z), r: V(rx, ry, rz) });

function curve(a: THREE.Vector3, b: THREE.Vector3, up: number, n = 5): THREE.Vector3[] {
  const mid = a.clone().lerp(b, 0.45);
  mid.y += up;
  const c = new THREE.QuadraticBezierCurve3(a, mid, b);
  return c.getPoints(n - 1);
}

function fromPlan(plan: Plan, seed: number): TreeModel {
  const make = (far: boolean) => {
    const body = new Model();
    const shell = new Model();
    for (const [i, [pts, r0, r1]] of plan.limbs.entries()) {
      const n = pts.length;
      const main = i === 0;
      const use = far && !main ? [pts[0], pts[n - 1]] : pts;
      if (far && !main && r0 < 0.16) continue;
      const m = use.length;
      const radii = use.map((_, k) => {
        const t = k / (m - 1);
        return (r0 + (r1 - r0) * Math.pow(t, 0.8)) * (main ? 1 + 0.55 * Math.exp(-t * 9) : 1);
      });
      const lobes = main
        ? (t: number, a: number) => {
            const k = plan.buttress ? plan.buttress * Math.exp(-t * 7.5) : 0.1 * Math.exp(-t * 8);
            return 1 + k * Math.pow(Math.max(0, Math.cos(a * 2.5 + seed)) ** 2, 1.1) * 2.2 + 0.035 * Math.sin(a * 4 + t * 7);
          }
        : undefined;
      body.tube(use, radii, far ? 5 : main ? (plan.buttress ? 20 : 11) : 7, bark(seed + i, main ? 0.1 : 0.35, main ? 0.78 : 0.7), {
        kind: KIND.trunk,
        swayAt: (t) => (main ? 0.02 * t : 0.03 + 0.05 * t),
        aoAt: (t) => (main ? 0.55 + 0.45 * Math.min(1, t * 5) : 0.9 - 0.3 * t),
      }, far ? undefined : lobes);
      // A round knuckle where the trunk forks.
      if (main) body.add(ico(far ? 0 : 2), place(pts[n - 1].clone().add(V(0, -r1 * 0.1, 0)), [0, 0, 0], V(r1 * 1.1, r1 * 1.25, r1 * 1.1)), (_, nn) => grad(0.66 + 0.2 * nn.y), { kind: KIND.trunk, sway: 0.02 });
    }
    crown(body, far ? body : shell, plan.puffs, { kind: plan.kind, seed, detail: far ? 1 : 3, leaves: far ? plan.leaves * 0.34 : plan.leaves, leafSize: plan.leafSize * (far ? 1.7 : 1), sway: 0.1 });
    if (!far && plan.vines) vines(body, plan, seed);
    return { body, shell };
  };
  const near = make(false);
  let height = 0;
  let spread = 0;
  for (const q of plan.puffs) {
    height = Math.max(height, q.c.y + q.r.y);
    spread = Math.max(spread, Math.hypot(q.c.x, q.c.z) + Math.max(q.r.x, q.r.z));
  }
  return { body: near.body.build(), shell: near.shell.build(), far: make(true).body.build(), trunk: plan.trunk, height, spread, puffs: plan.puffs };
}

/** Hanging vines with pairs of round leaves. */
function vines(m: Model, plan: Plan, seed: number) {
  const rnd = mulberry32(seed * 77 + 1);
  for (let i = 0; i < plan.vines!; i++) {
    const q = plan.puffs[Math.floor(rnd() * plan.puffs.length)];
    const a = rnd() * 6.28;
    const k = 0.45 + rnd() * 0.4;
    const top = V(q.c.x + Math.cos(a) * q.r.x * k, q.c.y - q.r.y * 0.35, q.c.z + Math.sin(a) * q.r.z * k);
    const len = 1.8 + rnd() * 3.2;
    const n = 7;
    const pts = Array.from({ length: n }, (_, j) => top.clone().add(V(0.12 * wobble(V(j, i, 0), 0.9, seed), -len * (j / (n - 1)), 0.12 * wobble(V(0, j, i), 0.8, seed))));
    m.tube(pts, pts.map(() => 0.035), 4, () => grad(0.25), { kind: KIND.palm, swayAt: (t) => 0.3 * t });
    for (let j = 1; j < n; j++) {
      for (const s of [-1, 1]) {
        const aa = rnd() * 6.28;
        const o = V(Math.cos(aa), 0, Math.sin(aa));
        const w = V(-o.z, 0, o.x);
        const c = pts[j];
        const sz = 0.2 + rnd() * 0.1;
        const nn = V(o.x * 0.4, 0.9, o.z * 0.4).normalize();
        const d = { kind: KIND.palm, sway: 0.3 * (j / (n - 1)), rand: rnd() };
        const t = 0.45 + 0.4 * (j / n) + s * 0.05;
        const A = m.vert(c.clone(), nn, grad(t - 0.15), d);
        const B = m.vert(c.clone().addScaledVector(o, sz * 0.6).addScaledVector(w, sz * 0.42), nn, grad(t), d);
        const C = m.vert(c.clone().addScaledVector(o, sz * 0.6).addScaledVector(w, -sz * 0.42), nn, grad(t), d);
        const D = m.vert(c.clone().addScaledVector(o, sz * 1.25).add(V(0, -sz * 0.5, 0)), nn, grad(t + 0.12), d);
        m.idx.push(A, B, C, B, D, C);
      }
    }
  }
}

function broadleaf(v: number): TreeModel {
  if (v === 0) {
    // Round and generous, like a child's drawing of a tree.
    const top = V(0.25, 2.9, 0.1);
    return fromPlan(
      {
        kind: KIND.leaf,
        trunk: 0.42,
        leafSize: 0.5,
        leaves: 2.5,
        limbs: [
          [[V(0, -0.25, 0), V(0.1, 0.8, 0.05), V(0.05, 1.8, 0.12), top], 0.36, 0.25],
          [curve(top, V(-1.35, 4.1, 0.3), 0.1), 0.2, 0.09],
          [curve(top, V(1.6, 4.0, -0.5), 0.1), 0.2, 0.09],
          [curve(top, V(0.2, 4.8, 0.9), 0.3), 0.18, 0.08],
        ],
        puffs: [puff(0.1, 5.1, 0, 2.0, 1.75), puff(-1.55, 4.35, 0.5, 1.4, 1.2), puff(1.7, 4.3, -0.4, 1.45, 1.2), puff(0.5, 4.25, 1.55, 1.3, 1.1), puff(-0.3, 4.3, -1.5, 1.35, 1.15), puff(0.75, 6.05, 0.35, 1.25, 1.1), puff(-0.85, 5.95, -0.3, 1.15, 1.0)],
      },
      11,
    );
  }
  if (v === 1) {
    // A leaning trunk with flat, separate clouds of leaves.
    const trunk = [V(0, -0.25, 0), V(0.45, 0.9, 0.1), V(0.55, 2.0, 0.1), V(0.1, 3.1, -0.05), V(-0.35, 4.3, 0)];
    return fromPlan(
      {
        kind: KIND.leaf,
        trunk: 0.4,
        leafSize: 0.44,
        leaves: 2.7,
        limbs: [
          [trunk, 0.34, 0.14],
          [curve(trunk[2], V(2.1, 3.35, 0.5), 0.35), 0.17, 0.08],
          [curve(trunk[3], V(-1.9, 4.0, -0.6), 0.3), 0.15, 0.07],
          [curve(trunk[3], V(0.9, 4.5, -1.2), 0.3), 0.13, 0.07],
        ],
        puffs: [puff(-0.3, 5.15, 0.05, 1.85, 0.95), puff(0.35, 5.75, 0.1, 1.1, 0.72), puff(2.2, 3.8, 0.55, 1.4, 0.72), puff(1.45, 4.0, 0.15, 0.9, 0.6), puff(-2.05, 4.4, -0.6, 1.3, 0.68), puff(1.0, 4.95, -1.3, 1.25, 0.66)],
      },
      12,
    );
  }
  // Tall and egg-shaped.
  return fromPlan(
    {
      kind: KIND.leaf,
      trunk: 0.38,
      leafSize: 0.48,
      leaves: 2.4,
      limbs: [[[V(0, -0.25, 0), V(-0.08, 0.9, 0), V(0.05, 1.9, 0.05), V(0, 3.2, 0)], 0.32, 0.2], [curve(V(0, 2.1, 0), V(1.0, 3.1, 0.4), 0.05), 0.13, 0.07]],
      puffs: [puff(0, 3.7, 0, 1.75, 1.35), puff(0.9, 3.4, 0.8, 1.05, 0.9), puff(-0.95, 3.55, -0.55, 1.1, 0.95), puff(0.15, 5.1, 0.05, 1.6, 1.45), puff(-0.05, 6.45, 0, 1.2, 1.3), puff(0.05, 7.45, 0, 0.72, 0.9)],
    },
    13,
  );
}

function tall(v: number): TreeModel {
  if (v === 0) {
    // A buttressed giant with three tiers of canopy.
    const trunk = [V(0, -0.3, 0), V(0.15, 1.6, 0.05), V(0.3, 4, 0.1), V(0.1, 7, 0), V(-0.2, 10.4, 0)];
    return fromPlan(
      {
        kind: KIND.tall,
        trunk: 0.95,
        buttress: 0.95,
        leafSize: 0.72,
        leaves: 1.25,
        vines: 7,
        limbs: [[trunk, 0.66, 0.26], [curve(trunk[3], V(3.3, 8.3, 0.8), 0.5), 0.26, 0.12], [curve(trunk[3], V(-3.0, 8.0, -1.0), 0.4), 0.26, 0.12], [curve(V(0, 8.5, 0), V(0.6, 10.2, 2.8), 0.4), 0.2, 0.1], [curve(V(0, 8.5, 0), V(-0.6, 10.0, -2.8), 0.4), 0.2, 0.1]],
        puffs: [puff(3.5, 9.0, 0.9, 2.2, 1.55), puff(-3.3, 8.7, -1.1, 2.3, 1.55), puff(0.8, 10.8, 2.6, 2.3, 1.7), puff(-0.7, 10.6, -2.6, 2.3, 1.7), puff(0, 12.1, 0, 2.9, 2.2), puff(1.9, 12.4, -0.6, 1.8, 1.5), puff(-1.8, 12.3, 0.8, 1.8, 1.5), puff(0.3, 13.9, 0.1, 1.5, 1.2)],
      },
      21,
    );
  }
  if (v === 1) {
    // Wide umbrella on a forked trunk.
    const trunk = [V(0, -0.3, 0), V(-0.2, 1.8, 0.1), V(0.1, 4.2, 0), V(0.2, 6.2, 0)];
    return fromPlan(
      {
        kind: KIND.tall,
        trunk: 0.85,
        buttress: 0.75,
        leafSize: 0.7,
        leaves: 1.25,
        vines: 9,
        limbs: [[trunk, 0.6, 0.34], [curve(trunk[3], V(3.4, 9.4, 1.0), 0.6, 6), 0.28, 0.12], [curve(trunk[3], V(-3.2, 9.6, -0.5), 0.6, 6), 0.28, 0.12], [curve(trunk[3], V(0.3, 9.9, -3.2), 0.5, 6), 0.24, 0.1], [curve(trunk[3], V(-0.3, 9.7, 3.1), 0.5, 6), 0.24, 0.1]],
        puffs: [puff(0, 10.9, 0, 3.0, 2.0), puff(3.5, 10.0, 1.0, 2.2, 1.55), puff(-3.4, 10.1, -0.6, 2.3, 1.6), puff(0.4, 10.2, -3.3, 2.2, 1.55), puff(-0.4, 10.1, 3.2, 2.2, 1.55), puff(1.6, 12.2, -0.8, 1.8, 1.4), puff(-1.4, 12.3, 0.9, 1.8, 1.4)],
      },
      22,
    );
  }
  // A slender emergent with stacked round tiers.
  const trunk = [V(0, -0.3, 0), V(0.25, 2.2, 0), V(0.3, 5, 0.1), V(0, 8, 0), V(-0.1, 11.6, 0)];
  return fromPlan(
    {
      kind: KIND.tall,
      trunk: 0.62,
      buttress: 0.5,
      leafSize: 0.64,
      leaves: 1.5,
      vines: 4,
      limbs: [[trunk, 0.44, 0.18], [curve(V(0.2, 5.8, 0), V(2.0, 6.9, 0.5), 0.3), 0.17, 0.08], [curve(V(0.1, 7.4, 0), V(-1.7, 8.6, -0.4), 0.3), 0.16, 0.08]],
      puffs: [puff(2.1, 7.4, 0.5, 1.5, 1.15), puff(-1.9, 9.1, -0.4, 1.7, 1.25), puff(0.9, 10.0, 0.9, 1.9, 1.4), puff(-0.3, 11.6, -0.3, 2.1, 1.7), puff(0.2, 13.2, 0, 1.45, 1.35)],
    },
    23,
  );
}

export function buildTree(kind: TreeKind, variant: number): TreeModel {
  return kind === 'palm' ? palm(variant) : kind === 'broadleaf' ? broadleaf(variant) : tall(variant);
}

// ---------------------------------------------------------------------------
// The Old Tree on the spring rock

const OLD_LIMBS: [THREE.Vector3[], number, number][] = (() => {
  const t = [V(0, -0.5, 0), V(-0.35, 0.9, 0.1), V(-0.1, 2.0, 0.05), V(0.45, 3.0, 0)];
  return [
    [t, 0.55, 0.36],
    [curve(t[2], V(-2.5, 4.1, 0.5), 0.5, 6), 0.3, 0.1],
    [curve(t[3], V(2.5, 4.9, 0.5), 0.3, 6), 0.3, 0.1],
    [curve(t[3], V(0.3, 5.9, -0.3), 0.4, 6), 0.28, 0.1],
    [curve(t[3], V(0.9, 4.6, 1.9), 0.3, 5), 0.2, 0.08],
    [curve(V(-1.3, 3.55, 0.3), V(-1.7, 5.2, -0.4), 0.3, 5), 0.17, 0.06],
    [curve(V(1.6, 4.3, 0.3), V(3.5, 4.2, -0.3), 0.4, 5), 0.13, 0.05],
  ];
})();
export const OLD_PUFFS: [Puff, number][] = [
  [puff(0.3, 6.2, -0.3, 1.9, 1.5), 0.02],
  [puff(-2.5, 4.55, 0.5, 1.55, 1.15), 0.05],
  [puff(2.6, 5.35, 0.5, 1.6, 1.2), 0.12],
  [puff(-1.6, 5.7, -0.4, 1.5, 1.2), 0.2],
  [puff(0.9, 5.0, 2.0, 1.4, 1.05), 0.28],
  [puff(3.5, 4.6, -0.4, 1.2, 0.95), 0.36],
  [puff(0.6, 5.2, -1.7, 1.5, 1.15), 0.44],
  [puff(-3.5, 4.0, -0.3, 1.2, 0.95), 0.55],
  [puff(1.7, 6.6, -0.2, 1.4, 1.1), 0.65],
  [puff(-0.9, 7.0, 0.2, 1.3, 1.05), 0.8],
];

/** The Old Tree at progress `p`: bare limbs in the desert, then more and bigger blossom every week. */
export function oldTree(p: number): { body: THREE.BufferGeometry; shell: THREE.BufferGeometry } {
  const body = new Model();
  const shell = new Model();
  OLD_LIMBS.forEach(([pts, r0, r1], i) => {
    const n = pts.length;
    const radii = pts.map((_, k) => (r0 + (r1 - r0) * (k / (n - 1))) * (i === 0 ? 1 + 0.6 * Math.exp((-k / (n - 1)) * 7) : 1));
    body.tube(pts, radii, i === 0 ? 14 : 8, bark(i + 3, 0.12, 0.72), { kind: KIND.trunk, aoAt: (t) => (i === 0 ? 0.6 + 0.4 * t : 1) }, i === 0 ? (t, a) => 1 + 0.45 * Math.exp(-t * 6) * Math.max(0, Math.cos(a * 2.5)) ** 2 + 0.07 * Math.sin(a * 3 + t * 5) : undefined);
    body.cap(pts[n - 1], V().subVectors(pts[n - 1], pts[n - 2]), r1, 8, grad(0.6), { kind: KIND.trunk });
  });
  if (p > 0) {
    const puffs: Puff[] = [];
    for (const [q, at] of OLD_PUFFS) {
      const k = THREE.MathUtils.smoothstep(p, at - 0.05, at + 0.3);
      if (k <= 0) continue;
      const s = 0.34 + 0.8 * k;
      puffs.push({ c: q.c.clone().add(V(0, 0.2 * k, 0)), r: q.r.clone().multiplyScalar(s) });
    }
    if (puffs.length) crown(body, shell, puffs, { kind: KIND.bloom, seed: 5, detail: 3, leaves: 3.2, leafSize: 0.4, sway: 0.08, accent: { kind: KIND.leaf2, share: 0.06 } });
  }
  return { body: body.build(), shell: shell.build() };
}

// ---------------------------------------------------------------------------
// The sapling of the running session

/** A sapling at growth 0..1: a sprout, then a little tree with a round crown and first blossoms. */
export function saplingModel(g: number): THREE.BufferGeometry {
  const m = new Model();
  const h = 0.42 + 0.46 * g;
  const lean = 0.06 + 0.05 * g;
  const pts = bend(h, 7, lean, 0.02, 0.35);
  m.tube(pts, pts.map((_, i) => (0.032 + 0.045 * g) * (1.25 - 0.55 * (i / 6))), 8, (t) => grad(0.35 + 0.5 * t), { kind: g > 0.45 ? KIND.trunk : KIND.leaf2, swayAt: (t) => 0.05 * t });
  const top = pts[6];
  const broad = (at: THREE.Vector3, az: number, size: number, rise: number) => {
    // One plump, cupped leaf.
    const out = V(Math.cos(az), 0, Math.sin(az));
    const side = V(-out.z, 0, out.x);
    const rows = 6;
    const base = m.count;
    for (let i = 0; i <= rows; i++) {
      const t = i / rows;
      const w = size * 0.44 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.06 + t * 0.94)), 0.75);
      const c = at.clone().addScaledVector(out, size * t).add(V(0, size * (rise * t - 0.75 * rise * t * t * 1.25), 0));
      for (const s of [-1, 0, 1]) {
        const p = c.clone().addScaledVector(side, s * w).add(V(0, Math.abs(s) * w * 0.34, 0));
        m.vert(p, V(-out.x * 0.25 - side.x * s * 0.35, 1, -out.z * 0.25 - side.z * s * 0.35).normalize(), grad(0.35 + 0.5 * t + (s ? 0.12 : 0)), { kind: KIND.leaf2, sway: 0.04 + 0.05 * t });
      }
    }
    for (let i = 0; i < rows; i++) for (let k = 0; k < 2; k++) {
      const a = base + i * 3 + k;
      m.idx.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
    }
  };
  const s = 0.3 + 0.12 * g;
  broad(top, 0.25, s, 0.85);
  broad(top, 0.25 + Math.PI, s * 0.94, 0.85);
  if (g > 0.12) {
    broad(pts[4], 1.7, s * 0.78, 0.6);
    broad(pts[4], 1.7 + Math.PI, s * 0.74, 0.6);
  }
  if (g > 0.3) {
    const k = THREE.MathUtils.smoothstep(g, 0.25, 0.9);
    const r = 0.16 + 0.22 * k;
    const c = top.clone().add(V(0, r * 0.75, 0));
    const puffs = [
      { c, r: V(r, r * 0.92, r) },
      { c: c.clone().add(V(-r * 0.75, -r * 0.25, r * 0.2)), r: V(r * 0.66, r * 0.6, r * 0.66) },
      { c: c.clone().add(V(r * 0.75, -r * 0.2, -r * 0.1)), r: V(r * 0.68, r * 0.6, r * 0.68) },
    ];
    crown(m, m, puffs, { kind: KIND.leaf2, seed: 9, detail: 3, leaves: 42, leafSize: 0.12, sway: 0.04, accent: { kind: KIND.bloom, share: 0.3 * k } });
  }
  return m.build();
}

/** The little bed the sapling stands in: dark soil in a ring of pebbles. */
export function saplingBed(): THREE.BufferGeometry {
  const m = new Model();
  m.add(ico(3), place(V(0, -0.02, 0), [0, 0, 0], V(0.5, 0.17, 0.5)), (p) => hex('#7a4a3a').lerp(hex('#b3764f'), THREE.MathUtils.clamp(p.y * 6, 0, 1)));
  const n = 11;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = 0.1 + 0.03 * Math.sin(i * 2.7);
    m.add(ico(2), place(V(Math.cos(a) * 0.55, 0.03, Math.sin(a) * 0.55), [0, a, 0], V(r, r * 0.8, r * 1.15)), (p, nn) => hex('#c9a99a').lerp(hex(i % 3 ? '#fff0d8' : '#ffd9c2'), THREE.MathUtils.clamp(nn.y * 0.6 + 0.4 + p.y, 0, 1)), { ao: (p) => THREE.MathUtils.clamp(0.6 + p.y * 4, 0, 1) });
  }
  return m.build();
}
