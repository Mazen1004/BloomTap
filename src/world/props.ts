// Landmarks: the spring rock with its old arch, the well and the signpost are
// there from the first day; the rest arrive one by one as rewards.
import * as THREE from 'three';
import { smoothstep } from '../ecology';
import { ARCH, CAMP, CLIFF, FALL, FIRE, PATH, SIGN, WELL, pathDistance, smoothPath } from '../layout';
import { STAGE_STARTS, mulberry32, nearestOnStream, type Stage as StageName } from '../logic';

import type { TierSettings } from '../quality';
import type { Obstacle } from './controls';
import type { Field, Occluder } from './field';
import { KIND, Model, V, grad, hex, ico, leaf, place, rock, vertical } from './geo';
import { mushrooms } from './plants';
import type { Blocker } from './reward';
import { fxMaterial, toonMaterial } from './toon';
import type { FrameContext, StateContext, System } from './World';

const WOOD_LO = '#7d4a38';
const WOOD_HI = '#d9a06c';
const wood = (k = 0.5) => hex(WOOD_LO).lerp(hex(WOOD_HI), k);
/** Stone block paint: palette rock, lighter on top, each block its own shade. */
const stone = (k: number, y0: number, y1: number) => (p: THREE.Vector3, n: THREE.Vector3) => grad(THREE.MathUtils.clamp(0.3 + k * 0.25 + 0.28 * n.y + 0.2 * ((p.y - y0) / (y1 - y0)), 0, 1));

// ---------------------------------------------------------------------------
// Always there

/** The rocks that make the south face of the spring rock. [x, y, z, rx, ry, rz, seed, flat] */
const FACE: [number, number, number, number, number, number, number, number][] = [
  [0.7, 1.3, -11.3, 2.5, 3.0, 1.2, 1, 0.8],
  [-2.9, 1.5, -9.9, 1.9, 2.9, 1.5, 2, 0.82],
  [-5.5, 1.0, -10.8, 1.9, 2.8, 1.6, 3, 0.78],
  [-7.9, 0.5, -12.4, 1.7, 1.8, 1.6, 4, 0.7],
  [4.1, 1.4, -10.0, 1.7, 2.9, 1.5, 5, 0.82],
  [6.0, 0.7, -11.3, 1.1, 2.1, 1.3, 6, 0.75],
  [-1.75, 0.05, -8.35, 1.0, 0.95, 0.8, 7, 0.7],
  [3.15, 0.0, -8.45, 0.95, 0.85, 0.75, 8, 0.7],
  [-4.2, 0.0, -9.0, 1.3, 1.0, 1.0, 9, 0.66],
  [5.2, 0.05, -9.4, 0.95, 0.9, 0.85, 10, 0.68],
  [-6.6, -0.05, -10.1, 0.95, 0.75, 0.85, 11, 0.64],
  [-1.55, 4.1, -10.9, 0.8, 0.62, 0.8, 12, 0.7],
  [2.95, 4.15, -10.8, 0.85, 0.66, 0.8, 13, 0.7],
  [-0.6, 4.2, -13.5, 0.7, 0.5, 0.6, 14, 0.7],
  [1.9, 4.2, -13.6, 0.8, 0.6, 0.6, 15, 0.7],
];

/** The same boulders round the sides and the back, in two courses, leaving a gap where the path climbs. */
const BACK: [number, number, number, number, number, number, number, number][] = (() => {
  const out: (typeof FACE)[number][] = [];
  const rnd = mulberry32(207);
  const course = (n: number, out0: number, y: number, r: number, h: number) => {
    for (let i = 0; i < n; i++) {
      // From the west side round the north to the east; the south is FACE's.
      const a = Math.PI * (0.97 + ((i + 0.15 + 0.5 * rnd()) / n) * 1.12);
      const k = out0 + (rnd() - 0.5) * 0.06;
      const x = CLIFF.x + Math.cos(a) * CLIFF.rx * k;
      const z = CLIFF.z + Math.sin(a) * CLIFF.rz * k;
      const s = 0.82 + 0.4 * rnd();
      if (pathDistance(x, z) < 0.9 + r * s) continue;
      out.push([x, y + (rnd() - 0.5) * 0.3, z, r * s * 1.1, h * (0.85 + 0.35 * rnd()), r * s, 20 + out.length, 0.68 + 0.14 * rnd()]);
    }
  };
  course(11, 0.84, 0.9, 1.75, 2.3);
  course(9, 0.69, 2.75, 1.25, 1.2);
  course(12, 1.0, 0.05, 0.85, 0.75);
  return out;
})();

/** `back`: where the stones behind the rock go, which on low need not cast. */
function springRock(m: Model, back: Model, fine: boolean) {
  const less = fine ? 0 : 1;
  for (const [x, y, z, rx, ry, rz, seed, flat] of [...FACE, ...BACK]) rock(seed < 20 ? m : back, V(x, y, z), V(rx, ry, rz), 60 + seed, (rx > 1.4 ? (seed < 20 ? 5 - less : 3) : seed < 20 ? 3 : 2) - less, { flat, rotY: 0.35 * Math.sin(seed * 2.3) });
}

