// Models of everything small that grows or lies about: cacti and agaves,
// rocks, bushes, flowers, ferns, big jungle leaves, mushrooms and reeds.
import * as THREE from 'three';
import { mulberry32 } from '../logic';
import { KIND, Model, V, crown, grad, hex, ico, place, rock, type Puff } from './geo';

/** A plump blade from the ground: rows of three, cupped along the middle. */
function blade(m: Model, at: THREE.Vector3, az: number, len: number, width: number, rise: number, droop: number, o: { kind: number; rows?: number; t0?: number; t1?: number; sway?: number; cup?: number; notch?: number }) {
  const out = V(Math.cos(az), 0, Math.sin(az));
  const side = V(-out.z, 0, out.x);
  const rows = o.rows ?? 6;
  const base = m.count;
  const cup = o.cup ?? 0.3;
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    let w = width * Math.pow(Math.sin(Math.PI * Math.min(1, 0.1 + t * 0.9)), 0.7);
    if (o.notch && i % 2 && i < rows) w *= 1 - o.notch;
    const c = at.clone().addScaledVector(out, len * (t - 0.1 * droop * t * t)).add(V(0, len * (rise * t - droop * t * t), 0));
    const slope = rise - 2 * droop * t;
    const up = V(-out.x * slope, 1, -out.z * slope).normalize();
    for (const s of [-1, 0, 1]) {
      const p = c.clone().addScaledVector(side, s * w * 0.5).addScaledVector(up, Math.abs(s) * w * cup);
      const n = up.clone().addScaledVector(side, -s * cup * 0.9).lerp(V(0, 1, 0), 0.25).normalize();
      m.vert(p, n, grad(THREE.MathUtils.clamp((o.t0 ?? 0.1) + ((o.t1 ?? 0.9) - (o.t0 ?? 0.1)) * t + (s ? 0.06 : -0.04), 0, 1)), { kind: o.kind, sway: (o.sway ?? 0.1) * t * t, ao: 0.5 + 0.5 * Math.min(1, t * 2), rand: (az * 0.37) % 1 });
    }
  }
  for (let i = 0; i < rows; i++) for (let k = 0; k < 2; k++) {
    const a = base + i * 3 + k;
    m.idx.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
  }
}

const cactusGreen = (p: THREE.Vector3, n: THREE.Vector3, h: number, ridge: number) =>
  hex('#3f9a72').lerp(hex('#9fdc7f'), THREE.MathUtils.clamp(0.15 + (p.y / h) * 0.45 + n.y * 0.2 + ridge * 0.3, 0, 1));

