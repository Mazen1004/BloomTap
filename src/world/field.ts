// The baked field: height, life, water, path and contact shade over the
// 180 m square around the map, in two textures every shader on the land reads.
import * as THREE from 'three';
import { TREE_PATCH, lifeAt, smoothstep, type Planted } from '../ecology';
import { CAMP, FIRE, SIGN, WELL, pathDistance } from '../layout';
import { nearestOnStream } from '../logic';
import { heightAt, sampleGround, type StreamNear } from '../terrain';
import { BRIDGE } from './props';
import { shared } from './toon';

export const FIELD_HALF = 90;

// The grid is packed about twice as tightly around the pool as its average, and
// loosely at the rim, so shores and steps are smooth where the player is.
// `fieldUV` in toon.ts does the same mapping.
const PACK = 2;
const SPAN = FIELD_HALF / Math.sinh(PACK);
/** World coordinate of grid line `t` (0..1 across the field). */
const unpack = (t: number) => SPAN * Math.sinh(PACK * (2 * t - 1));
/** Grid position 0..1 of a world coordinate. */
const pack = (w: number) => 0.5 + Math.asinh(w / SPAN) / (2 * PACK);

/** Something that stands on the land and darkens the ground at its foot. */
export interface Occluder {
  x: number;
  z: number;
  /** Radius of the soft contact shade. */
  r: number;
  /** 0..1 */
  strength: number;
}

const CLEARINGS = [
  { x: WELL.x, z: WELL.z, r: WELL.radius + 0.15 },
  { x: SIGN.x, z: SIGN.z, r: 0.35 },
  { x: CAMP.x, z: CAMP.z, r: 1.9 },
  { x: FIRE.x, z: FIRE.z, r: 1.3 },
  ...[-1.1, -0.7, 0, 0.7, 1.1].map((t) => ({ x: BRIDGE.x + BRIDGE.dx * BRIDGE.half * t, z: BRIDGE.z + BRIDGE.dz * BRIDGE.half * t, r: BRIDGE.width + 0.3 })),
];

export class Field {
  readonly res: number;
  readonly heights: Float32Array;
  readonly life: Float32Array;
  /** Life just before the newest tree (same as `life` when nothing is growing). */
  readonly prevLife: Float32Array;
  readonly plantable: Float32Array;
  readonly water: Uint8Array;
  readonly tex: THREE.DataTexture;
  readonly tex2: THREE.DataTexture;
  private half16: Uint16Array;
  private bytes: Uint8Array;
  /** Things that never move: nearest stream point and distance to the path, per cell. */
  private near: StreamNear[] = [];
  private path: Float32Array;
  /** World coordinate of each grid line, the same along x and z. */
  readonly lines: Float32Array;

  constructor(segments: number) {
    this.res = segments + 1;
    this.lines = Float32Array.from({ length: this.res }, (_, i) => unpack(i / segments));
    const n = this.res * this.res;
    this.heights = new Float32Array(n);
    this.life = new Float32Array(n);
    this.prevLife = new Float32Array(n);
    this.plantable = new Float32Array(n);
    this.path = new Float32Array(n);
    this.water = new Uint8Array(n);
    this.half16 = new Uint16Array(n * 4);
    this.bytes = new Uint8Array(n * 4);
    this.tex = new THREE.DataTexture(this.half16, this.res, this.res, THREE.RGBAFormat, THREE.HalfFloatType);
    this.tex2 = new THREE.DataTexture(this.bytes, this.res, this.res, THREE.RGBAFormat, THREE.UnsignedByteType);
    for (const t of [this.tex, this.tex2]) {
      t.magFilter = THREE.LinearFilter;
      t.minFilter = THREE.LinearFilter;
      t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
      t.generateMipmaps = false;
      t.flipY = false;
    }
    shared.uField.value = this.tex;
    shared.uField2.value = this.tex2;
    shared.uFieldHalf.value = FIELD_HALF;
    shared.uFieldRes.value = this.res;
    for (let j = 0; j < this.res; j++) {
      for (let i = 0; i < this.res; i++) {
        const x = this.lines[i];
        const z = this.lines[j];
        this.near.push(nearestOnStream(x, z));
        this.path[j * this.res + i] = Math.abs(x) < 26 && Math.abs(z) < 30 ? pathDistance(x, z) : 99;
      }
    }
  }