/** Ivy spilling over the edge of the rock on every side but the waterfall's: more of it as the month goes on. */
function rockIvy(m: Model, f: Field, p: number, fine: boolean) {
  const rnd = mulberry32(313);
  const grown = smoothstep(0.12, 0.85, p);
  const stones = [...FACE, ...BACK].filter(([x, , z, rx]) => rx > 0.9 && Math.abs(x - FALL.x) > rx + 1.1 && z < 0);
  for (const [x, y, z, rx, ry, rz] of stones) {
    const away = Math.atan2(z - CLIFF.z, x - CLIFF.x);
    const strands = 2 + Math.floor(rnd() * 3);
    for (let s = 0; s < strands; s++) {
      const a = away + (rnd() - 0.5) * 1.9;
      const long = (0.6 + 0.9 * rnd()) * grown;
      const start = rnd() * 0.25;
      const keep = rnd() < grown * 1.2;
      for (let i = 0; i < 9; i++) {
        const e = 1.15 - start - (i / 8) * long;
        const wob = a + 0.16 * Math.sin(i * 1.3 + s * 2);
        const n = V(Math.cos(wob) * Math.cos(e), Math.sin(e), Math.sin(wob) * Math.cos(e));
        const q = V(x + n.x * rx * 0.97, y + n.y * ry * 0.86, z + n.z * rz * 0.97);
        const size = (0.34 - 0.018 * i) * (0.8 + 0.4 * rnd());
        const bloom = rnd() < 0.08 * grown;
        if (!keep || (!fine && s > 1) || q.y < f.heightAt(q.x, q.z) - 0.05) continue;
        for (const side of [-1, 1]) leaf(m, q.clone().add(V(-Math.sin(wob) * side * 0.1, 0, Math.cos(wob) * side * 0.1)), n, size, rnd, { kind: bloom ? KIND.bloom : KIND.tall, tone: 0.35 + 0.45 * rnd(), ao: 0.9, sway: 0.015 });
      }
    }
  }
}

/** Two pillars of stacked blocks and a ring of wedge stones. */
function arch(m: Model, y: number) {
  const root = place(V(ARCH.x, y, ARCH.z), [0, ARCH.yaw, 0]);
  const g = new Model();
  const rnd = mulberry32(77);
  const block = (x: number, by: number, z: number, w: number, h: number, d: number, rz = 0) => {
    const k = rnd();
    g.box([w, h, d], V(x, by, z), [(rnd() - 0.5) * 0.05, (rnd() - 0.5) * 0.12, rz + (rnd() - 0.5) * 0.04], stone(k, by - h / 2, by + h / 2), { kind: KIND.rock, ao: (p) => 0.72 + 0.28 * THREE.MathUtils.clamp(p.y, 0, 1) }, 0.2);
  };
  const half = 1.62;
  for (const s of [-1, 1]) {
    block(s * half, 0.22, 0, 1.35, 0.62, 1.3);
    block(s * half, 0.86, 0, 1.0, 0.68, 0.98);
    block(s * (half + 0.03), 1.5, 0, 1.06, 0.6, 1.02);
    block(s * half, 2.1, 0, 0.98, 0.62, 0.96);
    block(s * half, 2.6, 0, 1.24, 0.38, 1.16);
  }
  // The ring, standing on the capitals.
  const n = 7;
  for (let i = 0; i < n; i++) {
    const a = Math.PI * ((i + 0.5) / n);
    const key = i === (n - 1) / 2;
    const r = half + (key ? 0.12 : 0);
    block(Math.cos(a) * r, 2.78 + Math.sin(a) * r, 0, key ? 1.1 : 0.94, key ? 0.82 : 0.76, key ? 1.12 : 0.92, a - Math.PI / 2 + Math.PI / 2);
  }
  // A fallen block and steps.
  block(-3.0, 0.18, 0.7, 0.9, 0.6, 0.8, 0.35);
  block(0, -0.02, 0.9, 2.3, 0.26, 0.7);
  append(m, g, root);
}

function append(m: Model, g: Model, M?: THREE.Matrix4) {
  const base = m.count;
  const p = V();
  const n = V();
  for (let i = 0; i < g.count; i++) {
    p.set(g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]);
    n.set(g.nor[i * 3], g.nor[i * 3 + 1], g.nor[i * 3 + 2]);
    if (M) {
      p.applyMatrix4(M);
      n.transformDirection(M);
    }
    m.pos.push(p.x, p.y, p.z);
    m.nor.push(n.x, n.y, n.z);
  }
  for (const c of g.col) m.col.push(c);
  for (const d of g.dat) m.dat.push(d);
  for (const i of g.idx) m.idx.push(base + i);
}

/** Chunky old well: a ring of fat stones, two posts and a shingled roof. */
function well(): Model {
  const m = new Model();
  const rnd = mulberry32(5);
  for (let c = 0; c < 3; c++) {
    const n = 11;
    for (let i = 0; i < n; i++) {
      const a = ((i + (c % 2) * 0.5) / n) * Math.PI * 2;
      const r = 0.98 - c * 0.02;
      const k = rnd();
      m.box([0.56, 0.36, 0.38], V(Math.cos(a) * r, 0.14 + c * 0.33, Math.sin(a) * r), [0, -a + Math.PI / 2, (rnd() - 0.5) * 0.05], stone(k * 1.4, 0, 1.1), { kind: KIND.rock, ao: (p) => THREE.MathUtils.clamp(0.6 + p.y * 0.8, 0, 1) }, 0.32);
    }
  }
  // Dark water inside.
  m.cylinder(0.8, 0.8, 0.05, 20, V(0, 0.55, 0), [0, 0, 0], hex('#1b6f8e'));
  // A rim of pale stones.
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    m.box([0.7, 0.16, 0.5], V(Math.cos(a) * 0.96, 1.06, Math.sin(a) * 0.96), [0, -a + Math.PI / 2, 0], grad(0.86 + 0.1 * (i % 2)), { kind: 0 }, 0.35);
  }
  for (let i = 0; i < m.count; i++) if (m.dat[i * 4 + 2] === 0 && m.pos[i * 3 + 1] > 0.9) {
    const c = hex('#ffe3bf').lerp(hex('#e7b98f'), m.nor[i * 3 + 1] > 0.4 ? 0 : 0.7);
    m.col.splice(i * 3, 3, c.r, c.g, c.b);
  }
  for (const s of [-1, 1]) {
    m.box([0.2, 2.3, 0.2], V(s * 0.98, 1.7, 0), [0, 0, s * -0.03], vertical(WOOD_LO, WOOD_HI, 0.8, 3), {}, 0.3);
    m.box([0.13, 0.7, 0.13], V(s * 0.72, 2.55, 0), [0, 0, s * 0.75], wood(0.5), {}, 0.3);
  }
  // Windlass, rope and bucket.
  m.cylinder(0.11, 0.11, 2.1, 10, V(0, 2.0, 0), [0, 0, Math.PI / 2], wood(0.75));
  m.cylinder(0.05, 0.05, 0.4, 7, V(1.2, 1.85, 0), [0, 0, 0], wood(0.3));
  m.cylinder(0.14, 0.14, 0.5, 10, V(0, 2.0, 0), [0, 0, Math.PI / 2], hex('#f0d9a8'));
  m.cylinder(0.022, 0.022, 0.62, 5, V(0.1, 1.68, 0), [0, 0, 0], hex('#f0d9a8'));
  m.cylinder(0.15, 0.2, 0.34, 12, V(0.1, 1.26, 0), [0, 0, 0], vertical('#a9683f', '#e8b074', 1.1, 1.45));
  m.cylinder(0.215, 0.215, 0.05, 12, V(0.1, 1.38, 0), [0, 0, 0], hex('#6f7f92'));
  // Roof: two slopes of overlapping shingles.
  for (const s of [-1, 1]) {
    for (let row = 0; row < 4; row++) {
      const t = row / 3.4;
      const z = s * (0.16 + t * 0.86);
      const y = 3.36 - t * 0.74;
      for (let i = 0; i < 6; i++) {
        const k = ((i * 37 + row * 17 + (s + 1) * 5) % 10) / 10;
        m.box([0.5, 0.09, 0.42], V(-1.22 + i * 0.49 + (row % 2) * 0.05, y, z), [s * 0.72, 0, 0], hex('#d9573f').lerp(hex('#ff9a62'), k * 0.75 + (3 - row) * 0.06), { ao: 1 }, 0.4);
      }
    }
  }
  m.cylinder(0.11, 0.11, 2.9, 10, V(0, 3.44, 0), [0, 0, Math.PI / 2], wood(0.55));
  return m;
}

