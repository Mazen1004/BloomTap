// Trees: procedural palms (fronds as real geometry: a midrib with ~30
// leaflets per side), and broadleaf and tall canopy trees from ez-tree.
// Two variants of each kind are built once and drawn instanced, with a
// lighter far model; far trees cast no shadow. The newest tree springs up.
import * as THREE from 'three';
import { Tree } from '@dgreenheck/ez-tree';
import { STREAM_CLEARANCE, mulberry32, nearestOnStream, treePlacement, WORLD_HALF, waterRadius, type TreeKind, type TreePlacement } from '../logic';
import { smoothstep } from '../ecology';
import type { TierSettings } from '../quality';
import { barkTextures, leafTexture, type BarkKind, type LeafKind } from './ezTreeTextures';
import { palmBarkTexture } from './textures';
import { FIELD_GLSL, TRANSLUCENCY_GLSL, patchMaterial, translucencyHead } from './shaders';
import type { FrameContext, StateContext, System } from './World';

interface Model {
  parts: { geo: THREE.BufferGeometry; mat: THREE.Material; leaf: boolean }[];
}

interface ModelPair {
  near: Model;
  far: Model;
  /** Rough trunk radius at the base for a scale of 1. */
  trunk: number;
}

export interface TreeInstance {
  x: number;
  y: number;
  z: number;
  scale: number;
  rot: number;
  hue: number;
  kind: TreeKind;
  variant: number;
  /** Index into the month's planted trees, or -1 for wild ones. */
  index: number;
  /** Never use the near model (horizon and high canopy trees). */
  farOnly?: boolean;
  /** Stands on the walkable map (for collisions). */
  solid?: boolean;
}

// ---------------------------------------------------------------------------
// Materials

const SWAY_HEAD = /* glsl */ `
uniform float uSwayAmt;
${FIELD_GLSL}
`;

/** Gentle sway that grows with height above the base. */
const SWAY = /* glsl */ `
vec3 transformed = vec3(position);
#ifdef USE_INSTANCING
{
  vec2 ixz = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
  float g = windGust(ixz);
  float h = max(0.0, position.y);
  float ph = uTime * 0.9 + ixz.x * 0.11 + ixz.y * 0.07;
  vec2 sway = uWindDir * (sin(ph) * 0.5 + g * 0.8) + vec2(sin(ph * 2.3 + position.x), cos(ph * 1.9 + position.z)) * 0.25;
  transformed.xz += sway * uSwayAmt * h * h * 0.004;
  // Leaf flutter.
  transformed += vec3(sin(uTime * 5.0 + position.x * 3.0 + position.y), sin(uTime * 4.0 + position.z * 3.0), cos(uTime * 5.3 + position.y * 2.0)) * uSwayAmt * 0.012 * h * 0.1;
}
#endif
`;

/** Leaf cards: undo premultiplied alpha, and keep far crowns from thinning out as mipmaps blur the alpha. */
const LEAF_MAP = /* glsl */ `
$&
#ifdef USE_MAP
// Un-premultiply, but not on the faint fringe (it would amplify noise into speckles).
diffuseColor.rgb = min(diffuseColor.rgb / max(sampledDiffuseColor.a, 0.6), vec3(1.0));
// The images' cut-out edges carry a white halo: pull anything brighter than leaf back to leaf.
{
  float bt_lum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
  float bt_leaf = 0.16 * dot(diffuse, vec3(0.3, 0.59, 0.11));
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * 0.16, smoothstep(bt_leaf * 1.3, bt_leaf * 2.2, bt_lum));
}
{
  vec2 bt_d = fwidth(vMapUv) * 1024.0;
  float bt_lod = max(0.0, log2(max(bt_d.x, bt_d.y)));
  diffuseColor.a = min(1.0, diffuseColor.a * (1.0 + bt_lod * 0.28));
}
#endif
`;

function swayed<T extends THREE.Material>(m: T, key: string, sway: number, transl: number, leafCard = false): T {
  return patchMaterial(
    m,
    {
      vertexHead: SWAY_HEAD,
      vertex: [['begin_vertex', SWAY]],
      fragmentHead: translucencyHead(transl),
      fragment: [
        ...(transl > 0 ? ([['lights_fragment_begin', '$&\n' + TRANSLUCENCY_GLSL]] as [string, string][]) : []),
        ...(leafCard
          ? ([
              ['map_fragment', LEAF_MAP],
              // Light scattered through the crown keeps shaded leaves from going black.
              ['lights_fragment_end', '$&\nreflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.07, 0.09, 0.06);'],
            ] as [string, string][])
          : []),
      ],
      uniforms: { uSwayAmt: { value: sway } },
    },
    key,
  );
}

