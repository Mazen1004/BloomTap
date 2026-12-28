// Procedural plant geometries, built once: grass tufts, wildflowers, weeds,
// ferns, leafy shrubs, dry scrub, dead bushes, rocks. Solid geometry only
// (no alpha cards), with vertex colours.
import * as THREE from 'three';
import { mulberry32 } from '../logic';

class Builder {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  part: number[] = [];
  idx: number[] = [];

  vert(p: THREE.Vector3, n: THREE.Vector3, c: THREE.Color, part = 0): number {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.col.push(c.r, c.g, c.b);
    this.part.push(part);
    return this.pos.length / 3 - 1;
  }

  tri(a: number, b: number, c: number) {
    this.idx.push(a, b, c);
  }

  build(withPart = false): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (withPart) g.setAttribute('aPart', new THREE.Float32BufferAttribute(this.part, 1));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const lin = (hex: number) => new THREE.Color(hex);

/**
 * A curved, tapering strip (blade, leaf, frond) from `base` along `dir`,
 * bending by `droop`. Width profile w(t). Normal faces `side`.
 */
function strip(
  b: Builder,
  base: THREE.Vector3,
  dir: THREE.Vector3,
  side: THREE.Vector3,
  length: number,
  segs: number,
  width: (t: number) => number,
  droop: number,
  colBase: THREE.Color,
  colTip: THREE.Color,
  part = 0,
) {
  const up = v3(0, 1, 0);
  const normal = new THREE.Vector3().crossVectors(side, dir).normalize();
  let prevL = -1;
  let prevR = -1;
  const p = base.clone();
  const d = dir.clone().normalize();
  for (let s = 0; s <= segs; s++) {
    const t = s / segs;
    const w = width(t) * 0.5;
    const c = colBase.clone().lerp(colTip, t);
    const n = normal.clone().lerp(up, 0.35).normalize();
    if (s === segs && w < 1e-4) {
      const tip = b.vert(p, n, c, part);
      if (prevL >= 0) b.tri(prevL, prevR, tip);
      break;
    }
    const l = b.vert(p.clone().addScaledVector(side, -w), n, c, part);
    const r = b.vert(p.clone().addScaledVector(side, w), n, c, part);
    if (prevL >= 0) {
      b.tri(prevL, prevR, r);
      b.tri(prevL, r, l);
    }
    prevL = l;
    prevR = r;
    p.addScaledVector(d, length / segs);
    d.y -= droop / segs;
    d.normalize();
  }
}

/** Grass tuft, 1 m tall at its tallest blade (scaled per instance). */
export function grassTuft(blades: number, segs: number, seed: number, wide = 1): THREE.BufferGeometry {
  const b = new Builder();
  const rnd = mulberry32(seed);
  const dark = lin(0x2f4a14);
  const tip = lin(0xa9b85a);
  for (let i = 0; i < blades; i++) {
    const a = rnd() * Math.PI * 2;
    const lean = 0.15 + rnd() * 0.35;
    const h = 0.55 + rnd() * 0.45;
    const r = rnd() * 0.07 * wide;
    const base = v3(Math.cos(a) * r, 0, Math.sin(a) * r);
    const dir = v3(Math.cos(a) * lean, 1, Math.sin(a) * lean).normalize();
    const side = v3(-Math.sin(a), 0, Math.cos(a));
    const w = (0.035 + rnd() * 0.02) * wide;
    strip(b, base, dir, side, h, segs, (t) => w * (1 - t * 0.92), 0.25 + rnd() * 0.35, dark, tip.clone().offsetHSL((rnd() - 0.5) * 0.04, 0, (rnd() - 0.5) * 0.1));
  }
  return b.build();
}

/** Wildflower: thin stem and a flat five-petal head (aPart = 1 on the head). */
export function flower(seed: number): THREE.BufferGeometry {
  const b = new Builder();
  const rnd = mulberry32(seed);
  const stem = lin(0x3d5a1c);
  const h = 1;
  const lean = (rnd() - 0.5) * 0.2;
  strip(b, v3(), v3(lean, 1, 0), v3(0, 0, 1), h, 2, () => 0.012, 0, stem, stem);
  strip(b, v3(), v3(0, 1, lean), v3(1, 0, 0), h, 2, () => 0.012, 0, stem, stem);
  // Two leaves low on the stem.
  for (let i = 0; i < 2; i++) {
    const a = rnd() * Math.PI * 2;
    strip(b, v3(0, 0.15 + i * 0.15, 0), v3(Math.cos(a), 0.6, Math.sin(a)), v3(-Math.sin(a), 0, Math.cos(a)), 0.18, 2, (t) => 0.06 * Math.sin(Math.PI * Math.min(1, t * 1.1 + 0.05)), 0.4, stem, stem);
  }
  const top = v3(lean * h, h, 0);
  const white = lin(0xffffff);
  const centre = b.vert(top.clone().add(v3(0, 0.01, 0)), v3(0, 1, 0), lin(0xffe070), 2);
  const petals = 5;
  const ring: number[] = [];
  for (let k = 0; k < petals * 2; k++) {
    const a = (k / (petals * 2)) * Math.PI * 2;
    const r = k % 2 === 0 ? 0.075 : 0.03;
    // Petals cup upward so the head reads as a flower from the side, not a flat star.
    ring.push(b.vert(top.clone().add(v3(Math.cos(a) * r, k % 2 === 0 ? 0.045 : 0.012, Math.sin(a) * r)), v3(Math.cos(a) * 0.3, 1, Math.sin(a) * 0.3).normalize(), white, 1));
  }
  for (let k = 0; k < ring.length; k++) b.tri(centre, ring[(k + 1) % ring.length], ring[k]);
  return b.build(true);
}

/** Weeds: a rosette of broad leaves and a seed stalk or two. */
export function weed(seed: number): THREE.BufferGeometry {
  const b = new Builder();
  const rnd = mulberry32(seed);
  const leaf = lin(0x3f5d1b);
  const leafTip = lin(0x7f9640);
  const n = 6 + Math.floor(rnd() * 3);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rnd() * 0.4;
    const dir = v3(Math.cos(a), 0.55 + rnd() * 0.4, Math.sin(a));
    strip(b, v3(0, 0.01, 0), dir, v3(-Math.sin(a), 0, Math.cos(a)), 0.35 + rnd() * 0.2, 3, (t) => 0.13 * Math.sin(Math.PI * Math.min(1, t * 0.95 + 0.05)), 0.7, leaf, leafTip);
  }
  const stalks = 1 + Math.floor(rnd() * 2);
  for (let i = 0; i < stalks; i++) {
    const a = rnd() * Math.PI * 2;
    const dir = v3(Math.cos(a) * 0.15, 1, Math.sin(a) * 0.15);
    strip(b, v3(), dir, v3(-Math.sin(a), 0, Math.cos(a)), 0.9 + rnd() * 0.3, 3, (t) => (t > 0.7 ? 0.05 : 0.015), 0.1, lin(0x56632c), lin(0xb59e5c));
  }
  return b.build();
}

