// Scattered things placed on the CPU: desert rocks, dry scrub and dead
// bushes that give way as the land greens; ferns and shrubs that fill the
// understory later in the month. Instanced, with a near and a far model.
import * as THREE from 'three';
import { gridPlacement, layerAmount, smoothstep, type GridPoint } from '../ecology';
import { WELL } from '../terrain';
import type { TierSettings } from '../quality';
import type { Obstacle } from './controls';
import { deadBush, fern, rock, scrub, shrub } from './plants';
import { FIELD_GLSL, TRANSLUCENCY_GLSL, patchMaterial, translucencyHead } from './shaders';
import type { FrameContext, StateContext, System } from './World';
import type { Field } from './ground';

interface Placed {
  x: number;
  y: number;
  z: number;
  scale: number;
  rot: number;
  variant: number;
  born: boolean;
  tilt: number;
}

interface KindSpec {
  name: string;
  spacing: number;
  half: number;
  seed: number;
  near: THREE.BufferGeometry[];
  far: THREE.BufferGeometry[] | null;
  material: THREE.Material;
  /** Beyond this the far model is used; beyond `cull` nothing is drawn. */
  lod: number;
  cull: number;
  shadow: boolean;
  /** Scale for a grid point, 0 = absent. `prev` asks about the world before the newest tree. */
  scale(pt: GridPoint, life: number, p: number, keep: number): number;
  /** Tilt (radians) for leaning rocks etc. */
  tilt?: number;
  /** Share of items kept when drawn with the far model. */
  farKeep: number;
}

const PLANT_VERT_HEAD = /* glsl */ `
attribute float aBorn;
uniform float uSway;
${FIELD_GLSL}
`;

const PLANT_BEGIN = /* glsl */ `
vec3 transformed = vec3(position);
#ifdef USE_INSTANCING
vec2 bt_ixz = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
// Newly grown plants rise as the new tree's life spreads past them.
if (aBorn > 0.5) transformed *= growMix(bt_ixz);
float bt_g = windGust(bt_ixz);
float bt_w = (sin(uTime * 1.3 + bt_ixz.x * 0.7 + bt_ixz.y * 0.4) * 0.04 + bt_g * 0.1) * uSway;
transformed.xz += uWindDir * bt_w * position.y * position.y;
#endif
`;

function plantMaterial(key: string, sway: number, transl: number): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  return patchMaterial(
    m,
    {
      vertexHead: PLANT_VERT_HEAD,
      vertex: [['begin_vertex', PLANT_BEGIN]],
      fragmentHead: translucencyHead(transl),
      fragment: [['lights_fragment_begin', '$&\n' + TRANSLUCENCY_GLSL]],
      uniforms: { uSway: { value: sway } },
    },
    key,
  );
}

function rockMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, flatShading: true });
  return patchMaterial(
    m,
    {
      vertexHead: PLANT_VERT_HEAD + 'varying float bt_moss;\nvarying float bt_wy;',
      vertex: [
        ['begin_vertex', PLANT_BEGIN.replace('uSway', '0.0')],
        ['worldpos_vertex', '$&\n{ vec4 wp = modelMatrix * instanceMatrix * vec4(transformed, 1.0); vec4 F = sampleField(wp.xz); bt_moss = F.y * smoothstep(0.3, 0.9, uProgress); bt_wy = normalize(mat3(modelMatrix * instanceMatrix) * objectNormal).y; }'],
      ],
      fragmentHead: 'varying float bt_moss;\nvarying float bt_wy;',
      fragment: [['color_fragment', '$&\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.08, 0.13, 0.03), bt_moss * smoothstep(0.2, 0.8, bt_wy) * 0.85);']],
      uniforms: { uSway: { value: 0 } },
    },
    'bt-rock',
  );
}

class Kind {
  private meshes: THREE.InstancedMesh[] = [];
  private farMeshes: THREE.InstancedMesh[] = [];
  private placed: Placed[] = [];
  private grid: GridPoint[];
  private born: Float32Array[] = [];
  private bornFar: Float32Array[] = [];