// ---------------------------------------------------------------------------
// Palms

class B {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  uv: number[] = [];
  idx: number[] = [];
  v(p: THREE.Vector3, n: THREE.Vector3, c: THREE.Color, u = 0, w = 0) {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.col.push(c.r, c.g, c.b);
    this.uv.push(u, w);
    return this.pos.length / 3 - 1;
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

function palmGeometry(seed: number, far: boolean): { trunk: THREE.BufferGeometry; fronds: THREE.BufferGeometry; top: THREE.Vector3 } {
  const rnd = mulberry32(seed);
  const H = 7 + rnd() * 1.5;
  const lean = 0.12 + rnd() * 0.12;
  const bendDir = rnd() * Math.PI * 2;
  const centre = (t: number) =>
    new THREE.Vector3(Math.cos(bendDir) * lean * H * t ** 1.6 + Math.sin(t * 5) * 0.06, H * t, Math.sin(bendDir) * lean * H * t ** 1.6);
  // Trunk: a tube with leaf-scar rings.
  const tb = new B();
  const radial = far ? 6 : 12;
  const rows = far ? 10 : 48;
  const white = new THREE.Color(1, 1, 1);
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    const c = centre(t);
    const tangent = centre(Math.min(1, t + 0.01)).sub(centre(Math.max(0, t - 0.01))).normalize();
    const side = new THREE.Vector3(0, 0, 1).cross(tangent).normalize();
    const side2 = tangent.clone().cross(side).normalize();
    const rings = far ? 0 : Math.max(0, Math.sin(t * H * 2 * Math.PI * 2.6)) ** 6 * 0.018;
    const r = 0.2 * (1 - 0.3 * t) + 0.16 * (1 - t) ** 6 + rings;
    for (let k = 0; k <= radial; k++) {
      const a = (k / radial) * Math.PI * 2;
      const n = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(side2, Math.sin(a));
      tb.v(c.clone().addScaledVector(n, r), n, white, k / radial, t * H * 0.55);
    }
  }
  for (let i = 0; i < rows; i++) {
    for (let k = 0; k < radial; k++) {
      const a = i * (radial + 1) + k;
      const b = a + radial + 1;
      tb.idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const top = centre(1);

  // Fronds.
  const fb = new B();
  const nFronds = far ? 9 : 15;
  const perSide = far ? 11 : 30;
  const golden = Math.PI * (3 - Math.sqrt(5));
  const deep = new THREE.Color(0x24461a);
  const mid = new THREE.Color(0x3f6a22);
  const pale = new THREE.Color(0x8f9a3c);
  const brown = new THREE.Color(0x6e5631);
  for (let f = 0; f < nFronds; f++) {
    const dead = !far && f >= nFronds - 2;
    const a = f * golden * 2 + rnd() * 0.3;
    const elev = dead ? -1.1 + rnd() * 0.3 : -0.25 + (f / nFronds) * 1.1 + rnd() * 0.25;
    const len = dead ? 2.2 : 3.1 + rnd() * 1.2;
    const dir = new THREE.Vector3(Math.cos(a) * Math.cos(elev), Math.sin(elev), Math.sin(a) * Math.cos(elev));
    const droop = dead ? 0.1 : 0.9 + rnd() * 0.5;
    const steps = far ? 6 : 14;
    const p = top.clone();
    const d = dir.clone();
    const ribL: THREE.Vector3[] = [];
    const dirs: THREE.Vector3[] = [];
    for (let s = 0; s <= steps; s++) {
      ribL.push(p.clone());
      dirs.push(d.clone());
      p.addScaledVector(d, len / steps);
      d.y -= (droop / steps) * 1.6;
      d.normalize();
    }
    const tint = (c: THREE.Color) => (dead ? brown.clone().lerp(c, 0.15) : c);
    // Midrib.
    for (let s = 0; s < steps; s++) {
      const s0 = ribL[s];
      const s1 = ribL[s + 1];
      const side = new THREE.Vector3(0, 1, 0).cross(dirs[s]).normalize();
      const w = 0.045 * (1 - s / steps) + 0.01;
      const n = new THREE.Vector3().crossVectors(dirs[s], side).normalize();
      const c0 = tint(pale);
      const i0 = fb.v(s0.clone().addScaledVector(side, -w), n, c0);
      const i1 = fb.v(s0.clone().addScaledVector(side, w), n, c0);
      const i2 = fb.v(s1.clone().addScaledVector(side, -w * 0.8), n, c0);
      const i3 = fb.v(s1.clone().addScaledVector(side, w * 0.8), n, c0);
      fb.idx.push(i0, i2, i1, i1, i2, i3);
    }
    // Leaflets along the rib, each side angled down into a shallow V.
    for (let l = 0; l < perSide; l++) {
      const t = 0.12 + (l / perSide) * 0.86;
      const fi = t * steps;
      const si = Math.min(steps - 1, Math.floor(fi));
      const base = ribL[si].clone().lerp(ribL[si + 1], fi - si);
      const rd = dirs[si];
      const side = new THREE.Vector3(0, 1, 0).cross(rd).normalize();
      const L = (dead ? 0.5 : 0.95) * Math.sin(Math.PI * Math.min(1, t * 1.05)) ** 0.7 + 0.12;
      const width = far ? 0.13 : 0.07;
      for (const sgn of [-1, 1]) {
        const ld = side
          .clone()
          .multiplyScalar(sgn)
          .addScaledVector(rd, 0.55)
          .add(new THREE.Vector3(0, dead ? -0.8 : -0.32 - rnd() * 0.25, 0))
          .normalize();
        const lsegs = far ? 1 : 3;
        const up = new THREE.Vector3(0, 1, 0);
        const lside = new THREE.Vector3().crossVectors(ld, up).normalize();
        const n = new THREE.Vector3().crossVectors(lside, ld).normalize();
        if (n.y < 0) n.negate();
        const nn = n.clone().lerp(up, 0.4).normalize();
        const q = base.clone();
        const dd = ld.clone();
        let pl = -1;
        let pr = -1;
        const cBase = tint(mid.clone().lerp(deep, rnd() * 0.6));
        const cTip = tint(pale.clone().lerp(mid, 0.4 + rnd() * 0.4));
        for (let s = 0; s <= lsegs; s++) {
          const tt = s / lsegs;
          const w = width * (1 - tt * 0.85) * 0.5;
          const c = cBase.clone().lerp(cTip, tt);
          if (s === lsegs) {
            const tip = fb.v(q.clone(), nn, c);
            if (pl >= 0) fb.idx.push(pl, pr, tip);
            break;
          }
          const li = fb.v(q.clone().addScaledVector(lside, -w), nn, c);
          const ri = fb.v(q.clone().addScaledVector(lside, w), nn, c);
          if (pl >= 0) fb.idx.push(pl, pr, ri, pl, ri, li);
          pl = li;
          pr = ri;
          q.addScaledVector(dd, L / lsegs);
          dd.y -= 0.22;
          dd.normalize();
        }
      }
    }
  }
  // Coconuts.
  if (!far) {
    const nut = new THREE.IcosahedronGeometry(0.11, 1);
    const np = nut.attributes.position as THREE.BufferAttribute;
    const nutCol = new THREE.Color(0x5b4a22);
    for (let k = 0; k < 5; k++) {
      const a = rnd() * Math.PI * 2;
      const off = new THREE.Vector3(Math.cos(a) * 0.2, -0.22 - rnd() * 0.12, Math.sin(a) * 0.2).add(top);
      const start = fb.pos.length / 3;
      for (let i = 0; i < np.count; i++) {
        const v = new THREE.Vector3().fromBufferAttribute(np, i);
        fb.v(v.clone().add(off), v.clone().normalize(), nutCol);
      }
      for (let i = 0; i < np.count; i++) fb.idx.push(start + i);
    }
  }
  return { trunk: tb.build(), fronds: fb.build(), top };
}

// ---------------------------------------------------------------------------
// ez-tree models

interface EzSpec {
  preset: string;
  height: number;
  bark: BarkKind;
  leaves: LeafKind;
  /** Option overrides, applied after the preset. */
  tweak?: (o: Tree['options']) => void;
  tint: number;
}

const EZ: Record<'broadleaf' | 'tall', EzSpec[]> = {
  broadleaf: [
    { preset: 'Oak Medium', height: 10.5, bark: 'oak', leaves: 'oak', tint: 0x9fbf6a, tweak: (o) => ((o.leaves.count = 16), (o.leaves.size = 2.8)) },
    { preset: 'Ash Medium', height: 9.5, bark: 'oak', leaves: 'ash', tint: 0x9fbe63 },
  ],
  tall: [
    { preset: 'Ash Large', height: 19, bark: 'oak', leaves: 'ash', tint: 0x93b55c },
    { preset: 'Aspen Large', height: 17, bark: 'birch', leaves: 'aspen', tint: 0xa3c06a },
  ],
};

function ezGeometry(spec: EzSpec, far: boolean, seed: number): { bark: THREE.BufferGeometry; leaves: THREE.BufferGeometry } {
  const tree = new Tree();
  tree.loadPreset(spec.preset);
  const o = tree.options as Tree['options'] & Record<string, any>;
  o.seed = seed;
  o.bark.textured = false;
  spec.tweak?.(o);
  if (far) {
    // Fewer, bigger leaves and coarser branches far away.
    const sections = o.branch.sections as Record<string, number>;
    const segments = o.branch.segments as Record<string, number>;
    for (const k of Object.keys(sections)) sections[k] = Math.max(1, Math.ceil(sections[k] * 0.45));
    for (const k of Object.keys(segments)) segments[k] = Math.max(3, Math.ceil(segments[k] * 0.55));
    o.branch.levels = Math.min(o.branch.levels, 2);
    o.leaves.count = Math.max(3, Math.round(o.leaves.count * 0.6));
    o.leaves.size *= 2.3;
    o.leaves.start = 0;
    o.leaves.billboard = 'double';
  }
  tree.generate();
  const bark = tree.branchesMesh.geometry as THREE.BufferGeometry;
  const leaves = tree.leavesMesh.geometry as THREE.BufferGeometry;
  (tree.branchesMesh.material as THREE.Material).dispose();
  (tree.leavesMesh.material as THREE.Material).dispose();
  bark.computeBoundingBox();
  leaves.computeBoundingBox();
  const box = bark.boundingBox!.clone().union(leaves.boundingBox!);
  const s = spec.height / (box.max.y - box.min.y);
  for (const g of [bark, leaves]) {
    g.translate(0, -box.min.y, 0);
    g.scale(s, s, s);
    g.deleteAttribute('windFactor' as never);
  }
  // Soft crown lighting: bend leaf normals outward from the crown's centre.
  leaves.computeBoundingBox();
  const c = leaves.boundingBox!.getCenter(new THREE.Vector3());
  const pos = leaves.attributes.position as THREE.BufferAttribute;
  const nor = leaves.attributes.normal as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).sub(c);
    v.y *= 1.4;
    v.normalize();
    n.fromBufferAttribute(nor, i);
    n.lerp(v, 0.8).normalize();
    nor.setXYZ(i, n.x, n.y, n.z);
  }
  // Index might exceed 16 bits after merging; keep as built (ez-tree uses Uint16).
  return { bark, leaves };
}

// ---------------------------------------------------------------------------

class Batch {
  meshes: THREE.InstancedMesh[];
  count = 0;
  constructor(
    model: Model,
    cap: number,
    group: THREE.Group,
    readonly far: boolean,
  ) {
    this.meshes = model.parts.map((p) => {
      const m = new THREE.InstancedMesh(p.geo, p.mat, cap);
      m.count = 0;
      m.frustumCulled = false;
      m.castShadow = !far;
      m.receiveShadow = true;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (p.leaf) m.setColorAt(0, new THREE.Color(1, 1, 1));
      group.add(m);
      return m;
    });
  }
  get cap() {
    return this.meshes[0].instanceMatrix.count;
  }
  set(i: number, m: THREE.Matrix4, c: THREE.Color) {
    for (const mesh of this.meshes) {
      mesh.setMatrixAt(i, m);
      if (mesh.instanceColor) mesh.setColorAt(i, c);
    }
  }
  finish() {
    for (const mesh of this.meshes) {
      mesh.count = this.count;
      mesh.visible = this.count > 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
}

export class Trees implements System {
  readonly group = new THREE.Group();
  private models = new Map<string, ModelPair>();
  private near = new Map<string, Batch>();
  private far = new Map<string, Batch>();
  private instances: TreeInstance[] = [];
  private lastCam = new THREE.Vector2(1e9, 1e9);
  private nearDist = 50;
  private grow: { index: number; t: number } | null = null;
  private growSlot: { batch: Batch; i: number; inst: TreeInstance } | null = null;
  private sapling = new THREE.Group();
  private saplingModel: TreeKind | null = null;
  private nextSpot: TreePlacement | null = null;
  private heightAt: (x: number, z: number) => number = () => 0;

  constructor(
    scene: THREE.Scene,
    private msaa: boolean,
  ) {
    scene.add(this.group, this.sapling);
  }

  /** Build all models; yields between trees so the page stays responsive. */
  async build() {
    const pause = () => new Promise((r) => setTimeout(r, 0));
    const palmTex = palmBarkTexture();
    const trunkMat = new THREE.MeshStandardMaterial({ map: palmTex, roughness: 0.95, color: 0xd8cbb8 });
    const frondMat = swayed(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), 'bt-frond', 1.2, 0.8);
    for (let v = 0; v < 2; v++) {
      const near = palmGeometry(100 + v, false);
      const far = palmGeometry(100 + v, true);
      this.models.set(`palm${v}`, {
        near: { parts: [{ geo: near.trunk, mat: trunkMat, leaf: false }, { geo: near.fronds, mat: frondMat, leaf: true }] },
        far: { parts: [{ geo: far.trunk, mat: trunkMat, leaf: false }, { geo: far.fronds, mat: frondMat, leaf: true }] },
        trunk: 0.3,
      });
    }
    for (const kind of ['broadleaf', 'tall'] as const) {
      for (let v = 0; v < 2; v++) {
        await pause();
        const spec = EZ[kind][v];
        const [bark, leafTex] = await Promise.all([barkTextures(spec.bark), leafTexture(spec.leaves)]);
        const barkMat = swayed(
          new THREE.MeshStandardMaterial({ map: bark.color, normalMap: bark.normal, roughness: 0.92, color: 0xb8a990 }),
          'bt-bark',
          0.6,
          0,
        );
        bark.color.repeat.set(1, 1);
        const leafMat = swayed(
          new THREE.MeshLambertMaterial({
            map: leafTex,
            color: spec.tint,
            alphaTest: 0.5,
            alphaToCoverage: this.msaa,
            side: THREE.DoubleSide,
          }),
          'bt-leaf',
          1,
          0.75,
          true,
        );
        const near = ezGeometry(spec, false, 1000 + v * 17 + (kind === 'tall' ? 50 : 0));
        await pause();
        const far = ezGeometry(spec, true, 1000 + v * 17 + (kind === 'tall' ? 50 : 0));
        this.models.set(`${kind}${v}`, {
          near: { parts: [{ geo: near.bark, mat: barkMat, leaf: false }, { geo: near.leaves, mat: leafMat, leaf: true }] },
          far: { parts: [{ geo: far.bark, mat: barkMat, leaf: false }, { geo: far.leaves, mat: leafMat, leaf: true }] },
          trunk: kind === 'tall' ? 0.55 : 0.45,
        });
      }
    }
    this.allocate(400);
  }

  private allocate(cap: number) {
    for (const b of [...this.near.values(), ...this.far.values()]) for (const m of b.meshes) this.group.remove(m);
    this.near.clear();
    this.far.clear();
    for (const [key, pair] of this.models) {
      this.near.set(key, new Batch(pair.near, cap, this.group, false));
      this.far.set(key, new Batch(pair.far, cap, this.group, true));
    }
    this.lastCam.set(1e9, 1e9);
  }

  get built(): boolean {
    return this.models.size > 0;
  }

  setTier(t: TierSettings) {
    this.nearDist = t.treeNear;
    const changed = this.forestKeep !== t.forestKeep;
    this.forestKeep = t.forestKeep;
    if (changed && this.ctx) this.setState({ ...this.ctx, growing: false });
    this.lastCam.set(1e9, 1e9);
  }

  private forestKeep = 1;
  private ctx: StateContext | null = null;

  setState(ctx: StateContext) {
    this.ctx = ctx;
    this.heightAt = (x, z) => ctx.field.heightAt(x, z);
    const list: TreeInstance[] = ctx.trees.map((t, i) => ({
      x: t.x,
      y: ctx.field.heightAt(t.x, t.z),
      z: t.z,
      scale: t.scale,
      rot: t.rotation,
      hue: t.hue,
      kind: t.kind,
      variant: t.variant,
      index: i,
    }));
    list.push(...this.wildTrees(ctx));
    this.instances = list;
    this.nextSpot = treePlacement(ctx.count, ctx.goal);
    const cap = Math.max(400, list.length + 50);
    if (this.built && cap > (this.near.values().next().value?.cap ?? 0)) this.allocate(cap);
    if (ctx.growing) this.grow = { index: ctx.count - 1, t: 0 };
    this.lastCam.set(1e9, 1e9);
    this.updateSaplingSpot();
  }

  /** Young self-seeded trees late in the month, and a forest beyond the map. */
  private wildTrees(ctx: StateContext): TreeInstance[] {
    const out: TreeInstance[] = [];
    const p = ctx.p;
    if (p < 0.7) return out;
    const rnd = mulberry32(9001);
    const young = Math.round(smoothstep(0.7, 1, p) * 40);
    let tries = 0;
    while (out.length < young && tries++ < 400) {
      const x = (rnd() * 2 - 1) * (WORLD_HALF - 3);
      const z = (rnd() * 2 - 1) * (WORLD_HALF - 3);
      const r1 = rnd();
      const r2 = rnd();
      if (Math.hypot(x, z) < waterRadius(1) + 3) continue;
      if (ctx.field.isWater(x, z) || ctx.field.lifeAt(x, z) < 0.6) continue;
      if (ctx.trees.some((t) => Math.hypot(t.x - x, t.z - z) < 4)) continue;
      out.push({ x, y: ctx.field.heightAt(x, z), z, scale: 0.3 + r1 * 0.3, rot: r2 * 6.28, hue: r1, kind: r2 < 0.5 ? 'broadleaf' : 'tall', variant: Math.floor(r1 * 2) % 2, index: -1 });
    }
    // Jungle roof: big canopy trees over lush land, so there are leaves overhead.
    const roof = Math.round(smoothstep(0.75, 1, p) * 70 * this.forestKeep);
    const wr = waterRadius(p);
    tries = 0;
    let made = 0;
    while (made < roof && tries++ < 1500) {
      const x = (rnd() * 2 - 1) * (WORLD_HALF - 2);
      const z = (rnd() * 2 - 1) * (WORLD_HALF - 2);
      const r1 = rnd();
      if (Math.hypot(x, z) < wr + 8 || Math.hypot(x, z - 13.5) < 7) continue;
      if (ctx.field.lifeAt(x, z) < 0.7 || ctx.field.isWater(x, z)) continue;
      if (nearestOnStream(x, z).distance < STREAM_CLEARANCE + 1.5) continue;
      if (ctx.trees.some((t) => Math.hypot(t.x - x, t.z - z) < 5.5)) continue;
      if (out.some((t) => Math.hypot(t.x - x, t.z - z) < 6)) continue;
      out.push({ x, y: ctx.field.heightAt(x, z) - 0.2, z, scale: 1.05 + r1 * 0.35, rot: rnd() * 6.28, hue: rnd(), kind: 'tall', variant: Math.floor(rnd() * 2), index: -1, farOnly: true, solid: true });
      made++;
    }
    // Horizon forest: far models only, outside the walkable map.
    const ring = Math.round(smoothstep(0.65, 1, p) * 140 * this.forestKeep);
    for (let i = 0; i < ring; i++) {
      const a = rnd() * Math.PI * 2;
      const r = 68 + rnd() * 70;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const r1 = rnd();
      out.push({ x, y: ctx.field.heightAt(x, z) - 0.2, z, scale: 0.8 + r1 * 0.5, rot: rnd() * 6.28, hue: rnd(), kind: r1 < 0.6 ? 'tall' : 'broadleaf', variant: Math.floor(rnd() * 2), index: -1, farOnly: true });
    }
    return out;
  }

  /** Base radius of tree trunks, for collisions. */
  trunkRadius(kind: TreeKind, scale: number): number {
    return (this.models.get(`${kind}0`)?.trunk ?? 0.4) * scale;
  }

  setSapling(growth: number | null) {
    this.saplingGrowth = growth;
    this.updateSaplingSpot();
  }

  private saplingGrowth: number | null = null;

  private updateSaplingSpot() {
    const g = this.saplingGrowth;
    const spot = this.nextSpot;
    if (g === null || !spot || !this.built) {
      this.sapling.visible = false;
      return;
    }
    if (this.saplingModel !== spot.kind) {
      this.sapling.clear();
      const pair = this.models.get(`${spot.kind}${spot.variant}`)!;
      for (const part of pair.near.parts) {
        const m = new THREE.Mesh(part.geo, part.mat);
        m.castShadow = true;
        this.sapling.add(m);
      }
      this.saplingModel = spot.kind;
    }
    this.sapling.visible = true;
    this.sapling.position.set(spot.x, this.heightAt(spot.x, spot.z), spot.z);
    this.sapling.rotation.y = spot.rotation;
    // A sapling: up to about a fifth of its full size by the end of the session.
    this.sapling.scale.setScalar(spot.scale * (0.04 + 0.16 * Math.max(0, Math.min(1, g))));
  }

  update(ctx: FrameContext) {
    if (!this.built) return;
    const c = ctx.camera.position;
    if (this.grow) {
      this.grow.t += ctx.dt;
      if (this.growSlot) this.writeGrowing(this.growSlot);
      if (this.grow.t > 4) {
        this.grow = null;
        if (this.growSlot) this.writeGrowing(this.growSlot);
        this.growSlot = null;
      }
    }
    if (Math.hypot(c.x - this.lastCam.x, c.z - this.lastCam.y) < 3) return;
    this.lastCam.set(c.x, c.z);
    this.assign(c.x, c.z);
  }

  private growScale(): number {
    if (!this.grow) return 1;
    const t = Math.min(1, this.grow.t / 3.2);
    // Ease out with a little overshoot.
    const k = 1.6;
    const e = 1 + (k + 1) * (t - 1) ** 3 + k * (t - 1) ** 2;
    return Math.max(0.02, 0.12 + 0.88 * e);
  }

  private mat = new THREE.Matrix4();
  private col = new THREE.Color();

  private write(batch: Batch, i: number, inst: TreeInstance, s: number) {
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), inst.rot);
    this.mat.compose(new THREE.Vector3(inst.x, inst.y - 0.1, inst.z), q, new THREE.Vector3(s, s, s));
    // Slight per-tree colour variation; darker and richer greens.
    const v = 0.82 + inst.hue * 0.22;
    this.col.setRGB(v * (0.95 + (inst.hue - 0.5) * 0.15), v, v * (0.92 - (inst.hue - 0.5) * 0.12));
    batch.set(i, this.mat, this.col);
  }