function sign(): Model {
  const m = new Model();
  m.box([0.15, 1.75, 0.15], V(0, 0.75, 0), [0, 0.1, 0.03], vertical(WOOD_LO, WOOD_HI, 0, 1.6), {}, 0.3);
  const board = (y: number, ry: number, rz: number, dir: number, c0: string, c1: string) => {
    const M = place(V(0, y, 0.06), [0, ry, rz]);
    const g = new Model();
    g.box([0.98, 0.3, 0.09], V(dir * 0.12, 0, 0.06), [0, 0, 0], (p, n) => hex(c0).lerp(hex(c1), THREE.MathUtils.clamp(0.5 + n.y * 0.4 + p.y, 0, 1)), {}, 0.35);
    // Pointed end.
    g.add(new THREE.CylinderGeometry(0.235, 0.235, 0.088, 3).rotateX(Math.PI / 2).rotateZ(dir > 0 ? Math.PI / 2 : -Math.PI / 2), place(V(dir * 0.655, 0, 0.06)), hex(c1));
    // A carved leaf.
    g.add(ico(1), place(V(dir * 0.1, 0.0, 0.115), [0, 0, dir * 0.5], V(0.15, 0.07, 0.012)), hex('#fff3d4'));
    append(m, g, M);
  };
  board(1.34, 0.35, 0.05, 1, '#c27a48', '#f2b778');
  board(0.95, -0.4, -0.06, -1, '#b06a44', '#e3a46c');
  m.add(ico(2), place(V(0, 1.66, 0), [0, 0, 0], V(0.12, 0.09, 0.12)), wood(0.9));
  return m;
}

// ---------------------------------------------------------------------------
// Rewards

function steppingStones(f: Field): Model {
  const m = new Model();
  const line = smoothPath(PATH, 10);
  const rnd = mulberry32(8);
  let run = 0;
  let next = 0.4;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    run += Math.hypot(b.x - a.x, b.z - a.z);
    if (run < next) continue;
    next = run + 0.92 + rnd() * 0.24;
    if (nearestOnStream(b.x, b.z).distance < 2.5 || b.z > 15.6) continue;
    const s = 0.3 + rnd() * 0.1;
    const dx = (b.z - a.z) * (rnd() - 0.5) * 0.5;
    const x = b.x + dx * 2;
    const z = b.z + (rnd() - 0.5) * 0.3;
    const y = f.heightAt(x, z);
    const e = 0.3;
    const n = V(f.heightAt(x - e, z) - f.heightAt(x + e, z), 2 * e, f.heightAt(x, z - e) - f.heightAt(x, z + e)).normalize();
    const M = new THREE.Matrix4().compose(V(x, y + 0.01, z), new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), n).multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), rnd() * 6)), V(s * 1.15, 0.09, s * 0.92));
    const k = rnd();
    // Flat stones only lie where the path is walkable.
    if (n.y < 0.9) continue;
    m.add(ico(2), M, (_, nn) => hex('#b9a3a8').lerp(hex('#fff0dc'), THREE.MathUtils.clamp(nn.y * 0.75 + 0.1 + k * 0.15, 0, 1)), { ao: (p) => THREE.MathUtils.clamp(0.7 + (p.y - y) * 5, 0, 1) });
  }
  return m;
}

/** Lanterns light up with the oasis, the seed of light wakes with the jungle. */
const [OASIS, WOODLAND, JUNGLE] = STAGE_STARTS;
const LANTERNS: [number, number, number][] = [
  [-5.3, 8.4, 0.3],
  [5.7, 5.6, 0.4],
  [11.3, 1.9, 2.6],
  [9.3, -8.9, 2.4],
  [1.3, -13.9, 0.2],
  [-10.6, 0.6, 0.5],
];
function lantern(): Model {
  const m = new Model();
  m.tube([V(0, -0.15, 0), V(0.01, 0.8, 0), V(0, 1.55, 0), V(0.1, 1.86, 0), V(0.32, 1.93, 0), V(0.5, 1.84, 0)], [0.085, 0.066, 0.058, 0.052, 0.045, 0.03], 8, (t) => wood(0.2 + 0.6 * t));
  m.cylinder(0.01, 0.01, 0.14, 4, V(0.48, 1.79, 0), [0, 0, 0], hex('#6b5560'));
  m.cylinder(0.17, 0.05, 0.11, 8, V(0.48, 1.69, 0), [0, 0, 0], hex('#8a4a52'));
  m.add(ico(2), place(V(0.48, 1.5, 0), [0, 0, 0], V(0.125, 0.15, 0.125)), hex('#ffdf8a'), { kind: KIND.glow });
  for (let i = 0; i < 4; i++) {
    const a = i * 1.571 + 0.78;
    m.cylinder(0.014, 0.014, 0.3, 4, V(0.48 + Math.cos(a) * 0.125, 1.5, Math.sin(a) * 0.125), [0, 0, 0], hex('#8a4a52'));
  }
  m.cylinder(0.14, 0.14, 0.05, 8, V(0.48, 1.34, 0), [0, 0, 0], hex('#8a4a52'));
  return m;
}