  constructor(
    readonly spec: KindSpec,
    private group: THREE.Group,
    capacity: number,
  ) {
    this.grid = gridPlacement(spec.seed, spec.spacing, spec.half);
    const cap = Math.min(capacity, this.grid.length);
    const make = (geo: THREE.BufferGeometry, far: boolean) => {
      const g = geo.clone();
      const born = new Float32Array(cap);
      g.setAttribute('aBorn', new THREE.InstancedBufferAttribute(born, 1));
      const m = new THREE.InstancedMesh(g, spec.material, cap);
      m.count = 0;
      m.castShadow = spec.shadow && !far;
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      group.add(m);
      (far ? this.bornFar : this.born).push(born);
      return m;
    };
    this.meshes = spec.near.map((g) => make(g, false));
    this.farMeshes = (spec.far ?? []).map((g) => make(g, true));
  }

  place(field: Field, p: number, prevP: number, keep: number, growing: boolean, obstacles: Obstacle[] | null) {
    this.placed = [];
    const nv = this.spec.near.length;
    for (const pt of this.grid) {
      if (field.isWater(pt.x, pt.z)) continue;
      if (Math.hypot(pt.x - WELL.x, pt.z - WELL.z) < WELL.radius + 0.9) continue;
      const life = field.lifeAt(pt.x, pt.z);
      const s = this.spec.scale(pt, life, p, keep);
      if (s <= 0) continue;
      let born = false;
      if (growing) born = this.spec.scale(pt, field.lifeAt(pt.x, pt.z, true), prevP, keep) <= 0;
      const y = field.heightAt(pt.x, pt.z);
      this.placed.push({ x: pt.x, y, z: pt.z, scale: s, rot: pt.b * Math.PI * 2, variant: Math.floor(pt.c * nv) % nv, born, tilt: (pt.a - 0.5) * (this.spec.tilt ?? 0) });
      if (obstacles && s > 0.55) obstacles.push({ x: pt.x, z: pt.z, r: 0.42 * s });
    }
  }

  /** Assign placed items to near/far meshes around the camera. */
  assign(cx: number, cz: number) {
    const counts = this.meshes.map(() => 0);
    const farCounts = this.farMeshes.map(() => 0);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const pos = new THREE.Vector3();
    const sc = new THREE.Vector3();
    const lod2 = this.spec.lod ** 2;
    const cull2 = this.spec.cull ** 2;
    for (const it of this.placed) {
      const d2 = (it.x - cx) ** 2 + (it.z - cz) ** 2;
      if (d2 > cull2) continue;
      const far = d2 > lod2 && this.farMeshes.length > 0;
      // Thin out the far understory: fog and distance hide the gaps.
      if (far && ((it.rot * 7.31) % 1) > this.spec.farKeep) continue;
      const list = far ? this.farMeshes : this.meshes;
      const cnt = far ? farCounts : counts;
      const v = it.variant % list.length;
      const mesh = list[v];
      if (cnt[v] >= mesh.instanceMatrix.count) continue;
      e.set(it.tilt, it.rot, it.tilt * 0.5);
      q.setFromEuler(e);
      pos.set(it.x, it.y - 0.04 * it.scale, it.z);
      sc.setScalar(it.scale);
      m.compose(pos, q, sc);
      mesh.setMatrixAt(cnt[v], m);
      (far ? this.bornFar : this.born)[v][cnt[v]] = it.born ? 1 : 0;
      cnt[v]++;
    }
    const finish = (list: THREE.InstancedMesh[], cnt: number[]) =>
      list.forEach((mesh, i) => {
        mesh.count = cnt[i];
        mesh.visible = cnt[i] > 0;
        mesh.instanceMatrix.needsUpdate = true;
        (mesh.geometry.attributes.aBorn as THREE.BufferAttribute).needsUpdate = true;
      });
    finish(this.meshes, counts);
    finish(this.farMeshes, farCounts);
  }

  dispose() {
    for (const m of [...this.meshes, ...this.farMeshes]) {
      this.group.remove(m);
      m.geometry.dispose();
      m.dispose();
    }
  }
}

export class Scatter implements System {
  private group = new THREE.Group();
  private kinds: Kind[] = [];
  private specs: KindSpec[];
  private keep = 1;
  private lastCam = new THREE.Vector2(1e9, 1e9);
  private ctx: StateContext | null = null;
  /** Rocks big enough to bump into. */
  obstacles: Obstacle[] = [];