/** A chunky ribbed column with upturned arms and a flower on top. */
export function cactus(v: number): THREE.BufferGeometry {
  const m = new Model();
  const col = (pts: THREE.Vector3[], r: number, h: number) => {
    const n = pts.length;
    const radii = pts.map((_, i) => r * (i === n - 1 ? 0.42 : i === n - 2 ? 0.86 : 1));
    m.tube(pts, radii, 14, (t, a) => cactusGreen(pts[Math.round(t * (n - 1))], V(0, 0, 0), h, Math.cos(a * 7) * 0.5 + 0.4), { aoAt: (t) => 0.6 + 0.4 * Math.min(1, t * 4) }, (_, a) => 1 + 0.085 * Math.cos(a * 7));
    m.cap(pts[n - 1], V(0, 1, 0), r * 0.43, 10, hex('#9fdc7f'));
  };
  const bloom = (at: THREE.Vector3, s: number) => {
    for (let i = 0; i < 5; i++) m.add(ico(0), place(at.clone().add(V(Math.cos(i * 1.257) * s * 0.5, s * 0.1, Math.sin(i * 1.257) * s * 0.5)), [0, -i * 1.257, 0.5], V(s * 0.5, s * 0.16, s * 0.32)), hex('#ff7fa8').lerp(hex('#ffc2d4'), 0.3 + 0.1 * (i % 2)));
    m.add(ico(1), place(at.clone().add(V(0, s * 0.16, 0)), [0, 0, 0], s * 0.24), hex('#ffe27a'));
  };
  if (v === 0) {
    col([V(0, -0.2, 0), V(0, 0.6, 0), V(0, 1.5, 0), V(0.02, 2.3, 0), V(0.02, 2.62, 0), V(0.02, 2.76, 0)], 0.34, 2.8);
    col([V(0.2, 1.0, 0), V(0.62, 1.06, 0.02), V(0.82, 1.35, 0.03), V(0.84, 1.8, 0.03), V(0.84, 1.98, 0.03), V(0.84, 2.07, 0.03)], 0.2, 2.6);
    col([V(-0.2, 1.3, 0), V(-0.58, 1.36, -0.05), V(-0.74, 1.6, -0.06), V(-0.75, 2.0, -0.06), V(-0.75, 2.16, -0.06), V(-0.75, 2.24, -0.06)], 0.18, 2.6);
    bloom(V(0.02, 2.84, 0), 0.36);
    bloom(V(0.84, 2.13, 0.03), 0.22);
  } else {
    // Prickly pear: stacked paddles.
    const pad = (x: number, y: number, z: number, r: number, rz: number, ry: number) =>
      m.add(ico(2), place(V(x, y, z), [0, ry, rz], V(r * 0.82, r, r * 0.3)), (p, n) => cactusGreen(p, n, 1.9, 0.25 + 0.2 * Math.sin(p.x * 21) * Math.sin(p.y * 21)), { ao: (p) => THREE.MathUtils.clamp(0.55 + p.y, 0, 1) });
    pad(0, 0.38, 0, 0.5, 0.05, 0.2);
    pad(-0.36, 1.0, 0.05, 0.42, 0.5, 0.1);
    pad(0.34, 1.05, -0.05, 0.44, -0.45, 0.35);
    pad(0.02, 1.25, 0.1, 0.36, 0.0, -0.3);
    pad(0.72, 1.6, -0.1, 0.3, -0.5, 0.3);
    pad(-0.72, 1.48, 0.1, 0.28, 0.6, 0.1);
    bloom(V(0.02, 1.64, 0.1), 0.24);
    bloom(V(0.88, 1.88, -0.1), 0.2);
    bloom(V(-0.88, 1.74, 0.1), 0.2);
  }
  return m.build();
}

export function agave(): THREE.BufferGeometry {
  const m = new Model();
  for (let ring = 0; ring < 3; ring++) {
    const n = [9, 7, 4][ring];
    for (let i = 0; i < n; i++) blade(m, V(0, 0.02 + ring * 0.05, 0), (i / n) * 6.283 + ring * 0.4, [0.62, 0.56, 0.44][ring], 0.2, [0.35, 0.85, 1.7][ring], [0.15, 0.2, 0.2][ring], { kind: 0, rows: 4, cup: 0.35, sway: 0.01 });
  }
  const g = m.build();
  // Own blue-green with pale tips.
  const c = g.attributes.aCol as THREE.BufferAttribute;
  const a = hex('#3d9c86');
  const b = hex('#c4efc4');
  for (let i = 0; i < c.count; i++) {
    const k = a.clone().lerp(b, c.getX(i));
    c.setXYZ(i, k.r, k.g, k.b);
  }
  return g;
}

/** A clump of dry desert grass. */
export function dryTuft(): THREE.BufferGeometry {
  const m = new Model();
  const rnd = mulberry32(7);
  for (let i = 0; i < 13; i++) blade(m, V((rnd() - 0.5) * 0.16, 0, (rnd() - 0.5) * 0.16), i * 2.4, 0.3 + rnd() * 0.22, 0.05, 1.2 + rnd() * 1.1, 0.55, { kind: 0, rows: 3, sway: 0.2, cup: 0.2 });
  const g = m.build();
  const c = g.attributes.aCol as THREE.BufferAttribute;
  const a = hex('#c98f4e');
  const b = hex('#ffe9a6');
  for (let i = 0; i < c.count; i++) {
    const k = a.clone().lerp(b, c.getX(i));
    c.setXYZ(i, k.r, k.g, k.b);
  }
  return g;
}