  private writeGrowing(slot: { batch: Batch; i: number; inst: TreeInstance }) {
    this.write(slot.batch, slot.i, slot.inst, slot.inst.scale * this.growScale());
    for (const m of slot.batch.meshes) m.instanceMatrix.needsUpdate = true;
  }

  private assign(cx: number, cz: number) {
    for (const b of [...this.near.values(), ...this.far.values()]) b.count = 0;
    const near2 = this.nearDist ** 2;
    this.growSlot = null;
    for (const inst of this.instances) {
      const d2 = (inst.x - cx) ** 2 + (inst.z - cz) ** 2;
      const key = `${inst.kind}${inst.variant}`;
      const batch = !inst.farOnly && d2 < near2 ? this.near.get(key) : this.far.get(key);
      if (!batch || batch.count >= batch.cap) continue;
      const i = batch.count++;
      const growing = this.grow && inst.index === this.grow.index;
      this.write(batch, i, inst, inst.scale * (growing ? this.growScale() : 1));
      if (growing) this.growSlot = { batch, i, inst };
    }
    for (const b of [...this.near.values(), ...this.far.values()]) b.finish();
  }

  /** Where trees stand, for collisions. */
  obstacles(): { x: number; z: number; r: number }[] {
    return this.instances.filter((t) => !t.farOnly || t.solid).map((t) => ({ x: t.x, z: t.z, r: this.trunkRadius(t.kind, t.scale) }));
  }
}