/** Ridge tent with striped cloth, a pennant, and a log to sit on. */
function camp(): Model {
  const m = new Model();
  const L = 1.35;
  const H = 1.75;
  const W = 1.25;
  const rows = 8;
  const cols = 12;
  for (const s of [-1, 1]) {
    for (const inner of [0, 1]) {
      const base = m.count;
      for (let j = 0; j <= rows; j++) {
        for (let i = 0; i <= cols; i++) {
          const u = (i / cols) * 2 - 1;
          const t = j / rows;
          // Cloth sags between the ridge and the pegs.
          const sag = 0.16 * Math.sin(t * Math.PI) - 0.05 * Math.cos(u * 5) * t;
          const ridge = H - 0.1 * (1 - u * u);
          const x = s * (W * t - sag * 0.8);
          const y = ridge * (1 - t) - sag * 0.35 + 0.02;
          const n = V(s * 0.8, 0.62 - 0.3 * (0.5 - t), 0).normalize();
          const stripe = Math.floor(((u + 1) / 2) * 6) % 2;
          const c = inner ? hex('#c9745e') : stripe ? hex('#ff8768') : hex('#fff1d8');
          m.vert(V(x - (inner ? s * 0.03 : 0), y - (inner ? 0.03 : 0), u * L), inner ? n.negate() : n, c, { ao: inner ? 0.6 : 1 });
        }
      }
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const a = base + j * (cols + 1) + i;
        m.idx.push(a, a + 1, a + cols + 1, a + 1, a + cols + 2, a + cols + 1);
      }
    }
  }
  for (const z of [-L - 0.05, L + 0.05]) {
    m.cylinder(0.05, 0.04, H + 0.45, 7, V(0, (H + 0.3) / 2, z), [0, 0, 0], wood(0.7));
  }
  // Bedroll and cushion inside.
  m.add(ico(3), place(V(0, 0.16, -0.2), [0, 0, 0], V(0.45, 0.16, 0.9)), vertical('#3c9a9c', '#8fe0cf', 0, 0.35));
  m.add(ico(3), place(V(0, 0.28, 0.55), [0, 0, 0], V(0.34, 0.14, 0.22)), hex('#ffe08a'));
  // Pennant.
  const b = m.count;
  for (const [x, y] of [[0, H + 0.42], [0, H + 0.12], [0.55, H + 0.26]]) m.vert(V(x, y, L + 0.05), V(0, 0.4, 1).normalize(), hex('#3fb8b0'), { sway: x * 0.3 });
  m.idx.push(b, b + 1, b + 2);
  return m;
}
function campfire(): Model {
  const m = new Model();
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * 6.283;
    const r = 0.16 + 0.03 * Math.sin(i * 3);
    m.add(ico(2), place(V(Math.cos(a) * 0.62, 0.07, Math.sin(a) * 0.62), [0, a, 0], V(r, r * 0.8, r * 1.1)), (_, n) => grad(0.45 + 0.4 * n.y), { kind: KIND.rock });
  }
  for (let i = 0; i < 4; i++) {
    const a = i * 1.571 + 0.4;
    m.cylinder(0.075, 0.06, 0.85, 8, V(Math.cos(a) * 0.17, 0.27, Math.sin(a) * 0.17), [Math.sin(a) * -0.62, 0, Math.cos(a) * 0.62], vertical('#5a3340', '#b8764e', 0, 0.55));
  }
  // Log seats.
  for (const [x, z, r] of [[1.55, 0.5, 1.2], [-0.5, 1.55, -0.2]] as const) {
    m.cylinder(0.24, 0.22, 1.25, 12, V(x, 0.17, z), [Math.PI / 2, 0, r], (_, n) => wood(0.25 + 0.5 * Math.max(0, n.y)));
    const end = V(0, 0.63, 0).applyEuler(new THREE.Euler(Math.PI / 2, 0, r));
    for (const s of [-1, 1]) m.add(new THREE.CylinderGeometry(0.2, 0.2, 0.02, 12), place(V(x + end.x * s, 0.17 + end.y * s, z + end.z * s), [Math.PI / 2, 0, r]), hex('#ffdca4'));
  }
  return m;
}

/** Where the path crosses the stream. */
export const BRIDGE = (() => {
  const line = smoothPath(PATH, 12);
  let best = { d: Infinity, i: 0 };
  line.forEach((p, i) => {
    const d = nearestOnStream(p.x, p.z).distance;
    if (d < best.d) best = { d, i };
  });
  const near = nearestOnStream(line[best.i].x, line[best.i].z);
  // Square across the water, heading the way the path goes.
  let nx = -near.dz;
  let nz = near.dx;
  const a = line[Math.max(0, best.i - 6)];
  const b = line[Math.min(line.length - 1, best.i + 6)];
  if ((b.x - a.x) * nx + (b.z - a.z) * nz < 0) {
    nx = -nx;
    nz = -nz;
  }
  return { x: near.x, z: near.z, dx: nx, dz: nz, s: near.s, half: 2.35, width: 0.85, from: WOODLAND };
})();
const bridgeArch = (t: number) => 0.72 * (1 - t * t);