  /**
   * Bake for progress `p`. `prevTrees`/`prevP` describe the world just before
   * the newest tree, so its life can spread out in the shader.
   */
  bake(p: number, trees: readonly Planted[], prevP: number, prevTrees: readonly Planted[], occluders: readonly Occluder[]) {
    const res = this.res;
    const lines = this.lines;
    const buckets = bucketize(trees);
    const prevBuckets = prevTrees === trees ? buckets : bucketize(prevTrees);
    const toH = THREE.DataUtils.toHalfFloat;
    for (let j = 0; j < res; j++) {
      const z = lines[j];
      for (let i = 0; i < res; i++) {
        const x = lines[i];
        const k = j * res + i;
        const g = sampleGround(x, z, p, this.near[k]);
        let life = lifeAt(x, z, p, nearby(buckets, x, z));
        let prevLife = prevBuckets === buckets && prevP === p ? life : lifeAt(x, z, prevP, nearby(prevBuckets, x, z));
        const wet = g.water ? 1 : smoothstep(1.5, 0, g.shore);
        const path = smoothstep(1.25, 0.7, this.path[k]);
        let plantable = (g.water ? 0 : smoothstep(0.05, 0.4, g.shore)) * (1 - smoothstep(0.25, 0.75, path));
        for (const c of CLEARINGS) {
          if (Math.abs(x - c.x) < 4 && Math.abs(z - c.z) < 4) plantable *= smoothstep(c.r, c.r + 0.5, Math.hypot(x - c.x, z - c.z));
        }
        if (g.water) life = prevLife = 0;
        this.heights[k] = g.height;
        this.life[k] = life;
        this.prevLife[k] = prevLife;
        this.water[k] = g.water;
        this.plantable[k] = plantable;
        this.half16[k * 4] = toH(g.height);
        this.half16[k * 4 + 1] = toH(life);
        this.half16[k * 4 + 2] = toH(prevLife);
        this.half16[k * 4 + 3] = toH(plantable);
        this.bytes[k * 4] = Math.round(wet * 255);
        this.bytes[k * 4 + 1] = g.water ? 255 : 0;
        this.bytes[k * 4 + 2] = 0;
        this.bytes[k * 4 + 3] = Math.round(path * 255);
      }
    }
    // Nothing roots on the cliff face.
    for (let j = 1; j < res - 1; j++) {
      for (let i = 1; i < res - 1; i++) {
        const k = j * res + i;
        const slope = Math.hypot((this.heights[k + 1] - this.heights[k - 1]) / (lines[i + 1] - lines[i - 1]), (this.heights[k + res] - this.heights[k - res]) / (lines[j + 1] - lines[j - 1]));
        if (slope < 1) continue;
        this.plantable[k] *= 1 - smoothstep(1, 1.5, slope);
        this.half16[k * 4 + 3] = toH(this.plantable[k]);
      }
    }
    for (const o of occluders) this.stamp(o);
    this.tex.needsUpdate = true;
    this.tex2.needsUpdate = true;
  }

  /** Soft contact shade around something's foot. */
  private stamp(o: Occluder) {
    const [i0, i1] = this.span(o.x, o.r);
    const [j0, j1] = this.span(o.z, o.r);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(this.lines[i] - o.x, this.lines[j] - o.z);
        const k = (j * this.res + i) * 4 + 2;
        const v = o.strength * smoothstep(o.r, o.r * 0.1, d);
        this.bytes[k] = Math.round(255 * (1 - (1 - this.bytes[k] / 255) * (1 - v)));
      }
    }
  }

  /** Grid position of a world coordinate, in cells. */
  private cell(w: number): number {
    return Math.min(this.res - 1.001, Math.max(0, pack(w) * (this.res - 1)));
  }

  /** First and last grid line within `r` of a world coordinate. */
  private span(w: number, r: number): [number, number] {
    return [Math.floor(this.cell(w - r)), Math.ceil(this.cell(w + r))];
  }

  /** Bilinear lookup of a baked channel. */
  private lookup(arr: Float32Array, x: number, z: number): number {
    const fx = this.cell(x);
    const fz = this.cell(z);
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    const r = this.res;
    const a = arr[j * r + i];
    const b = arr[j * r + i + 1];
    const c = arr[(j + 1) * r + i];
    const d = arr[(j + 1) * r + i + 1];
    return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
  }

  inside(x: number, z: number): boolean {
    return Math.abs(x) < FIELD_HALF && Math.abs(z) < FIELD_HALF;
  }

  heightAt(x: number, z: number): number {
    return this.inside(x, z) ? this.lookup(this.heights, x, z) : heightAt(x, z, shared.uProgress.value);
  }

  /** `prev` asks for the life just before the newest tree. */
  lifeAt(x: number, z: number, prev = false): number {
    return this.inside(x, z) ? this.lookup(prev ? this.prevLife : this.life, x, z) : 0;
  }

  plantableAt(x: number, z: number): number {
    return this.inside(x, z) ? this.lookup(this.plantable, x, z) : 1;
  }

  /** Steepness of the land, 0 flat .. 1 and up. */
  slopeAt(x: number, z: number): number {
    const e = 0.6;
    return Math.hypot(this.heightAt(x + e, z) - this.heightAt(x - e, z), this.heightAt(x, z + e) - this.heightAt(x, z - e)) / (2 * e);
  }

  /** True if (x, z) is under the pool or the stream. */
  isWater(x: number, z: number): boolean {
    if (!this.inside(x, z)) return false;
    const i = Math.round(this.cell(x));
    const j = Math.round(this.cell(z));
    return this.water[j * this.res + i] === 1;
  }
}

const BUCKET = 10;
type Buckets = Map<number, Planted[]>;
function bucketize(trees: readonly Planted[]): Buckets {
  const m: Buckets = new Map();
  for (const t of trees) {
    const key = Math.floor(t.x / BUCKET) * 1000 + Math.floor(t.z / BUCKET);
    let list = m.get(key);
    if (!list) m.set(key, (list = []));
    list.push(t);
  }
  return m;
}
const scratch: Planted[] = [];
function nearby(b: Buckets, x: number, z: number): Planted[] {
  scratch.length = 0;
  const reach = Math.ceil(TREE_PATCH / BUCKET);
  const bx = Math.floor(x / BUCKET);
  const bz = Math.floor(z / BUCKET);
  for (let i = -reach; i <= reach; i++) {
    for (let j = -reach; j <= reach; j++) {
      const list = b.get((bx + i) * 1000 + bz + j);
      if (list) for (const t of list) scratch.push(t);
    }
  }
  return scratch;
}