export function rocks(v: number): THREE.BufferGeometry {
  const m = new Model();
  if (v === 0) {
    rock(m, V(0, 0.02, 0), V(0.16, 0.11, 0.14), 1, 1);
    rock(m, V(0.24, 0.0, 0.12), V(0.1, 0.07, 0.09), 2, 1);
    rock(m, V(-0.14, 0.0, 0.22), V(0.07, 0.05, 0.08), 3, 1);
  } else if (v === 1) {
    rock(m, V(0, 0.2, 0), V(0.78, 0.55, 0.64), 4, 2);
    rock(m, V(0.72, 0.08, 0.32), V(0.36, 0.26, 0.34), 5, 1);
    rock(m, V(-0.55, 0.04, 0.5), V(0.24, 0.17, 0.24), 6, 1);
  } else {
    // An outcrop: tall leaning slabs with smaller ones at the foot.
    rock(m, V(0, 1.1, 0), V(1.55, 2.0, 1.3), 7, 3, { flat: 0.78 });
    rock(m, V(1.6, 0.55, 0.5), V(1.15, 1.25, 1.0), 8, 2);
    rock(m, V(-1.45, 0.4, 0.6), V(0.95, 0.9, 0.85), 9, 2);
    rock(m, V(0.5, 0.1, 1.55), V(0.62, 0.42, 0.55), 10, 1);
    rock(m, V(-0.6, 0.05, 1.5), V(0.36, 0.26, 0.34), 11, 1);
  }
  return m.build();
}

/** One small five-petalled blossom facing along `n`. */
function floret(m: Model, at: THREE.Vector3, n: THREE.Vector3, size: number, spin: number, tone: number, sway: number) {
  const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), n);
  const d = { kind: KIND.petal, sway };
  const P = (a: number, r: number, up: number) => V(Math.cos(a) * r, up, Math.sin(a) * r).multiplyScalar(size).applyQuaternion(q).add(at);
  for (let k = 0; k < 5; k++) {
    const a = spin + k * 1.2566;
    const nn = n.clone().addScaledVector(P(a, 1, 0).sub(at).normalize(), 0.25).normalize();
    const v = [P(a, 0.08, 0.06), P(a - 0.42, 0.72, 0.16), P(a + 0.42, 0.72, 0.16), P(a, 1.02, 0.1)].map((p, i) => m.vert(p, nn, grad(i ? tone + 0.06 * i : tone - 0.3), d));
    m.idx.push(v[0], v[2], v[1], v[1], v[2], v[3]);
  }
  m.add(ico(0), new THREE.Matrix4().compose(P(0, 0, 0.14), q, V(size * 0.24, size * 0.16, size * 0.24)), hex('#ffd24a'), { sway });
}

