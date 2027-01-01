// The carpet: GPU-instanced tufts of broad, soft blades. Tiles wrap around a
// point a little ahead of the camera, so they never need CPU updates. Blades
// take the land's own colour and light at the root and lighten to the tip, so
// carpet and ground read as one surface; gusts roll over it in big waves.
import * as THREE from 'three';
import { grassHeight } from '../ecology';
import { mulberry32 } from '../logic';
import type { GrassTile, TierSettings } from '../quality';
import { toonMaterial } from './toon';
import type { FrameContext, StateContext, System } from './World';

const HEAD = /* glsl */ `
attribute vec4 aOffset;
attribute vec4 aBlade;  // root x, root z, side x, side z (half width)
attribute vec4 aBlade2; // height along the blade 0..1, lean x, lean z, blade random
uniform float uTile;
uniform vec2 uCentre;
uniform vec2 uInner; // tufts fade in between these distances
uniform float uHeight;
uniform float uWide;
`;

const VERT = /* glsl */ `
vec2 xz = aOffset.xy + uTile * floor((uCentre - aOffset.xy) / uTile + 0.5);
btK = waveMix(xz);
vec4 F = sampleField(xz);
float dc = distance(xz, uCentre);
float mead = meadow(xz, F.y);
float clump = bt_noise(xz * 0.22 + 3.0) * 0.65 + bt_noise(xz * 0.7) * 0.35;
float h = uHeight * (0.55 + 0.9 * smoothstep(0.4, 0.78, clump)) * (0.75 + 0.5 * aOffset.w);
h *= smoothstep(0.35, 0.85, mead) * smoothstep(0.2, 0.75, F.z);
h *= 1.0 - smoothstep(uTile * 0.4, uTile * 0.495, dc);
h *= smoothstep(uInner.x, uInner.y, dc);
h *= 1.0 + 0.7 * growRing(xz);
float t = aBlade2.x;
float ang = aOffset.z * 6.2831;
mat2 R = mat2(cos(ang), sin(ang), -sin(ang), cos(ang));
vec2 rootOff = R * aBlade.xy * uWide;
vec2 lean = R * aBlade2.yz;
vec2 p2 = xz + rootOff;
vec4 root4 = texture2D(uField, fieldUV(p2)); // the land under this very blade
float keep = step(0.05, h) * step(0.3, root4.a);
float gust = windGust(xz);
vec2 bend = lean * 0.42 + uWindDir * (0.1 + 0.52 * gust + 0.07 * sin(uTime * 2.1 + aOffset.z * 9.0 + xz.x * 0.6)) * uWindStrength;
vec2 away = p2 - uPlayer.xz;
float ad = length(away);
bend += (ad > 1e-3 ? away / ad : vec2(0.0)) * (1.0 - smoothstep(0.2, 1.1, ad)) * 0.9;
float hh = h * (0.7 + 0.5 * aBlade2.w);
float side = uWide * smoothstep(0.0, 0.16, h);
vec2 pos = p2 + R * aBlade.zw * side + bend * t * t * hh;
W = vec3(pos.x, root4.r - 0.03 + t * hh * (1.0 - 0.28 * min(1.0, dot(bend, bend))), pos.y) * keep;
// Light it as the land under it.
float e = 1.2;
N = normalize(vec3(texture2D(uField, fieldUV(xz - vec2(e, 0.0))).r - texture2D(uField, fieldUV(xz + vec2(e, 0.0))).r, 2.0 * e, texture2D(uField, fieldUV(xz - vec2(0.0, e))).r - texture2D(uField, fieldUV(xz + vec2(0.0, e))).r));
N = normalize(N + vec3(bend.x, 0.0, bend.y) * 0.22 * t);
vec3 base = grassBase(xz);
base = mix(base, cGrassTip, gust * 0.13);
vec3 tip = mix(base, cGrassTip, 0.34 + 0.3 * aBlade2.w + 0.22 * gust);
float dist = distance(xz, uPlayer.xz);
float soft = 1.0 - smoothstep(10.0, 46.0, dist) * 0.55;
col = mix(base * mix(1.0, 0.9, soft), tip, smoothstep(0.1, 1.0, t) * soft);
col = mix(col, cDry, (1.0 - smoothstep(0.4, 0.95, mead)) * 0.5);
col += cGlow * growRing(xz) * 0.35 * t;
dat = vec4(1.0 - texture2D(uField2, fieldUV(xz)).b * 0.7, 0.0, 0.0, 0.0);
kindOut = 0.0;
shadowAt = vec3(xz.x, F.x + 0.12, xz.y);
`;