  constructor(scene: THREE.Scene, tier: TierSettings) {
    scene.add(this.group);
    const plant = plantMaterial('bt-plant', 1, 0.6);
    const stiff = plantMaterial('bt-wood', 0.15, 0.1);
    const rocks = rockMaterial();
    this.specs = [
      {
        name: 'rocks',
        farKeep: 1,
        spacing: 6.5,
        half: 88,
        seed: 11,
        near: [rock(1), rock(2), rock(3)],
        far: [rock(1, 0), rock(2, 0), rock(3, 0)],
        material: rocks,
        lod: 35,
        cull: 140,
        shadow: true,
        tilt: 0.5,
        scale: (pt, life, p) => {
          const amount = layerAmount('rocks', p) * (1 - 0.5 * smoothstep(0.4, 0.9, life));
          return pt.a < amount * 0.42 ? 0.25 + pt.b * pt.b * 1.3 : 0;
        },
      },
      {
        name: 'scrub',
        farKeep: 1,
        spacing: 4,
        half: 88,
        seed: 12,
        near: [scrub(1), scrub(2), scrub(3)],
        far: [scrub(4, 1), scrub(5, 1)],
        material: stiff,
        lod: 28,
        cull: 110,
        shadow: true,
        scale: (pt, life, p) => {
          const amount = layerAmount('scrub', p) * (1 - smoothstep(0.08, 0.4, life));
          return pt.a < amount * 0.75 ? 0.6 + pt.b * 0.8 : 0;
        },
      },
      {
        name: 'deadBush',
        farKeep: 1,
        spacing: 10,
        half: 88,
        seed: 13,
        near: [deadBush(1), deadBush(2)],
        far: [deadBush(3, 2)],
        material: stiff,
        lod: 34,
        cull: 140,
        shadow: true,
        scale: (pt, life, p) => {
          const amount = layerAmount('scrub', p) * (1 - smoothstep(0.04, 0.25, life));
          return pt.a < amount * 0.75 ? 0.8 + pt.b * 0.9 : 0;
        },
      },
      {
        name: 'ferns',
        farKeep: 0.35,
        spacing: 1.9,
        half: 76,
        seed: 14,
        near: [fern(1), fern(2), fern(3, 9, 8)],
        far: [fern(4, 6, 4), fern(5, 5, 4)],
        material: plant,
        lod: 24,
        cull: 85,
        shadow: true,
        scale: (pt, life, p, keep) => {
          if (pt.c > keep) return 0;
          const amount = layerAmount('ferns', p) * smoothstep(0.45, 0.85, life + (pt.b - 0.5) * 0.2);
          if (pt.a >= amount * 0.8) return 0;
          // Knee-high at first; waist-high late in the month.
          const growth = smoothstep(0.4, 1, p);
          return (0.55 + 0.75 * growth) * (0.75 + 0.5 * pt.b);
        },
      },
      {
        name: 'shrubs',
        farKeep: 0.7,
        spacing: 3.0,
        half: 80,
        seed: 15,
        near: [shrub(1), shrub(2, 140)],
        far: [shrub(3, 30)],
        material: plant,
        lod: 30,
        cull: 82,
        shadow: true,
        scale: (pt, life, p, keep) => {
          if (pt.c > keep) return 0;
          const amount = layerAmount('bushes', p) * smoothstep(0.35, 0.8, life + (pt.b - 0.5) * 0.25);
          if (pt.a >= amount * 0.55) return 0;
          // Up to chest height late in the month.
          const growth = smoothstep(0.3, 1, p);
          return (0.5 + 0.95 * growth) * (0.7 + 0.5 * pt.b);
        },
      },
    ];
    this.setTier(tier);
  }

  setTier(t: TierSettings) {
    this.keep = t.understoryKeep;
    for (const k of this.kinds) k.dispose();
    const caps: Record<string, number> = { rocks: 900, scrub: 2400, deadBush: 400, ferns: 5000, shrubs: 2400 };
    this.kinds = this.specs.map((s) => new Kind(s, this.group, caps[s.name]));
    if (this.ctx) this.setState(this.ctx);
  }

  setState(ctx: StateContext) {
    this.ctx = ctx;
    this.obstacles = [];
    for (const k of this.kinds) k.place(ctx.field, ctx.p, ctx.prevP, this.keep, ctx.growing, k.spec.name === 'rocks' ? this.obstacles : null);
    this.lastCam.set(1e9, 1e9);
  }

  update(ctx: FrameContext) {
    const c = ctx.camera.position;
    if (Math.hypot(c.x - this.lastCam.x, c.z - this.lastCam.y) < 3) return;
    this.lastCam.set(c.x, c.z);
    for (const k of this.kinds) k.assign(c.x, c.z);
  }
}