/** A mound of leaf clumps built like the tree crowns. v = 1 carries bunches of blossom. `far`: fewer, larger leaves. */
export function bush(v: number, far = false): THREE.BufferGeometry {
  const m = new Model();
  const rnd = mulberry32(61 + v * 7);
  const q = (x: number, y: number, z: number, r: number): Puff => ({ c: V(x, y, z), r: V(r, r * 0.84, r) });
  // A tall clump in the middle, a loose ring of smaller ones leaning on it.
  const puffs = v === 0 ? [q(0.02, 0.58, 0, 0.44), q(-0.3, 0.42, -0.24, 0.36)] : [q(0, 0.66, 0, 0.4), q(0.26, 0.5, -0.24, 0.34)];
  const ring = v === 0 ? 7 : 6;
  for (let i = 0; i < ring; i++) {
    const a = (i / ring) * 6.283 + rnd() * 0.5;
    const d = (v === 0 ? 0.56 : 0.44) + rnd() * 0.16;
    puffs.push(q(Math.cos(a) * d, 0.2 + rnd() * 0.16, Math.sin(a) * d, 0.27 + rnd() * 0.09));
  }
  const kind = v ? KIND.palm : KIND.leaf;
  crown(m, m, puffs, { kind, seed: 31 + v, detail: far ? 1 : 2, leaves: far ? 11 : 34, leafSize: far ? 0.25 : 0.15, sway: 0.05 });
  if (v === 1) {
    for (let i = 0; i < 46; i++) {
      const u = V(Math.cos(i * 2.4) * Math.sqrt(1 - (1 - (i + 0.5) / 60) ** 2), 1 - (i + 0.5) / 60, Math.sin(i * 2.4) * Math.sqrt(1 - (1 - (i + 0.5) / 60) ** 2));
      // Bunches: blossom only where the noise of the spiral says so.
      if (Math.sin(u.x * 5.1 + 1) + Math.sin(u.z * 5.7 - 0.6) + 0.5 * Math.sin(u.y * 9) < 0.25) continue;
      // Out to the surface of the clumps along this direction.
      let t = 0;
      for (const p of puffs) {
        const o = V(0, 0.34, 0).sub(p.c);
        const a = (u.x / p.r.x) ** 2 + (u.y / p.r.y) ** 2 + (u.z / p.r.z) ** 2;
        const b = (o.x * u.x) / p.r.x ** 2 + (o.y * u.y) / p.r.y ** 2 + (o.z * u.z) / p.r.z ** 2;
        const c = (o.x / p.r.x) ** 2 + (o.y / p.r.y) ** 2 + (o.z / p.r.z) ** 2 - 1;
        const disc = b * b - a * c;
        if (disc > 0) t = Math.max(t, (-b + Math.sqrt(disc)) / a);
      }
      if (t <= 0) continue;
      const at = V(0, 0.34, 0).addScaledVector(u, t + (far ? 0.045 : 0.03));
      const n = u.clone().lerp(V(0, 1, 0), 0.25).normalize();
      const side = V().crossVectors(n, V(0.3, 0.2, 1)).normalize();
      const up = V().crossVectors(side, n);
      for (let k = 0; k < (far ? 1 : 3); k++) {
        const a = k * 2.094 + i;
        const size = far ? 0.115 : 0.052 + rnd() * 0.014;
        const c = at.clone();
        if (!far) c.addScaledVector(side, Math.cos(a) * 0.056).addScaledVector(up, Math.sin(a) * 0.056);
        floret(m, c, n, size, rnd() * 6, 0.72 + rnd() * 0.25, 0.05);
      }
    }
  }
  return m.build();
}

/** A tulip: a plump closed cup of five petals with a scalloped rim. */
function cup(m: Model, at: THREE.Vector3, k: number, spin: number) {
  const n = 10;
  const rows: [number, number, number][] = [[0.016, 0, 0.25], [0.064, 0.045, 0.6], [0.06, 0.1, 0.85]];
  const base = m.count;
  for (const [r, y, tone] of rows) {
    for (let i = 0; i <= n; i++) {
      const a = spin + (i / n) * 6.2832;
      const tip = i % 2 ? 1 : 0;
      const top = y > 0.09;
      const rr = (r + (tip ? 0 : -0.006)) * k;
      const p = at.clone().add(V(Math.cos(a) * rr, (y + (top ? tip * 0.045 - 0.012 : 0)) * k, Math.sin(a) * rr));
      m.vert(p, V(Math.cos(a), y > 0.05 ? 0.35 : -0.3, Math.sin(a)).normalize(), grad(tone + (tip ? 0.08 : -0.12)), { kind: KIND.petal, sway: 0.13 });
    }
  }
  for (let j = 0; j < 2; j++) for (let i = 0; i < n; i++) {
    const a = base + j * (n + 1) + i;
    m.idx.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2);
  }
}