/** One tuft: `n` blades with `seg` segments each, in tuft space. */
function tuftGeometry(n: number, seg: number, seed: number): THREE.BufferGeometry {
  const rnd = mulberry32(seed);
  const pos: number[] = [];
  const b1: number[] = [];
  const b2: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rnd() * 0.9;
    const r = (0.25 + 0.75 * Math.sqrt(rnd())) * 0.2;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const face = rnd() * Math.PI;
    const w = 0.026 + rnd() * 0.014;
    const sx = Math.cos(face) * w;
    const sz = Math.sin(face) * w;
    const lean = 0.5 + rnd() * 0.9;
    const lx = Math.cos(a) * lean;
    const lz = Math.sin(a) * lean;
    const rand = rnd();
    const base = pos.length / 3;
    for (let k = 0; k < seg; k++) {
      const t = k / seg;
      // Leaf-shaped: widest a third of the way up.
      const ww = 0.72 + 0.5 * Math.sin(Math.min(1, t * 1.25 + 0.15) * Math.PI * 0.85) - t * 0.28;
      for (const s of [-1, 1]) {
        pos.push(0, 0, 0);
        b1.push(x, z, sx * s * ww, sz * s * ww);
        b2.push(t, lx, lz, rand);
      }
    }
    pos.push(0, 0, 0);
    b1.push(x, z, 0, 0);
    b2.push(1, lx, lz, rand);
    for (let k = 0; k < seg - 1; k++) {
      const q = base + k * 2;
      idx.push(q, q + 1, q + 2, q + 2, q + 1, q + 3);
    }
    const q = base + (seg - 1) * 2;
    idx.push(q, q + 1, q + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aBlade', new THREE.Float32BufferAttribute(b1, 4));
  g.setAttribute('aBlade2', new THREE.Float32BufferAttribute(b2, 4));
  g.setIndex(idx);
  return g;
}

interface Tile {
  mesh: THREE.Mesh;
  spec: GrassTile;
  uniforms: { uTile: { value: number }; uCentre: { value: THREE.Vector2 }; uInner: { value: THREE.Vector2 }; uHeight: { value: number }; uWide: { value: number } };
}

export class Grass implements System {
  private tiles: Tile[] = [];
  private height = 0;

  constructor(private scene: THREE.Scene) {}

  setTier(t: TierSettings) {
    for (const l of this.tiles) {
      this.scene.remove(l.mesh);
      l.mesh.geometry.dispose();
      (l.mesh.material as THREE.Material).dispose();
    }
    this.tiles = t.grass.map((spec, i) => {
      const base = tuftGeometry(spec.blades, spec.segments, 11 + i);
      const geo = new THREE.InstancedBufferGeometry();
      geo.index = base.index;
      for (const [name, a] of Object.entries(base.attributes)) geo.setAttribute(name, a);
      const n = Math.floor(spec.size / spec.spacing);
      const cell = spec.size / n;
      const rnd = mulberry32(101 + i * 17);
      const data = new Float32Array(n * n * 4);
      let k = 0;
      for (let a = 0; a < n; a++) {
        for (let b = 0; b < n; b++) {
          // Offset rows, so tufts never line up.
          data[k++] = (a + 0.5 + (rnd() - 0.5) * 0.9) * cell;
          data[k++] = (b + (a % 2) * 0.5 + 0.25 + (rnd() - 0.5) * 0.9) * cell;
          data[k++] = rnd();
          data[k++] = rnd();
        }
      }
      geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(data, 4));
      geo.instanceCount = n * n;
      const prev = t.grass[i - 1];
      const uniforms = {
        uTile: { value: spec.size },
        uCentre: { value: new THREE.Vector2() },
        uInner: { value: prev ? new THREE.Vector2(prev.size * 0.34, prev.size * 0.46) : new THREE.Vector2(-2, -1) },
        uHeight: { value: 0 },
        uWide: { value: spec.wide },
      };
      const mat = toonMaterial({ vertexHead: HEAD, vertex: VERT, uniforms, side: THREE.DoubleSide, wrap: 0.32 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      return { mesh, spec, uniforms };
    });
    this.apply();
  }

  setState(ctx: StateContext) {
    this.height = ctx.p <= 0 ? 0 : (0.1 + grassHeight(ctx.p) * 0.36);
    this.apply();
  }

  private apply() {
    for (const t of this.tiles) {
      t.uniforms.uHeight.value = this.height * (t.spec.wide > 1.5 ? 1.05 : 1);
      t.mesh.visible = this.height > 0;
    }
  }

  private dir = new THREE.Vector3();
  update(ctx: FrameContext) {
    const walk = ctx.mode === 'walk';
    ctx.camera.getWorldDirection(this.dir);
    this.dir.y = 0;
    this.dir.normalize();
    this.tiles.forEach((t, i) => {
      // Lean the tile toward what the camera sees.
      const ahead = walk ? t.spec.size * 0.3 : 0;
      if (walk) t.uniforms.uCentre.value.set(ctx.player.x + this.dir.x * ahead, ctx.player.z + this.dir.z * ahead);
      else t.uniforms.uCentre.value.set(0, 0);
      // From high up only the widest tile matters.
      t.mesh.visible = this.height > 0 && (walk || i === this.tiles.length - 1);
    });
  }
}