/** Fern: arching fronds of paired leaflets around a crown. ~1 m across. */
export function fern(seed: number, fronds = 11, pinnae = 9): THREE.BufferGeometry {
  const b = new Builder();
  const rnd = mulberry32(seed);
  const dark = lin(0x264c12);
  const light = lin(0x6e9a2c);
  for (let i = 0; i < fronds; i++) {
    const a = (i / fronds) * Math.PI * 2 + rnd() * 0.35;
    const rise = 0.9 + rnd() * 0.7;
    const len = 0.75 + rnd() * 0.35;
    const out = v3(Math.cos(a), 0, Math.sin(a));
    const side = v3(-Math.sin(a), 0, Math.cos(a));
    // Midrib as a polyline; leaflets along it.
    const p = v3();
    const d = out.clone().multiplyScalar(0.55).add(v3(0, rise, 0)).normalize();
    const steps = pinnae;
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const seg = len / steps;
      const next = p.clone().addScaledVector(d, seg);
      const pl = 0.2 * Math.sin(Math.PI * (0.15 + t * 0.85)) + 0.02;
      for (const sgn of [-1, 1]) {
        const ldir = side.clone().multiplyScalar(sgn).addScaledVector(d, 0.55).normalize();
        ldir.y -= 0.15;
        const lside = new THREE.Vector3().crossVectors(ldir, v3(0, 1, 0)).normalize();
        strip(b, p.clone().lerp(next, 0.5), ldir, lside, pl, 2, (tt) => 0.055 * (1 - tt * 0.8), 0.35, dark.clone().lerp(light, t * 0.5), light);
      }
      p.copy(next);
      d.y -= 0.32 / steps * (1.5 + rnd());
      d.normalize();
    }
    // A thin rib so fronds read from the side.
    strip(b, v3(), out.clone().multiplyScalar(0.4).add(v3(0, 1, 0)).normalize(), side, len * 0.35, 1, () => 0.012, 0.2, dark, dark);
  }
  return b.build();
}