/** Round daisy, cupped tulip or a tall flower spike. Petals take the instance's colour. */
export function flower(v: number): THREE.BufferGeometry {
  const m = new Model();
  const stem = (x: number, z: number, h: number, lx: number, lz: number) => {
    const top = V(x + lx, h, z + lz);
    m.tube([V(x, -0.03, z), V(x + lx * 0.3, h * 0.5, z + lz * 0.3), top], [0.02, 0.018, 0.017], 4, (t) => grad(0.45 + 0.55 * t), { kind: KIND.stalk, swayAt: (t) => 0.13 * t * t });
    return top;
  };
  const petal = (at: THREE.Vector3, az: number, tilt: number, len: number, w: number, tone: number) => {
    const out = V(Math.cos(az) * Math.cos(tilt), Math.sin(tilt), Math.sin(az) * Math.cos(tilt));
    const side = V(-Math.sin(az), 0, Math.cos(az));
    const n = V().crossVectors(side, out).normalize();
    if (n.y < 0) n.negate();
    const d = { kind: KIND.petal, sway: 0.13 };
    const P = (t: number, s: number, up = 0) => at.clone().addScaledVector(out, t * len).addScaledVector(side, s * w).addScaledVector(n, up * len);
    const nn = n.clone().lerp(V(0, 1, 0), 0.4).normalize();
    const a = m.vert(P(0.05, 0), nn, grad(tone - 0.35), d);
    const b = m.vert(P(0.5, 0.5, 0.06), nn, grad(tone), d);
    const c = m.vert(P(0.5, -0.5, 0.06), nn, grad(tone), d);
    const e = m.vert(P(0.9, 0.34, 0.03), nn, grad(tone + 0.1), d);
    const f = m.vert(P(0.9, -0.34, 0.03), nn, grad(tone + 0.1), d);
    const g = m.vert(P(1.05, 0, 0), nn, grad(tone + 0.15), d);
    m.idx.push(a, c, b, b, c, e, e, c, f, e, f, g);
  };
  if (v === 0) {
    for (const [x, z, h, lx, lz, s] of [[0, 0, 0.36, 0.05, 0.04, 1], [0.14, 0.07, 0.25, 0.07, 0.03, 0.8], [-0.08, 0.14, 0.2, -0.05, 0.05, 0.72]] as const) {
      const top = stem(x, z, h, lx, lz);
      for (let i = 0; i < 6; i++) petal(top, i * 1.047 + x * 9, 0.22, 0.105 * s, 0.1 * s, 0.85);
      m.add(ico(0), place(top.clone().add(V(0, 0.012, 0)), [0, 0, 0], V(0.044 * s, 0.03 * s, 0.044 * s)), hex('#ffc93c'), { sway: 0.13 });
    }
  } else if (v === 1) {
    for (const [x, z, h, lx, lz, k] of [[0, 0, 0.38, 0.02, 0.02, 1], [0.13, -0.06, 0.29, 0.04, -0.02, 0.9], [-0.1, 0.08, 0.26, -0.03, 0.02, 0.84]] as const) {
      const top = stem(x, z, h, lx, lz);
      cup(m, top.clone().add(V(0, -0.012, 0)), k, x * 9);
      for (const s of [1, 4]) blade(m, V(x, 0, z), x * 20 + s, 0.22, 0.075, 1.5, 0.7, { kind: KIND.stalk, rows: 2, t0: 0.3, t1: 1, sway: 0.08 });
    }
  } else {
    const top = stem(0, 0, 0.3, 0.02, 0);
    for (let k = 0; k < 5; k++) {
      const r = 0.07 * (1 - k * 0.15);
      m.add(new THREE.SphereGeometry(1, 6, 4), place(top.clone().add(V(0.004 * k, -0.04 + k * 0.072, 0)), [0, k * 0.8, 0], V(r, 0.05, r)), (_, n) => grad(0.45 + 0.1 * k + 0.3 * n.y), { kind: KIND.petal, sway: 0.13 + k * 0.03 });
    }
    for (let i = 0; i < 3; i++) blade(m, V(0, 0, 0), i * 2.1, 0.2, 0.07, 0.9, 0.5, { kind: KIND.stalk, rows: 3, sway: 0.06 });
  }
  // Stems and leaves take the light like the grass round them, so heads never seem to float.
  for (let i = 0; i < m.count; i++) {
    if (m.dat[i * 4 + 2] !== KIND.stalk) continue;
    const n = V(m.nor[i * 3], m.nor[i * 3 + 1], m.nor[i * 3 + 2]).lerp(V(0, 1, 0), 0.8).normalize();
    m.nor.splice(i * 3, 3, n.x, n.y, n.z);
  }
  return m.build();
}

