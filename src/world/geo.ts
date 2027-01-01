// A small modelling kit for chunky, smooth-shaded shapes. Every model is one
// geometry with position, normal, aCol (colour) and aDat (ao, sway, kind,
// random), drawn by the shared toon material.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../logic';

export const KIND = { own: 0, leaf: 1, leaf2: 2, palm: 3, tall: 4, bloom: 5, trunk: 6, rock: 7, glow: 8, petal: 9, stalk: 10 } as const;

export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);

/** Colour of a vertex: a hex colour, or a number 0..1 along the palette gradient of its kind. */
export type Paint = THREE.Color | ((p: THREE.Vector3, n: THREE.Vector3) => THREE.Color);
export const hex = (h: string) => new THREE.Color(h);
/** Position along a palette gradient. */
export const grad = (t: number) => new THREE.Color(t, 0, 0);
/** Two colours blended over a height range. */
export function vertical(lo: string, hi: string, y0: number, y1: number): Paint {
  const a = hex(lo);
  const b = hex(hi);
  return (p) => a.clone().lerp(b, THREE.MathUtils.smoothstep(p.y, y0, y1));
}

export interface Dat {
  ao?: number | ((p: THREE.Vector3, n: THREE.Vector3) => number);
  sway?: number | ((p: THREE.Vector3) => number);
  kind?: number;
  rand?: number;
}

const val = (v: number | ((p: THREE.Vector3, n: THREE.Vector3) => number) | undefined, p: THREE.Vector3, n: THREE.Vector3, d: number) =>
  v === undefined ? d : typeof v === 'number' ? v : v(p, n);

export class Model {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  dat: number[] = [];
  idx: number[] = [];

  get count(): number {
    return this.pos.length / 3;
  }

  vert(p: THREE.Vector3, n: THREE.Vector3, c: Paint, d: Dat = {}): number {
    const color = typeof c === 'function' ? c(p, n) : c;
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.col.push(color.r, color.g, color.b);
    this.dat.push(val(d.ao, p, n, 1), val(d.sway, p, n, 0), d.kind ?? 0, d.rand ?? 0);
    return this.count - 1;
  }