/** Leafy shrub, ~1 m tall and wide (scaled per instance up to chest height). */
export function shrub(seed: number, leaves = 170): THREE.BufferGeometry {
  const b = new Builder();
  const rnd = mulberry32(seed);
  const stem = lin(0x4a3a26);
  // A few woody stems.
  for (let i = 0; i < 5; i++) {
    const a = rnd() * Math.PI * 2;
    strip(b, v3(), v3(Math.cos(a) * 0.4, 1, Math.sin(a) * 0.4), v3(-Math.sin(a), 0, Math.cos(a)), 0.6, 2, () => 0.03, 0, stem, stem);
  }
  const deep = lin(0x1f4410);
  const bright = lin(0x5f8f24);
  for (let i = 0; i < leaves; i++) {
    // On a squashed dome, more toward the outside.
    const u = rnd() * Math.PI * 2;
    const v = Math.acos(1 - rnd() * 1.15);
    const rr = 0.75 + rnd() * 0.25;
    const n = v3(Math.sin(v) * Math.cos(u), Math.cos(v), Math.sin(v) * Math.sin(u));
    const c = v3(n.x * 0.5 * rr, 0.5 + n.y * 0.5 * rr, n.z * 0.5 * rr);
    const along = new THREE.Vector3(rnd() - 0.5, rnd() - 0.3, rnd() - 0.5).normalize();
    const side = new THREE.Vector3().crossVectors(n, along).normalize();
    const dir = new THREE.Vector3().crossVectors(side, n).normalize();
    const len = 0.13 + rnd() * 0.07;
    const shade = 0.25 + 0.75 * (0.5 + 0.5 * n.y) * rr;
    const col = deep.clone().lerp(bright, shade * (0.7 + rnd() * 0.3));
    strip(b, c.addScaledVector(dir, -len * 0.5), dir, side, len, 2, (t) => 0.085 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.1)), 0.15, col, col.clone().offsetHSL(0, 0, 0.05));
  }
  return b.build();
}

/** Dry desert scrub: low tangle of twigs with a few grey-green leaves. ~0.6 m. */
export function scrub(seed: number, depth = 2): THREE.BufferGeometry {
  const b = new Builder();
  const rnd = mulberry32(seed);
  const twig = lin(0x9a8062);
  const leaf = lin(0x8e9467);
  const grow = (p: THREE.Vector3, d: THREE.Vector3, len: number, w: number, depth: number) => {
    const side = new THREE.Vector3().crossVectors(d, v3(0, 1, 0.3)).normalize();
    strip(b, p, d, side, len, 1, (t) => w * (1 - t * 0.6), 0, twig, twig);
    const end = p.clone().addScaledVector(d, len);
    if (depth === 0) {
      for (let k = 0; k < 3; k++) {
        const ld = new THREE.Vector3(rnd() - 0.5, rnd() * 0.6, rnd() - 0.5).normalize();
        strip(b, end, ld, new THREE.Vector3().crossVectors(ld, v3(0, 1, 0)).normalize(), 0.06, 1, (t) => 0.035 * (1 - t), 0, leaf, leaf);
      }
      return;
    }
    const kids = 2 + Math.floor(rnd() * 2);
    for (let k = 0; k < kids; k++) {
      const nd = d.clone().add(new THREE.Vector3(rnd() - 0.5, rnd() * 0.3, rnd() - 0.5).multiplyScalar(1.3)).normalize();
      if (nd.y < 0.1) nd.y = 0.1;
      grow(end, nd.normalize(), len * 0.7, w * 0.65, depth - 1);
    }
  };
  for (let i = 0; i < 5; i++) {
    const a = rnd() * Math.PI * 2;
    grow(v3(), v3(Math.cos(a) * 0.8, 0.6 + rnd() * 0.4, Math.sin(a) * 0.8).normalize(), depth < 2 ? 0.3 : 0.22, 0.025, depth);
  }
  return b.build();
}

