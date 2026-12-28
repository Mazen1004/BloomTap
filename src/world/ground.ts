// The land: a 180 m height grid around the map plus a coarse ring out to the
// horizon. A shader paints sand with wind ripples, dry soil, grass, forest
// floor and wet mud, driven by a baked "field" texture of height and life.
import * as THREE from 'three';
import { TREE_PATCH, lifeAt, smoothstep, type Planted } from '../ecology';
import { sampleGround, heightAt, WELL } from '../terrain';
import { FIELD_GLSL, patchMaterial, shared } from './shaders';

export const FIELD_HALF = 90;

/** Baked height/life field shared by every shader that sits on the land. */
export class Field {
  readonly res: number;
  readonly heights: Float32Array;
  readonly life: Float32Array;
  /** Life just before the newest tree (same as `life` when nothing is growing). */
  readonly prevLife: Float32Array;
  readonly water: Uint8Array;
  readonly tex: THREE.DataTexture;
  readonly tex2: THREE.DataTexture;
  private half16: Uint16Array;
  private bytes: Uint8Array;

  constructor(segments: number) {
    this.res = segments + 1;
    const n = this.res * this.res;
    this.heights = new Float32Array(n);
    this.life = new Float32Array(n);
    this.prevLife = new Float32Array(n);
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
  }

  get step(): number {
    return (FIELD_HALF * 2) / (this.res - 1);
  }

  /**
   * Bake for progress `p`. `prevTrees`/`prevP` describe the world just before
   * the newest tree, so its life can spread out in the shader.
   */
  bake(p: number, trees: readonly Planted[], prevP: number, prevTrees: readonly Planted[]) {
    const res = this.res;
    const step = this.step;
    const buckets = bucketize(trees);
    const prevBuckets = prevTrees === trees ? buckets : bucketize(prevTrees);
    const toH = THREE.DataUtils.toHalfFloat;
    for (let j = 0; j < res; j++) {
      const z = -FIELD_HALF + j * step;
      for (let i = 0; i < res; i++) {
        const x = -FIELD_HALF + i * step;
        const k = j * res + i;
        const g = sampleGround(x, z, p);
        const near = nearby(buckets, x, z);
        let life = lifeAt(x, z, p, near);
        let prevLife = prevBuckets === buckets && prevP === p ? life : lifeAt(x, z, prevP, nearby(prevBuckets, x, z));
        const wet = g.water ? 1 : smoothstep(1.6, 0, g.shore);
        // Water and the well's stones grow nothing.
        const dw = Math.hypot(x - WELL.x, z - WELL.z);
        const plantable = g.water ? 0 : smoothstep(WELL.radius + 0.1, WELL.radius + 0.6, dw) * smoothstep(0.05, 0.5, g.shore);
        if (g.water) {
          life = 0;
          prevLife = 0;
        }
        this.heights[k] = g.height;
        this.life[k] = life;
        this.prevLife[k] = prevLife;
        this.water[k] = g.water;
        this.half16[k * 4] = toH(g.height);
        this.half16[k * 4 + 1] = toH(life);
        this.half16[k * 4 + 2] = toH(prevLife);
        this.half16[k * 4 + 3] = toH(plantable);
        this.bytes[k * 4] = Math.round(wet * 255);
        this.bytes[k * 4 + 1] = g.water ? 255 : 0;
        this.bytes[k * 4 + 2] = 0;
        this.bytes[k * 4 + 3] = 255;
      }
    }
    this.tex.needsUpdate = true;
    this.tex2.needsUpdate = true;
  }