/** Height of the bridge deck at (x, z), or null off the bridge. */
export function deckAt(x: number, z: number, p: number, f: Field): number | null {
  if (p < BRIDGE.from) return null;
  const along = (x - BRIDGE.x) * BRIDGE.dx + (z - BRIDGE.z) * BRIDGE.dz;
  const across = (x - BRIDGE.x) * -BRIDGE.dz + (z - BRIDGE.z) * BRIDGE.dx;
  if (Math.abs(along) > BRIDGE.half || Math.abs(across) > BRIDGE.width) return null;
  return bridgeBase(f, along / BRIDGE.half) + bridgeArch(along / BRIDGE.half) + 0.06;
}
function bridgeBase(f: Field, t: number): number {
  const e = BRIDGE.half;
  const h0 = f.heightAt(BRIDGE.x - BRIDGE.dx * e, BRIDGE.z - BRIDGE.dz * e);
  const h1 = f.heightAt(BRIDGE.x + BRIDGE.dx * e, BRIDGE.z + BRIDGE.dz * e);
  return h0 + (h1 - h0) * (t * 0.5 + 0.5);
}

function bridge(f: Field): Model {
  const m = new Model();
  const B = BRIDGE;
  const yaw = Math.atan2(-B.dz, B.dx);
  const at = (t: number, across: number, up: number) => V(B.x + B.dx * B.half * t - B.dz * across, bridgeBase(f, t) + bridgeArch(t) + up, B.z + B.dz * B.half * t + B.dx * across);
  const n = 13;
  for (let i = 0; i < n; i++) {
    const t = ((i + 0.5) / n) * 2 - 1;
    const slope = Math.atan2(-2 * 0.72 * t, B.half);
    const k = ((i * 7) % 5) / 5;
    m.box([0.33, 0.1, 1.72 + 0.1 * Math.sin(i * 5)], at(t, 0, 0), [0, yaw, slope], (_, nn) => wood(0.45 + k * 0.3 + 0.25 * nn.y), {}, 0.35);
  }
  for (const s of [-1, 1]) {
    // Curved beam below, posts and a fat handrail above.
    const line = Array.from({ length: 9 }, (_, i) => at((i / 8) * 2 - 1, s * 0.7, -0.14));
    m.tube(line, line.map(() => 0.1), 8, () => wood(0.25));
    const rail = Array.from({ length: 11 }, (_, i) => at((i / 10) * 2 - 1, s * 0.84, 0.72 - 0.05 * Math.cos(i * 1.9)));
    m.tube(rail, rail.map(() => 0.062), 8, (t) => wood(0.62 + 0.2 * Math.sin(t * 9)));
    for (const t of [-0.98, -0.34, 0.34, 0.98]) {
      const p = at(t, s * 0.84, 0);
      const tall = Math.abs(t) > 0.9 ? 1.25 : 0.86;
      m.cylinder(0.085, 0.075, tall, 8, V(p.x, p.y + tall / 2 - 0.16, p.z), [0, 0, 0], vertical(WOOD_LO, WOOD_HI, p.y - 0.2, p.y + 0.9));
      if (tall > 1) m.add(ico(2), place(V(p.x, p.y + tall - 0.13, p.z), [0, 0, 0], 0.125), wood(0.95));
    }
  }
  return m;
}

/** Ivy over the arch, with blossoms. */
function archVines(y: number): Model {
  const m = new Model();
  const rnd = mulberry32(91);
  const root = place(V(ARCH.x, y, ARCH.z), [0, ARCH.yaw, 0]);
  const R = 2.06;
  const leafAt = (p: THREE.Vector3, size: number, bloom: boolean) => m.add(ico(0), place(p.applyMatrix4(root), [rnd() * 0.9, rnd() * 6, rnd() * 0.9], V(size, size * 0.28, size * 0.75)), (_, n) => grad(0.35 + 0.5 * Math.max(0, n.y) + rnd() * 0.1), { kind: bloom ? KIND.bloom : KIND.tall, sway: 0.02 });
  for (let i = 0; i < 150; i++) {
    const a = Math.PI * (0.06 + 0.9 * rnd());
    const r = R + (rnd() - 0.5) * 0.34;
    leafAt(V(Math.cos(a) * r, 2.8 + Math.sin(a) * r, (rnd() - 0.4) * 1.1), 0.13 + rnd() * 0.08, rnd() < 0.14);
  }
  for (let k = 0; k < 7; k++) {
    const a = Math.PI * (0.1 + 0.8 * (k / 6));
    const len = 0.7 + rnd() * 1.3;
    for (let i = 0; i < len * 9; i++) leafAt(V(Math.cos(a) * (R - 0.35), 2.7 + Math.sin(a) * (R - 0.5) - i * 0.11, 0.5 + 0.1 * Math.sin(i)), 0.1 - i * 0.002, i % 7 === 6);
  }
  for (const s of [-1, 1]) for (let i = 0; i < 34; i++) leafAt(V(s * (1.62 + 0.5 * Math.sin(i * 0.9)), 0.1 + i * 0.075, 0.5 + 0.08 * Math.cos(i * 1.7)), 0.12, i % 11 === 5);
  return m;
}