export function tallGrass(): THREE.BufferGeometry {
  const m = new Model();
  const rnd = mulberry32(17);
  for (let i = 0; i < 15; i++) blade(m, V((rnd() - 0.5) * 0.22, 0, (rnd() - 0.5) * 0.22), i * 2.4, 0.42 + rnd() * 0.24, 0.07, 1.7 + rnd() * 1.1, 0.75 + rnd() * 0.3, { kind: KIND.stalk, rows: 4, t0: 0.1, t1: 1, sway: 0.3, cup: 0.15 });
  return m.build();
}

export function fern(): THREE.BufferGeometry {
  const m = new Model();
  const rnd = mulberry32(23);
  const n = 9;
  for (let i = 0; i < n; i++) blade(m, V(0, 0.02, 0), (i / n) * 6.283 + rnd() * 0.3, 0.85 + rnd() * 0.25, 0.3, 1.05 + rnd() * 0.3, 0.85, { kind: KIND.tall, rows: 12, notch: 0.45, t0: 0.12, t1: 0.95, sway: 0.14, cup: 0.1 });
  return m.build();
}

/** Big glossy jungle leaves on stalks. */
export function bigLeaf(): THREE.BufferGeometry {
  const m = new Model();
  const rnd = mulberry32(29);
  for (let i = 0; i < 7; i++) {
    const az = i * 2.4 + rnd() * 0.4;
    const h = 0.55 + rnd() * 0.75;
    const out = V(Math.cos(az), 0, Math.sin(az));
    const top = out.clone().multiplyScalar(0.26 + 0.2 * rnd()).add(V(0, h, 0));
    m.tube([V(0, 0, 0), top.clone().multiplyScalar(0.55).add(V(0, 0.1, 0)), top], [0.035, 0.028, 0.02], 5, (t) => grad(0.3 + 0.3 * t), { kind: KIND.tall, swayAt: (t) => 0.06 * t });
    blade(m, top, az, 0.78 + rnd() * 0.2, 0.62, 0.35, 0.75, { kind: KIND.tall, rows: 7, t0: 0.3, t1: 0.95, sway: 0.08, cup: 0.16 });
  }
  return m.build();
}