  /** Bilinear lookup of a baked channel. */
  private lookup(arr: Float32Array, x: number, z: number): number {
    const fx = Math.min(this.res - 1.001, Math.max(0, (x + FIELD_HALF) / this.step));
    const fz = Math.min(this.res - 1.001, Math.max(0, (z + FIELD_HALF) / this.step));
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

  heightAt(x: number, z: number): number {
    if (Math.abs(x) >= FIELD_HALF || Math.abs(z) >= FIELD_HALF) return heightAt(x, z, shared.uProgress.value);
    return this.lookup(this.heights, x, z);
  }

  lifeAt(x: number, z: number, prev = false): number {
    if (Math.abs(x) >= FIELD_HALF || Math.abs(z) >= FIELD_HALF) return 0;
    return this.lookup(prev ? this.prevLife : this.life, x, z);
  }

  /** True if (x, z) is under the pool or the stream. */
  isWater(x: number, z: number): boolean {
    if (Math.abs(x) >= FIELD_HALF || Math.abs(z) >= FIELD_HALF) return false;
    const i = Math.round((x + FIELD_HALF) / this.step);
    const j = Math.round((z + FIELD_HALF) / this.step);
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

const GROUND_VERT_HEAD = /* glsl */ `varying vec3 vWPos;`;
const GROUND_FRAG_HEAD = /* glsl */ `
varying vec3 vWPos;
${FIELD_GLSL}
vec3 bt_lin(vec3 c) { return pow(c, vec3(2.2)); }
`;

// Paints the land. Colours are written in sRGB and converted.
const GROUND_PAINT = /* glsl */ `
vec2 xz = vWPos.xz;
vec4 F = sampleField(xz);
float life = F.y;
float wet = F.w;
float n1 = bt_fbm(xz * 0.23);
float n2 = bt_noise(xz * 1.9);
float n3 = bt_noise(xz * 7.0);
// Sand with wind ripples.
float ripFade = 1.0 - smoothstep(8.0, 30.0, length(vWPos - cameraPosition));
float ripPhase = dot(xz, vec2(0.83, 0.55)) * 11.0 + bt_noise(xz * 0.7) * 9.0;
float rip = sin(ripPhase);
vec3 sand = mix(vec3(0.86, 0.68, 0.45), vec3(0.93, 0.79, 0.56), n1);
sand *= 0.95 + 0.05 * rip * ripFade + 0.05 * (n3 - 0.5) + 0.06 * (bt_noise(xz * 0.05) - 0.5);
// Dry soil: pale, a little olive, so the edge of the meadow doesn't read as a brown ring.
vec3 soil = mix(vec3(0.72, 0.62, 0.45), vec3(0.62, 0.57, 0.40), n2) * (0.92 + 0.1 * n3);
vec3 grassC = mix(vec3(0.30, 0.40, 0.12), vec3(0.42, 0.50, 0.16), n1) * (0.85 + 0.25 * n2);
vec3 forest = mix(vec3(0.33, 0.26, 0.15), vec3(0.45, 0.36, 0.2), n3) * (0.8 + 0.3 * n2);
forest = mix(forest, vec3(0.30, 0.40, 0.14), smoothstep(0.35, 0.75, n1) * 0.8); // moss
vec3 mud = mix(vec3(0.36, 0.30, 0.21), vec3(0.42, 0.36, 0.25), n2);
float l = life + (n1 - 0.5) * 0.28;
float soilK = smoothstep(0.02, 0.22, l);
float grassK = smoothstep(0.24, 0.55, l + (n2 - 0.5) * 0.25);
// Young meadow: green only under the grass clumps, dry soil between them.
grassK *= meadowPatch(xz, life);
// Young grass is patchy in colour too: fresh green, olive and straw.
float bt_young = 1.0 - smoothstep(0.12, 0.65, uProgress);
grassC = mix(grassC, vec3(0.56, 0.54, 0.30) * (0.9 + 0.2 * n3), bt_young * smoothstep(0.35, 0.8, bt_noise(xz * 0.13 + 7.0)) * 0.6);
float forestK = smoothstep(0.62, 0.92, l) * smoothstep(0.35, 0.85, uProgress);
vec3 col = sand;
col = mix(col, soil, soilK * 0.85);
col = mix(col, grassC, grassK);
col = mix(col, forest, forestK);
col = mix(col, mud, wet * (1.0 - smoothstep(0.0, 1.0, forestK * 0.0)));
// Under water: darker, greener.
float under = smoothstep(uPoolLevel + 0.02, uPoolLevel - 0.25, vWPos.y) * step(0.5, wet);
col = mix(col, col * vec3(0.55, 0.62, 0.5), under);
diffuseColor.rgb *= bt_lin(col);
float bt_sandK = (1.0 - soilK * 0.85) * (1.0 - grassK) * (1.0 - wet);
float bt_wet = wet;
`;

const GROUND_NORMAL = /* glsl */ `
{
  // Wind ripples on bare sand.
  float g = cos(ripPhase) * 0.18 * bt_sandK * ripFade;
  vec3 dn = vec3(-0.83 * g, 0.0, -0.55 * g);
  dn += vec3(n3 - 0.5, 0.0, n2 - 0.5) * 0.12 * (1.0 - bt_sandK);
  normal = normalize(normal + (viewMatrix * vec4(dn, 0.0)).xyz);
}
`;

export function createGroundMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
  return patchMaterial(
    mat,
    {
      vertexHead: GROUND_VERT_HEAD,
      vertex: [['worldpos_vertex', '$&\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;']],
      fragmentHead: GROUND_FRAG_HEAD,
      fragment: [
        ['map_fragment', GROUND_PAINT],
        ['roughnessmap_fragment', '$&\nroughnessFactor = mix(roughnessFactor, 0.42, bt_wet);'],
        ['normal_fragment_maps', '$&\n' + GROUND_NORMAL],
      ],
    },
    'bt-ground',
  );
}

export class Ground {
  readonly near: THREE.Mesh;
  readonly far: THREE.Mesh;
  readonly material = createGroundMaterial();
  private farGeo: THREE.BufferGeometry;

  constructor(
    scene: THREE.Scene,
    private field: Field,
  ) {
    const seg = field.res - 1;
    const geo = new THREE.PlaneGeometry(FIELD_HALF * 2, FIELD_HALF * 2, seg, seg);
    geo.rotateX(-Math.PI / 2);
    this.near = new THREE.Mesh(geo, this.material);
    this.near.receiveShadow = true;
    this.near.frustumCulled = false;
    this.farGeo = buildFarRing();
    this.far = new THREE.Mesh(this.farGeo, this.material);
    this.far.receiveShadow = false;
    this.far.frustumCulled = false;
    scene.add(this.near, this.far);
  }

  /** Copy baked heights into the grid and re-shape the ring for progress `p`. */
  update(p: number) {
    const pos = this.near.geometry.attributes.position as THREE.BufferAttribute;
    const h = this.field.heights;
    for (let k = 0; k < pos.count; k++) pos.setY(k, h[k]);
    pos.needsUpdate = true;
    this.near.geometry.computeVertexNormals();
    const fp = this.farGeo.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < fp.count; k++) {
      const x = fp.getX(k);
      const z = fp.getZ(k);
      const inner = Math.max(Math.abs(x), Math.abs(z)) < FIELD_HALF;
      fp.setY(k, heightAt(x, z, p) - (inner ? 0.25 : 0));
    }
    fp.needsUpdate = true;
    this.farGeo.computeVertexNormals();
  }
}

/** Square rings from just inside the field's edge out to the horizon. */
function buildFarRing(): THREE.BufferGeometry {
  const rings = [86, 89.5, 93, 98, 105, 115, 130, 150, 180, 225, 290, 380, 520, 750, 1100, 1700, 2600];
  const perSide = 56;
  const perRing = perSide * 4;
  const verts: number[] = [];
  for (const h of rings) {
    for (let k = 0; k < perRing; k++) {
      const side = Math.floor(k / perSide);
      const t = (k % perSide) / perSide;
      const a = -h + 2 * h * t;
      const [x, z] = side === 0 ? [a, -h] : side === 1 ? [h, a] : side === 2 ? [-a, h] : [-h, -a];
      verts.push(x, 0, z);
    }
  }
  const idx: number[] = [];
  for (let r = 0; r < rings.length - 1; r++) {
    for (let k = 0; k < perRing; k++) {
      const a = r * perRing + k;
      const b = r * perRing + ((k + 1) % perRing);
      const c = (r + 1) * perRing + k;
      const d = (r + 1) * perRing + ((k + 1) % perRing);
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setIndex(idx);
  return g;
}