/** Dead bush: bigger, bare, sun-bleached branches. ~1.2 m. */
export function deadBush(seed: number, depth = 3): THREE.BufferGeometry {
  const b = new Builder();
  const rnd = mulberry32(seed);
  const wood = lin(0x9c8a72);
  const dark = lin(0x5e4d3a);
  const grow = (p: THREE.Vector3, d: THREE.Vector3, len: number, w: number, depth: number) => {
    const side1 = new THREE.Vector3().crossVectors(d, v3(0.2, 1, 0.1)).normalize();
    const side2 = new THREE.Vector3().crossVectors(d, side1).normalize();
    strip(b, p, d, side1, len, 2, (t) => w * (1 - t * 0.5), -0.05, dark, wood);
    strip(b, p, d, side2, len, 2, (t) => w * (1 - t * 0.5), -0.05, dark, wood);
    if (depth === 0) return;
    const end = p.clone().addScaledVector(d, len);
    const kids = 2 + Math.floor(rnd() * 2);
    for (let k = 0; k < kids; k++) {
      const nd = d.clone().add(new THREE.Vector3(rnd() - 0.5, rnd() * 0.2, rnd() - 0.5).multiplyScalar(1.4)).normalize();
      grow(end, nd, len * (0.6 + rnd() * 0.2), w * 0.6, depth - 1);
    }
  };
  for (let i = 0; i < 4; i++) {
    const a = rnd() * Math.PI * 2;
    grow(v3(), v3(Math.cos(a) * 0.5, 1, Math.sin(a) * 0.5).normalize(), 0.45, 0.05, depth);
  }
  return b.build();
}

/** A weathered rock, ~1 m across, flat-bottomed. */
export function rock(seed: number, detail = 2): THREE.BufferGeometry {
  const rnd = mulberry32(seed);
  const g = new THREE.IcosahedronGeometry(0.5, detail);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const sx = 0.8 + rnd() * 0.6;
  const sy = 0.45 + rnd() * 0.35;
  const sz = 0.8 + rnd() * 0.5;
  const bumps = [0, 1, 2, 3].map(() => new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize());
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const dirn = v.clone().normalize();
    let k = 1;
    for (const bump of bumps) k += Math.max(0, dirn.dot(bump)) ** 3 * 0.25 - 0.06;
    v.multiplyScalar(k);
    v.set(v.x * sx, v.y * sy, v.z * sz);
    if (v.y < -0.05) v.y = -0.05 + (v.y + 0.05) * 0.2;
    pos.setXYZ(i, v.x, v.y + 0.08, v.z);
  }
  const ng = g.index ? g.toNonIndexed() : g;
  ng.computeVertexNormals();
  // Faceted, with darker undersides.
  const cols: number[] = [];
  const np = ng.attributes.position as THREE.BufferAttribute;
  const base = new THREE.Color(0xb39470);
  for (let i = 0; i < np.count; i++) {
    const y = np.getY(i);
    const c = base.clone().multiplyScalar(0.6 + 0.4 * THREE.MathUtils.clamp(y * 2 + 0.3, 0, 1));
    c.offsetHSL(0, 0, (rnd() - 0.5) * 0.05);
    cols.push(c.r, c.g, c.b);
  }
  ng.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  return ng;
}

/** Merge geometries (same attributes) into one. */
export function merge(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const out = new Builder();
  for (const g of geos) {
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const c = g.attributes.color;
    const pa = g.attributes.aPart;
    const off = out.pos.length / 3;
    for (let i = 0; i < p.count; i++) {
      out.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      out.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      if (c) out.col.push(c.getX(i), c.getY(i), c.getZ(i));
      else out.col.push(1, 1, 1);
      out.part.push(pa ? pa.getX(i) : 0);
    }
    const idx = g.index;
    if (idx) for (let i = 0; i < idx.count; i++) out.idx.push(idx.getX(i) + off);
    else for (let i = 0; i < p.count; i++) out.idx.push(i + off);
  }
  return out.build(geos.some((g) => !!g.attributes.aPart));
}