/** Mushrooms with spotted caps; `big` ones are landmarks. */
export function mushrooms(big: boolean): THREE.BufferGeometry {
  const m = new Model();
  const one = (x: number, z: number, h: number, r: number, lean: number, c0: string, c1: string) => {
    const top = V(x + lean, h, z);
    m.tube([V(x, -0.1 * h, z), V(x + lean * 0.3, h * 0.45, z), top], [r * 0.34, r * 0.24, r * 0.22], big ? 12 : 7, (t) => hex('#e8c9b0').lerp(hex('#fff4de'), 0.2 + 0.8 * t), { aoAt: (t) => 0.65 + 0.35 * t - 0.45 * Math.max(0, t - 0.7) });
    const g = new THREE.SphereGeometry(1, big ? 24 : 10, big ? 10 : 5, 0, Math.PI * 2, 0, Math.PI * 0.56);
    const M = place(top.clone().add(V(0, -r * 0.05, 0)), [0, 0, -lean * 0.6], V(r, r * 0.72, r));
    m.add(g, M, (_, n) => hex(c0).lerp(hex(c1), THREE.MathUtils.clamp(0.15 + n.y * 0.75, 0, 1)), { ao: 1 });
    // Gills: a shallow cone underneath.
    const cone = new THREE.ConeGeometry(r * 0.97, r * 0.3, big ? 24 : 10, 1, true);
    cone.scale(1, -1, 1);
    m.add(cone, place(top.clone().add(V(0, -r * 0.1, 0)), [0, 0, -lean * 0.6]), hex('#ffe3c4'), { ao: 0.55 });
    const spots = big ? 9 : 4;
    for (let i = 0; i < spots; i++) {
      const a = i * 2.4;
      const e = i === 0 ? 0.1 : 0.45 + 0.42 * ((i * 0.37) % 1);
      const n = V(Math.sin(e) * Math.cos(a), Math.cos(e), Math.sin(e) * Math.sin(a));
      const at = V(n.x, n.y * 0.72, n.z).multiplyScalar(r * 0.985).applyEuler(new THREE.Euler(0, 0, -lean * 0.6)).add(top).add(V(0, -r * 0.05, 0));
      const s = r * (0.1 + 0.07 * ((i * 0.61) % 1));
      m.add(ico(1), new THREE.Matrix4().compose(at, new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), n), V(s, s * 0.35, s)), hex('#fff6e2'));
    }
  };
  if (big) {
    one(0, 0, 2.3, 1.25, 0.22, '#d8437a', '#ff8fa6');
    one(1.35, 0.55, 1.3, 0.78, -0.12, '#e0568a', '#ffa3b0');
    one(-1.0, 0.75, 0.85, 0.52, -0.1, '#e0568a', '#ffb0b4');
  } else {
    one(0, 0, 0.17, 0.11, 0.02, '#e2553f', '#ff9466');
    one(0.13, 0.05, 0.11, 0.075, -0.01, '#e2553f', '#ffa071');
    one(-0.07, 0.1, 0.08, 0.055, 0, '#e2553f', '#ffa071');
  }
  return m.build();
}

export function reeds(): THREE.BufferGeometry {
  const m = new Model();
  const rnd = mulberry32(41);
  for (let i = 0; i < 9; i++) blade(m, V((rnd() - 0.5) * 0.35, -0.2, (rnd() - 0.5) * 0.35), i * 2.4, 0.5 + rnd() * 0.25, 0.075, 2.4 + rnd() * 0.9, 0.8, { kind: KIND.stalk, rows: 4, sway: 0.16, t0: 0.05, t1: 0.9, cup: 0.15 });
  for (let i = 0; i < 4; i++) {
    const x = (rnd() - 0.5) * 0.36;
    const z = (rnd() - 0.5) * 0.36;
    const h = 1.05 + rnd() * 0.5;
    const l = (rnd() - 0.5) * 0.2;
    m.tube([V(x, -0.2, z), V(x + l * 0.4, h * 0.5, z), V(x + l, h, z)], [0.015, 0.014, 0.012], 4, (t) => grad(0.2 + 0.5 * t), { kind: KIND.stalk, swayAt: (t) => 0.16 * t * t });
    m.tube([V(x + l, h - 0.02, z), V(x + l * 1.03, h + 0.03, z), V(x + l * 1.08, h + 0.2, z), V(x + l * 1.1, h + 0.25, z)], [0.012, 0.045, 0.045, 0.012], 7, (t) => hex('#7a4630').lerp(hex('#b87a48'), t), { sway: 0.17 });
  }
  return m.build();
}