interface Reward {
  from: number;
  /** Centre the pop grows from. */
  at: [number, number];
  build(f: Field): Model;
}
const shifted = (g: Model, x: number, y: number, z: number, yaw = 0, s = 1): Model => {
  const m = new Model();
  append(m, g, place(V(x, y, z), [0, yaw, 0], s));
  return m;
};
function fromGeometry(g: THREE.BufferGeometry, M: THREE.Matrix4): Model {
  const src = new Model();
  src.pos = Array.from(g.attributes.position.array);
  src.nor = Array.from(g.attributes.normal.array);
  src.col = Array.from(g.attributes.aCol.array);
  src.dat = Array.from(g.attributes.aDat.array);
  src.idx = Array.from(g.index!.array);
  const m = new Model();
  append(m, src, M);
  return m;
}
const BIG_MUSHROOMS = { x: -7.3, z: -5.0 };
const REWARDS: Reward[] = [
  { from: 0.05, at: [3, 9], build: steppingStones },
  {
    from: OASIS,
    at: [-5.3, 8.4],
    build: (f) => {
      const m = new Model();
      const one = lantern();
      for (const [x, z, yaw] of LANTERNS) append(m, one, place(V(x, f.heightAt(x, z), z), [0, yaw, 0]));
      return m;
    },
  },
  {
    from: 0.24,
    at: [CAMP.x, CAMP.z],
    build: (f) => {
      const m = shifted(camp(), CAMP.x, f.heightAt(CAMP.x, CAMP.z) + 0.02, CAMP.z, -0.75, 1.15);
      append(m, campfire(), place(V(FIRE.x, f.heightAt(FIRE.x, FIRE.z), FIRE.z)));
      return m;
    },
  },
  { from: BRIDGE.from, at: [BRIDGE.x, BRIDGE.z], build: bridge },
  { from: 0.5, at: [ARCH.x, ARCH.z], build: (f) => archVines(f.heightAt(ARCH.x, ARCH.z) - 0.05) },
  { from: 0.56, at: [BIG_MUSHROOMS.x, BIG_MUSHROOMS.z], build: (f) => fromGeometry(mushrooms(true), place(V(BIG_MUSHROOMS.x, f.heightAt(BIG_MUSHROOMS.x, BIG_MUSHROOMS.z) - 0.05, BIG_MUSHROOMS.z), [0, 0.5, 0], 1.05)) },
];

// ---------------------------------------------------------------------------