  /** Any three.js geometry, placed by a matrix. */
  add(g: THREE.BufferGeometry, m: THREE.Matrix4, c: Paint, d: Dat = {}): this {
    const base = this.count;
    const nm = new THREE.Matrix3().getNormalMatrix(m);
    const p = V();
    const n = V();
    const gp = g.attributes.position;
    const gn = g.attributes.normal;
    for (let i = 0; i < gp.count; i++) {
      p.fromBufferAttribute(gp, i).applyMatrix4(m);
      n.fromBufferAttribute(gn, i).applyMatrix3(nm).normalize();
      this.vert(p, n, c, d);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.idx.push(base + g.index.getX(i));
    else for (let i = 0; i < gp.count; i++) this.idx.push(base + i);
    return this;
  }

  /** A box with soft, rounded edges. */
  box(size: [number, number, number], at: THREE.Vector3, rot: [number, number, number], c: Paint, d: Dat = {}, round = 0.25): this {
    const r = Math.min(...size) * round;
    const g = new RoundedBoxGeometry(size[0], size[1], size[2], 1, r);
    return this.add(g, place(at, rot), c, d);
  }

  cylinder(r0: number, r1: number, h: number, seg: number, at: THREE.Vector3, rot: [number, number, number], c: Paint, d: Dat = {}): this {
    return this.add(new THREE.CylinderGeometry(r1, r0, h, seg, 1), place(at, rot), c, d);
  }

  /** A tube through points with a radius at each. `along` paints by distance 0..1. */
  tube(pts: THREE.Vector3[], radii: number[], seg: number, c: (t: number, angle: number) => THREE.Color, d: Dat & { swayAt?: (t: number) => number; aoAt?: (t: number) => number } = {}, lobes?: (t: number, a: number) => number): this {
    const base = this.count;
    const n = pts.length;
    let side = V();
    let prevT = V();
    for (let i = 0; i < n; i++) {
      const T = V().subVectors(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]).normalize();
      if (i === 0) {
        side = V().crossVectors(Math.abs(T.y) > 0.9 ? V(1, 0, 0) : UP, T).normalize();
      } else {
        side.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(prevT, T)).normalize();
      }
      prevT = T;
      const bin = V().crossVectors(T, side);
      const t = i / (n - 1);
      const slope = (radii[Math.min(n - 1, i + 1)] - radii[Math.max(0, i - 1)]) / Math.max(1e-4, pts[Math.min(n - 1, i + 1)].distanceTo(pts[Math.max(0, i - 1)]));
      for (let k = 0; k <= seg; k++) {
        const a = (k / seg) * Math.PI * 2;
        const dir = V().addScaledVector(side, Math.cos(a)).addScaledVector(bin, Math.sin(a));
        const r = radii[i] * (lobes ? lobes(t, a) : 1);
        const p = V().copy(pts[i]).addScaledVector(dir, r);
        const nn = dir.clone().addScaledVector(T, -slope).normalize();
        this.vert(p, nn, c(t, a), {
          ...d,
          sway: d.swayAt ? d.swayAt(t) : d.sway,
          ao: d.aoAt ? d.aoAt(t) : d.ao,
        });
      }
    }
    for (let i = 0; i < n - 1; i++) {
      for (let k = 0; k < seg; k++) {
        const a = base + i * (seg + 1) + k;
        const b = a + seg + 1;
        this.idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
    return this;
  }

  /** Cap the end of a tube with a small dome-like fan. */
  cap(at: THREE.Vector3, dir: THREE.Vector3, r: number, seg: number, c: Paint, d: Dat = {}): this {
    const g = new THREE.SphereGeometry(r, seg, 3, 0, Math.PI * 2, 0, Math.PI / 2);
    const m = new THREE.Matrix4().compose(at, new THREE.Quaternion().setFromUnitVectors(UP, dir.clone().normalize()), V(1, 0.5, 1));
    return this.add(g, m, c, d);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('aCol', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aDat', new THREE.Float32BufferAttribute(this.dat, 4));
    g.setIndex(this.idx);
    return g;
  }

  get triangles(): number {
    return this.idx.length / 3;
  }
}

export function place(at: THREE.Vector3, rot: [number, number, number] = [0, 0, 0], scale: number | THREE.Vector3 = 1): THREE.Matrix4 {
  const s = typeof scale === 'number' ? V(scale, scale, scale) : scale;
  return new THREE.Matrix4().compose(at, new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), s);
}

// ---------------------------------------------------------------------------
// Blobs: lumpy spheres with smooth normals.

const icoCache = new Map<number, THREE.BufferGeometry>();
export function ico(detail: number): THREE.BufferGeometry {
  let g = icoCache.get(detail);
  if (!g) {
    const raw = new THREE.IcosahedronGeometry(1, detail);
    raw.deleteAttribute('uv');
    raw.deleteAttribute('normal');
    g = mergeVertices(raw, 1e-4);
    g.computeVertexNormals();
    icoCache.set(detail, g);
  }
  return g;
}

/** Smooth 3D wobble in about -1..1, cheap and deterministic. */
export function wobble(p: THREE.Vector3, f: number, seed: number): number {
  const s = seed * 1.7;
  return (
    (Math.sin(p.x * f + s) * Math.cos(p.y * f * 1.13 - s * 0.7) +
      Math.sin(p.y * f * 0.91 + s * 1.9) * Math.cos(p.z * f * 1.07 + s * 0.3) +
      Math.sin(p.z * f * 1.19 - s * 1.1) * Math.cos(p.x * f * 0.87 + s * 2.3)) /
    1.9
  );
}

export interface Puff {
  c: THREE.Vector3;
  r: THREE.Vector3;
}

/** How deep a point sits inside other puffs: 1 = in the open, lower in the creases between them. */
function openness(p: THREE.Vector3, puffs: readonly Puff[], self: number): number {
  let o = 1;
  for (let i = 0; i < puffs.length; i++) {
    if (i === self) continue;
    const q = puffs[i];
    const d = Math.hypot((p.x - q.c.x) / q.r.x, (p.y - q.c.y) / q.r.y, (p.z - q.c.z) / q.r.z);
    o = Math.min(o, THREE.MathUtils.smoothstep(d, 0.86, 1.32));
  }
  return o;
}

/** True when a point is buried inside another puff. */
function buried(p: THREE.Vector3, puffs: readonly Puff[], self: number, k = 0.94): boolean {
  return puffs.some((q, i) => i !== self && Math.hypot((p.x - q.c.x) / q.r.x, (p.y - q.c.y) / q.r.y, (p.z - q.c.z) / q.r.z) < k);
}

export interface CrownOptions {
  kind: number;
  seed: number;
  detail?: number;
  /** Leaves per square metre of crown surface (0 = smooth blobs only). */
  leaves?: number;
  leafSize?: number;
  /** Sway at the top of the crown. */
  sway?: number;
  /** Second kind sprinkled over the leaves (blossom), with its share. */
  accent?: { kind: number; share: number };
}

/**
 * A fluffy crown from overlapping puffs. Normals follow the puffs and the
 * crown as a whole, so light rolls over one soft mass; creases between puffs
 * are darker; a shell of big rounded leaves breaks up the outline.
 * Returns the body and the leaf shell separately, so only the body casts shadows.
 */
export function crown(body: Model, shell: Model | null, puffs: Puff[], o: CrownOptions): void {
  const rnd = mulberry32(o.seed * 7919 + 13);
  const box = new THREE.Box3();
  for (const q of puffs) {
    box.expandByPoint(q.c.clone().add(q.r));
    box.expandByPoint(q.c.clone().sub(q.r));
  }
  const mid = box.getCenter(V());
  const size = box.getSize(V()).multiplyScalar(0.5);
  const y0 = box.min.y;
  const yh = box.max.y - y0;
  const sway = o.sway ?? 0.1;
  // Light end of the gradient up top and on the sides that face out.
  const tone = (p: THREE.Vector3, n: THREE.Vector3, open: number) =>
    THREE.MathUtils.clamp(0.06 + 0.55 * ((p.y - y0) / yh) + 0.3 * (n.y * 0.5 + 0.5) - 0.3 * (1 - open), 0, 1);
  const normalAt = (p: THREE.Vector3, q: Puff) => {
    const n = V((p.x - q.c.x) / q.r.x ** 2, (p.y - q.c.y) / q.r.y ** 2, (p.z - q.c.z) / q.r.z ** 2).normalize();
    const m = V((p.x - mid.x) / size.x, (p.y - mid.y) / size.y + 0.15, (p.z - mid.z) / size.z).normalize();
    return n.lerp(m, 0.34).normalize();
  };
  const g = ico(o.detail ?? 3);
  const gp = g.attributes.position;
  puffs.forEach((q, qi) => {
    const keep: number[] = [];
    for (let i = 0; i < gp.count; i++) {
      const u = V().fromBufferAttribute(gp, i);
      const lump = 1 + 0.055 * wobble(u, 3.1, o.seed + qi) + 0.03 * wobble(u, 6.3, o.seed * 2 + qi);
      // Slightly flat underneath.
      const flat = u.y < 0 ? 1 - 0.22 * u.y * u.y : 1;
      const p = V(q.c.x + u.x * q.r.x * lump, q.c.y + u.y * q.r.y * lump * flat, q.c.z + u.z * q.r.z * lump);
      const n = normalAt(p, q);
      const open = openness(p, puffs, qi);
      keep.push(
        body.vert(p, n, grad(tone(p, n, open)), {
          kind: o.kind,
          ao: 0.45 + 0.55 * open * THREE.MathUtils.clamp(0.55 + 0.6 * ((p.y - y0) / yh), 0, 1),
          sway: sway * (0.3 + 0.7 * ((p.y - y0) / yh)),
          rand: 0.3,
        }),
      );
    }
    const ix = g.index!;
    for (let i = 0; i < ix.count; i += 3) {
      const tri = [keep[ix.getX(i)], keep[ix.getX(i + 1)], keep[ix.getX(i + 2)]];
      // Skip faces hidden inside another puff.
      if (tri.every((v) => buried(V(body.pos[v * 3], body.pos[v * 3 + 1], body.pos[v * 3 + 2]), puffs, qi, 0.9))) continue;
      body.idx.push(...tri);
    }
  });
  if (!shell || !o.leaves) return;
  const ls = o.leafSize ?? 0.42;
  puffs.forEach((q, qi) => {
    const area = 4 * Math.PI * ((q.r.x * q.r.y + q.r.y * q.r.z + q.r.x * q.r.z) / 3);
    const n = Math.round(area * o.leaves!);
    for (let i = 0; i < n; i++) {
      const y = 1 - ((i + 0.5) / n) * 1.85;
      const a = i * 2.39996 + rnd() * 0.7;
      const s = Math.sqrt(Math.max(0, 1 - y * y));
      const u = V(Math.cos(a) * s, y, Math.sin(a) * s);
      const p = V(q.c.x + u.x * q.r.x, q.c.y + u.y * q.r.y, q.c.z + u.z * q.r.z);
      if (buried(p, puffs, qi, 0.98)) continue;
      const nn = normalAt(p, q);
      const open = openness(p, puffs, qi);
      const accent = o.accent && rnd() < o.accent.share;
      leaf(shell, p, nn, ls * (0.75 + rnd() * 0.5), rnd, {
        kind: accent ? o.accent!.kind : o.kind,
        tone: accent ? 0.5 + rnd() * 0.5 : THREE.MathUtils.clamp(tone(p, nn, open) + 0.1 + (rnd() - 0.5) * 0.14, 0, 1),
        ao: 0.6 + 0.4 * open,
        sway: sway * (0.5 + 0.7 * ((p.y - y0) / yh)),
      });
    }
  });
}

/** One rounded, cupped leaf lying like a shingle on a surface with normal `n`. */
export function leaf(m: Model, p: THREE.Vector3, n: THREE.Vector3, size: number, rnd: () => number, o: { kind: number; tone: number; ao: number; sway: number; lift?: number }): void {
  // Points down and outward, turned a little at random.
  const down = V(0, -1, 0).addScaledVector(n, n.y).normalize();
  if (down.lengthSq() < 0.1) down.set(Math.cos(rnd() * 6.28), 0, Math.sin(rnd() * 6.28));
  const side = V().crossVectors(n, down).normalize();
  const turn = (rnd() - 0.5) * 1.9;
  const dir = down.clone().multiplyScalar(Math.cos(turn)).addScaledVector(side, Math.sin(turn));
  dir.addScaledVector(n, o.lift ?? 0.42 + rnd() * 0.35).normalize();
  const w = V().crossVectors(n, dir).normalize();
  const r = rnd();
  const at = (along: number, across: number, up: number) =>
    p.clone().addScaledVector(dir, along * size).addScaledVector(w, across * size).addScaledVector(n, up * size - 0.05 * size);
  const c = (t: number) => grad(THREE.MathUtils.clamp(o.tone + t, 0, 1));
  const d = { kind: o.kind, ao: o.ao, sway: o.sway, rand: r };
  const a = m.vert(at(-0.25, 0, 0), n, c(-0.12), d);
  const b = m.vert(at(0.15, 0.4, 0.05), n, c(0), d);
  const e = m.vert(at(0.15, -0.4, 0.05), n, c(0), d);
  const f = m.vert(at(0.55, 0.3, 0.06), n, c(0.05), d);
  const g = m.vert(at(0.55, -0.3, 0.06), n, c(0.05), d);
  const h = m.vert(at(0.85, 0, 0.0), n, c(0.1), d);
  m.idx.push(a, e, b, b, e, f, f, e, g, f, g, h);
}

/** A chunky rock: a lumpy blob with flattened facets, still smooth-shaded at the edges. */
export function rock(m: Model, at: THREE.Vector3, r: THREE.Vector3, seed: number, detail = 2, o: { flat?: number; rotY?: number } = {}): void {
  const g = ico(detail);
  const gp = g.attributes.position;
  const rnd = mulberry32(seed * 31 + 5);
  // Cut planes give it broad faces.
  const cuts = Array.from({ length: 9 }, () => ({
    n: V(rnd() * 2 - 1, rnd() * 1.6 - 0.6, rnd() * 2 - 1).normalize(),
    d: 0.66 + rnd() * 0.22,
  }));
  cuts.push({ n: V(0, 1, 0), d: o.flat ?? 0.72 });
  const rot = new THREE.Matrix4().makeRotationY(o.rotY ?? rnd() * 6.28);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < gp.count; i++) {
    const u = V().fromBufferAttribute(gp, i);
    for (const c of cuts) {
      const k = u.dot(c.n) - c.d;
      if (k > 0) u.addScaledVector(c.n, -k * 0.92);
    }
    u.multiplyScalar(1 + 0.03 * wobble(u, 4, seed));
    pts.push(u.set(u.x * r.x, u.y * r.y, u.z * r.z).applyMatrix4(rot).add(at));
  }
  const tmp = new THREE.BufferGeometry();
  tmp.setAttribute('position', new THREE.Float32BufferAttribute(pts.flatMap((p) => [p.x, p.y, p.z]), 3));
  tmp.setIndex(g.index);
  tmp.computeVertexNormals();
  const lo = at.y - r.y * 0.9;
  const hi = at.y + r.y * 0.75;
  m.add(tmp, new THREE.Matrix4(), (p, n) => grad(THREE.MathUtils.clamp(0.1 + 0.55 * ((p.y - lo) / (hi - lo)) + 0.3 * n.y + 0.06 * wobble(p, 1.3, seed), 0, 1)), {
    kind: KIND.rock,
    ao: (p) => THREE.MathUtils.clamp(0.5 + 0.7 * ((p.y - lo) / (hi - lo)), 0, 1),
  });
}