const FLAME_VERT = /* glsl */ `
attribute float aPhase;
varying float vY;
void main() {
  vec3 p = position;
  float h = p.y;
  float t = uTime * 5.0 + aPhase;
  p.x += sin(t + h * 4.0) * 0.07 * h;
  p.z += cos(t * 0.8 + h * 5.0) * 0.06 * h;
  p.y *= 0.92 + 0.14 * sin(t * 1.3);
  vY = h;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(p, 1.0);
}`;
const FLAME_FRAG = /* glsl */ `
varying float vY;
void main() {
  vec3 c = mix(vec3(1.0, 0.82, 0.32), vec3(1.0, 0.33, 0.1), smoothstep(0.15, 0.85, vY));
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;
const HALO_VERT = /* glsl */ `
attribute vec4 aAt; // position, size
attribute float aPhase;
varying vec2 vQ;
varying float vP;
void main() {
  vQ = position.xy;
  vP = aPhase;
  vec4 mv = viewMatrix * vec4(aAt.xyz, 1.0);
  mv.xy += position.xy * aAt.w * (0.94 + 0.06 * sin(uTime * 2.3 + aPhase * 9.0));
  mv.z += 0.2;
  gl_Position = projectionMatrix * mv;
}`;
const HALO_FRAG = /* glsl */ `
varying vec2 vQ;
varying float vP;
void main() {
  float r = length(vQ);
  float a = pow(max(0.0, 1.0 - r), 2.4) * 0.5;
  gl_FragColor = vec4(vec3(1.0, 0.78, 0.4), a);
  #include <colorspace_fragment>
}`;
const SEED_FRAG = /* glsl */ `
varying vec3 vN2;
varying vec3 vW2;
void main() {
  vec3 N = normalize(vN2);
  vec3 V = normalize(cameraPosition - vW2);
  float f = pow(1.0 - max(dot(N, V), 0.0), 2.0);
  vec3 c = mix(vec3(1.0, 0.86, 0.42), vec3(1.0, 1.0, 0.86), 0.5 + 0.5 * N.y);
  gl_FragColor = vec4(c + f * 0.5, 1.0);
  #include <colorspace_fragment>
}`;
const SEED_VERT = /* glsl */ `
varying vec3 vN2;
varying vec3 vW2;
void main() {
  vec3 p = position;
  float a = uTime * 0.8;
  p.xz = mat2(cos(a), sin(a), -sin(a), cos(a)) * p.xz;
  vec3 n = normal;
  n.xz = mat2(cos(a), sin(a), -sin(a), cos(a)) * n.xz;
  p.y += sin(uTime * 1.3) * 0.1;
  vec4 w = modelMatrix * vec4(p, 1.0);
  vW2 = w.xyz;
  vN2 = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

export class Props implements System {
  obstacles: Obstacle[] = [];
  private mat = toonMaterial({ side: THREE.DoubleSide, wrap: 0.3 });
  private mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.mat);
  /** What came with the newest tree: waits, then pops up on its own. `t` < 0 until told to. */
  private fresh: { meshes: THREE.Mesh[]; seed: boolean; t: number; wait: number } | null = null;
  private ctx: StateContext | null = null;
  /** Too small to cast: its shadows would only freckle the rock. */
  private ivy = new THREE.Mesh(new THREE.BufferGeometry(), this.mat);
  private fine = true;
  private flame: THREE.Mesh;
  private halos: THREE.Mesh;
  private seed: THREE.Mesh;
  private key = '';
  private reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(private scene: THREE.Scene) {
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.ivy.receiveShadow = true;
    this.mesh.frustumCulled = this.ivy.frustumCulled = false;
    this.flame = new THREE.Mesh(flameGeometry(), fxMaterial({ transparent: false, depthWrite: true, vertex: FLAME_VERT, fragment: FLAME_FRAG }));
    this.halos = new THREE.Mesh(new THREE.InstancedBufferGeometry(), fxMaterial({ vertex: HALO_VERT, fragment: HALO_FRAG, blending: THREE.AdditiveBlending }));
    this.halos.frustumCulled = false;
    this.halos.renderOrder = 6;
    // A seed of light: two smooth cones, like a drop.
    const drop = new THREE.LatheGeometry([0, 0.16, 0.3, 0.36, 0.33, 0.22, 0.1, 0].map((r, i) => new THREE.Vector2(r, [-0.42, -0.34, -0.18, 0, 0.18, 0.4, 0.62, 0.78][i])), 20);
    this.seed = new THREE.Mesh(drop, fxMaterial({ transparent: false, depthWrite: true, vertex: SEED_VERT, fragment: SEED_FRAG }));
    scene.add(this.mesh, this.ivy, this.flame, this.halos, this.seed);
  }

  setTier(t: TierSettings) {
    this.fine = t.tier !== 'low';
    this.key = '';
    if (this.ctx) this.setState(this.ctx);
  }

  occluders(p: number): Occluder[] {
    const list: Occluder[] = [
      { x: WELL.x, z: WELL.z, r: 2.1, strength: 0.6 },
      { x: SIGN.x, z: SIGN.z, r: 0.7, strength: 0.5 },
      { x: ARCH.x - 1.5, z: ARCH.z - 0.4, r: 1.4, strength: 0.5 },
      { x: ARCH.x + 1.5, z: ARCH.z + 0.4, r: 1.4, strength: 0.5 },
    ];
    for (const [x, y, z, rx] of [...FACE, ...BACK]) if (y < 2) list.push({ x, z, r: rx * 1.5, strength: 0.4 });
    if (p >= 0.24) list.push({ x: CAMP.x, z: CAMP.z, r: 2.3, strength: 0.55 }, { x: FIRE.x, z: FIRE.z, r: 1.2, strength: 0.35 });
    if (p >= 0.56) list.push({ x: BIG_MUSHROOMS.x, z: BIG_MUSHROOMS.z, r: 2, strength: 0.5 });
    return list;
  }

  setState(ctx: StateContext) {
    this.ctx = ctx;
    const { p, field: f } = ctx;
    const key = `${p.toFixed(4)}|${ctx.growing}`;
    if (key === this.key) return;
    this.key = key;
    this.dropFresh();
    const meshes: THREE.Mesh[] = [];
    const m = new Model();
    const ivy = new Model();
    springRock(m, this.fine ? m : ivy, this.fine);
    if (p > 0.12) rockIvy(ivy, f, p, this.fine);
    this.ivy.visible = ivy.count > 0;
    this.ivy.geometry.dispose();
    this.ivy.geometry = ivy.build();
    const ay = f.heightAt(ARCH.x, ARCH.z) - 0.05;
    arch(m, ay);
    append(m, well(), place(V(WELL.x, f.heightAt(WELL.x, WELL.z) - 0.02, WELL.z), [0, 0.35, 0], 0.98));
    append(m, sign(), place(V(SIGN.x, f.heightAt(SIGN.x, SIGN.z), SIGN.z), [0, -0.15, 0], 1.05));
    for (const r of REWARDS) {
      if (p < r.from) continue;
      const g = r.build(f);
      if (ctx.growing && ctx.prevP < r.from) {
        // Newly earned: pops up on its own first.
        const y = f.heightAt(r.at[0], r.at[1]);
        const mesh = new THREE.Mesh(g.build(), this.mat);
        mesh.geometry.translate(-r.at[0], -y, -r.at[1]);
        mesh.position.set(r.at[0], y, r.at[1]);
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.scale.setScalar(0.001);
        this.scene.add(mesh);
        meshes.push(mesh);
      } else append(m, g);
    }
    this.mesh.geometry.dispose();
    this.mesh.geometry = m.build();

    this.obstacles = [...FACE, ...BACK].filter((r) => r[1] < 2).map(([x, , z, rx, , rz]) => ({ x, z, r: Math.min(rx, rz) * 0.85 }));
    this.obstacles.push({ x: WELL.x, z: WELL.z, r: WELL.radius }, { x: SIGN.x, z: SIGN.z, r: 0.2 });
    const c = Math.cos(ARCH.yaw);
    const s = Math.sin(ARCH.yaw);
    for (const k of [-1.62, 1.62]) this.obstacles.push({ x: ARCH.x + c * k, z: ARCH.z - s * k, r: 0.6 });
    if (p >= OASIS) for (const [x, z] of LANTERNS) this.obstacles.push({ x, z, r: 0.15 });
    if (p >= 0.24) this.obstacles.push({ x: CAMP.x, z: CAMP.z, r: 1.5 }, { x: FIRE.x, z: FIRE.z, r: 0.75 });
    if (p >= BRIDGE.from) {
      // The handrails keep you on the deck.
      for (const s of [-1, 1]) for (let i = 0; i <= 10; i++) {
        const a = (i / 5 - 1) * BRIDGE.half;
        this.obstacles.push({ x: BRIDGE.x + BRIDGE.dx * a - BRIDGE.dz * 0.9 * s, z: BRIDGE.z + BRIDGE.dz * a + BRIDGE.dx * 0.9 * s, r: 0.12 });
      }
    }
    if (p >= 0.56) this.obstacles.push({ x: BIG_MUSHROOMS.x, z: BIG_MUSHROOMS.z, r: 0.5 });

    const seed = ctx.growing && p >= JUNGLE && ctx.prevP < JUNGLE;
    if (meshes.length || seed) this.fresh = { meshes, seed, t: -1, wait: 0 };
    this.light(this.fresh ? ctx.prevP : p);
  }

  /** Fire, lantern glow and the seed of light as they are at progress `p`. */
  private light(p: number) {
    const f = this.ctx!.field;
    const ay = f.heightAt(ARCH.x, ARCH.z) - 0.05;
    const hasFire = p >= 0.24;
    this.flame.visible = hasFire;
    this.flame.position.set(FIRE.x, f.heightAt(FIRE.x, FIRE.z) + 0.12, FIRE.z);
    const k = p < JUNGLE ? 0 : 0.6 + 0.4 * smoothstep(JUNGLE, 1, p);
    this.seed.visible = k > 0;
    this.seed.position.set(ARCH.x, ay + 2.35, ARCH.z);
    this.seedSize = 0.5 + 0.9 * k;
    this.seed.scale.setScalar(this.seedSize);
    const at: number[] = [];
    if (p >= OASIS) for (const [x, z, yaw] of LANTERNS) at.push(x + Math.cos(yaw) * 0.48, f.heightAt(x, z) + 1.5, z - Math.sin(yaw) * 0.48, 1.0);
    if (hasFire) at.push(FIRE.x, f.heightAt(FIRE.x, FIRE.z) + 0.45, FIRE.z, 2.1);
    if (k > 0) at.push(ARCH.x, ay + 2.4, ARCH.z, 2.2 + 2 * k);
    this.buildHalos(at);
  }
  private seedSize = 1;

  private buildHalos(at: number[]) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('aAt', new THREE.InstancedBufferAttribute(new Float32Array(at), 4));
    g.setAttribute('aPhase', new THREE.InstancedBufferAttribute(new Float32Array(at.length / 4).map((_, i) => i * 0.37), 1));
    g.instanceCount = at.length / 4;
    this.halos.geometry.dispose();
    this.halos.geometry = g;
    this.halos.visible = at.length > 0;
  }

  private dropFresh() {
    for (const m of this.fresh?.meshes ?? []) {
      this.scene.remove(m);
      m.geometry.dispose();
    }
    this.fresh = null;
  }

  /** Whatever came with the newest tree pops up after `wait` seconds. Returns where a stage's landmark shines. */
  pop(wait: number): THREE.Vector3 | null {
    const n = this.fresh;
    if (n && n.t < 0) {
      n.t = 0;
      n.wait = wait;
    }
    if (n?.seed || (this.ctx?.p ?? 0) >= 1) return this.seed.position.clone().setY(this.ctx!.field.heightAt(ARCH.x, ARCH.z) + 2.3);
    return n?.meshes[0]?.position.clone().add(V(0, 1.2, 0)) ?? null;
  }

  /** From where a new stage shows its landmark best. The first spring has the tree itself. */
  vista(stage: StageName, final: boolean): { eye: THREE.Vector3; target: THREE.Vector3; radius: number } | null {
    const y = (x: number, z: number, up: number) => V(x, this.ctx!.field.heightAt(x, z) + up, z);
    if (final) return { eye: V(0.2, 6.2, 11.5), target: V(1.2, 6.6, -11), radius: 9 };
    if (stage === 'Jungle') return { eye: V(0.4, 5.6, -0.6), target: y(ARCH.x - 0.9, ARCH.z, 2.5), radius: 4.6 };
    if (stage === 'Woodland') return { eye: V(9.8, 4.7, 5.8), target: V(6.3, 3.3, -9), radius: 5.5 };
    if (stage === 'Oasis') return { eye: V(0.8, 5.0, 18.5), target: V(0.4, 1.3, 3), radius: 7.5 };
    return null;
  }

  /** Everything built or of stone that can hide a shot's subject. */
  blockers(): Blocker[] {
    const ctx = this.ctx;
    if (!ctx) return [];
    const { p, field: f } = ctx;
    const out: Blocker[] = [...FACE, ...BACK].map(([x, y, z, rx, ry, rz]) => ({ cost: 2, blobs: [{ c: V(x, y, z), r: V(rx, ry, rz) }] }));
    const add = (x: number, z: number, up: number, rx: number, ry: number, rz = rx) => out.push({ cost: 2, blobs: [{ c: V(x, f.heightAt(x, z) + up, z), r: V(rx, ry, rz) }] });
    add(WELL.x, WELL.z, 1.5, 1.7, 1.9);
    add(SIGN.x, SIGN.z, 0.9, 0.8, 1.1);
    for (const k of [-1.62, 1.62]) add(ARCH.x + Math.cos(ARCH.yaw) * k, ARCH.z - Math.sin(ARCH.yaw) * k, 1.8, 0.8, 2.2);
    add(ARCH.x, ARCH.z, 4.5, 2.4, 0.9, 1);
    if (p >= OASIS) for (const [x, z] of LANTERNS) add(x, z, 1, 0.35, 1.2);
    if (p >= 0.24) add(CAMP.x, CAMP.z, 0.9, 1.8, 1.4);
    if (p >= BRIDGE.from) add(BRIDGE.x, BRIDGE.z, 0.9, 2.2, 1);
    if (p >= 0.56) add(BIG_MUSHROOMS.x, BIG_MUSHROOMS.z, 1.6, 1.6, 1.7);
    return out;
  }

  update(ctx: FrameContext) {
    const n = this.fresh;
    if (!n || n.t < 0) return;
    const before = n.t;
    n.t += ctx.dt;
    const u = Math.max(0, n.t - n.wait);
    const k = Math.max(0.001, this.reduced ? smoothstep(0, 1, u) : 1 - Math.exp(-4.5 * u) * Math.cos(9 * u));
    const ky = Math.max(0.001, this.reduced ? k : 1 - Math.exp(-4.5 * u) * Math.cos(9 * u + 0.5));
    for (const m of n.meshes) m.scale.set(k, ky, k);
    const lit = n.wait + 0.35;
    if (before < lit && n.t >= lit) this.light(this.ctx!.p);
    if (n.seed) this.seed.scale.setScalar(this.seedSize * Math.max(0.001, Math.min(1.15, (u - 0.35) * 2.5)));
    if (u > 4) {
      for (const m of n.meshes) m.scale.setScalar(1);
      this.seed.scale.setScalar(this.seedSize);
      n.seed = false;
    }
  }
}

function flameGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const ph: number[] = [];
  const idx: number[] = [];
  const g = ico(3).attributes.position;
  const ix = ico(3).index!;
  [[0, 0, 0.27, 0.95], [0.17, 0.1, 0.17, 0.6], [-0.15, 0.08, 0.18, 0.66], [0.02, -0.17, 0.15, 0.5]].forEach(([x, z, r, h], k) => {
    const base = pos.length / 3;
    for (let i = 0; i < g.count; i++) {
      const y = g.getY(i) * 0.5 + 0.5;
      const w = r * Math.sqrt(Math.max(0, 1 - y)) * (0.75 + 0.5 * Math.sin(Math.min(1, y * 1.5) * Math.PI));
      const l = Math.hypot(g.getX(i), g.getZ(i)) || 1;
      pos.push(x + (g.getX(i) / l) * w * Math.min(1, l * 2.5), y * h, z + (g.getZ(i) / l) * w * Math.min(1, l * 2.5));
      ph.push(k * 2.1);
    }
    for (let i = 0; i < ix.count; i++) idx.push(base + ix.getX(i));
  });
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('aPhase', new THREE.Float32BufferAttribute(ph, 1));
  out.setIndex(idx);
  return out;
}

