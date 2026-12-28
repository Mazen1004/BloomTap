// Things that move: birds circling, butterflies over the flowers, glowing
// pollen drifting near the player, faint light shafts in the woods, and the
// golden swirl when a new tree springs up.
import * as THREE from 'three';
import { birdCount, canopyCover, layerAmount, smoothstep } from '../ecology';
import { mulberry32, type TreePlacement } from '../logic';
import type { TierSettings } from '../quality';
import type { Field } from './ground';
import { FIELD_GLSL, patchMaterial } from './shaders';
import { SUN_DIR } from './sky';
import { glowTexture, shaftTexture } from './textures';
import type { FrameContext, StateContext, System } from './World';

const glow = glowTexture();

function birdGeometry(): THREE.BufferGeometry {
  // Body and two wings; `aWing` is how far along the wing a vertex is.
  const pos = [
    // left wing
    0, 0, -0.15, -0.9, 0.05, 0.05, 0, 0, 0.2,
    // right wing
    0, 0, -0.15, 0, 0, 0.2, 0.9, 0.05, 0.05,
    // body/tail
    0, 0.02, -0.35, -0.08, 0, 0.1, 0.08, 0, 0.1, -0.12, 0, 0.45, 0.12, 0, 0.45, 0, 0, 0.1,
  ];
  const wing = [0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aWing', new THREE.Float32BufferAttribute(wing, 1));
  g.computeVertexNormals();
  return g;
}

function butterflyGeometry(): THREE.BufferGeometry {
  // Two wings hinged on the body (x = 0).
  const pos: number[] = [];
  const wing: number[] = [];
  for (const s of [-1, 1]) {
    pos.push(0, 0, -0.03, s * 0.06, 0, -0.06, s * 0.055, 0, 0.0, 0, 0, -0.03, s * 0.055, 0, 0.0, 0, 0, 0.03);
    pos.push(0, 0, 0.03, s * 0.055, 0, 0.0, s * 0.04, 0, 0.05);
    wing.push(0, s, s, 0, s, 0, 0, s, s);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aWing', new THREE.Float32BufferAttribute(wing, 1));
  g.computeVertexNormals();
  return g;
}

const FLAP_HEAD = /* glsl */ `
attribute float aWing;
uniform float uFlapSpeed;
uniform float uFlapAmp;
uniform float uHinge;
${FIELD_GLSL}
`;
const FLAP = /* glsl */ `
vec3 transformed = vec3(position);
{
  float ph = uTime * uFlapSpeed + float(gl_InstanceID) * 1.7;
  if (uHinge > 0.5) {
    // Butterfly: wings fold up about the body.
    float a = (0.5 + 0.5 * sin(ph)) * uFlapAmp;
    float s = sign(position.x);
    float r = abs(position.x);
    transformed.x = s * r * cos(a);
    transformed.y = r * sin(a);
  } else {
    transformed.y += abs(aWing) * sin(ph) * uFlapAmp;
  }
}
`;

function flapMaterial(key: string, color: number, speed: number, amp: number, hinge: boolean) {
  const m = new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide });
  return patchMaterial(
    m,
    {
      vertexHead: FLAP_HEAD,
      vertex: [['begin_vertex', FLAP]],
      uniforms: { uFlapSpeed: { value: speed }, uFlapAmp: { value: amp }, uHinge: { value: hinge ? 1 : 0 } },
    },
    key,
  );
}

interface Bird {
  cx: number;
  cz: number;
  r: number;
  h: number;
  speed: number;
  phase: number;
}

interface Fly {
  x: number;
  y: number;
  z: number;
  tx: number;
  tz: number;
  phase: number;
}

const POLLEN_VERT = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime;
uniform float uSize;
uniform float uTile;
uniform vec3 uCam;
uniform float uAmount;
uniform sampler2D uField;
uniform float uFieldHalf;
uniform float uFieldRes;
varying float vAlpha;
void main() {
  // Drifting motes in a tile that wraps around the camera.
  vec3 p = position;
  p.x += sin(uTime * 0.13 + aSeed.x * 6.28) * 2.0 + uTime * 0.25;
  p.z += cos(uTime * 0.11 + aSeed.y * 6.28) * 2.0 + uTime * 0.12;
  p.xz = p.xz + uTile * floor((uCam.xz - p.xz) / uTile + 0.5);
  vec2 t = (p.xz + uFieldHalf) / (2.0 * uFieldHalf);
  float ground = texture2D(uField, t * ((uFieldRes - 1.0) / uFieldRes) + 0.5 / uFieldRes).r;
  p.y = ground + 0.3 + aSeed.z * 3.2 + sin(uTime * 0.4 + aSeed.w * 6.28) * 0.3;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float d = length(p.xz - uCam.xz);
  vAlpha = (1.0 - smoothstep(uTile * 0.3, uTile * 0.5, d)) * step(aSeed.w, uAmount) * (0.55 + 0.45 * sin(uTime * 2.0 + aSeed.x * 20.0));
  gl_PointSize = min(14.0, uSize * (0.6 + aSeed.y * 0.8) / -mv.z);
}
`;
const POLLEN_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uColor;
varying float vAlpha;
void main() {
  vec4 t = texture2D(uMap, gl_PointCoord);
  gl_FragColor = vec4(uColor * t.rgb, t.a * vAlpha);
}
`;

const BURST_VERT = /* glsl */ `
attribute vec4 aSeed;
uniform float uT;
uniform vec3 uCentre;
uniform float uSize;
varying float vAlpha;
void main() {
  // Spiral up and out from the new tree's foot.
  float t = uT * (0.7 + aSeed.x * 0.6);
  float a = aSeed.y * 6.2831 + t * (1.8 + aSeed.z);
  float r = 0.6 + t * (1.2 + aSeed.w * 2.4);
  vec3 p = uCentre + vec3(cos(a) * r, 0.2 + t * (0.9 + aSeed.z * 1.6) + sin(t * 3.0 + aSeed.x * 9.0) * 0.3, sin(a) * r);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  vAlpha = smoothstep(0.0, 0.4, uT) * (1.0 - smoothstep(3.0, 5.5, t));
  gl_PointSize = uSize * (0.6 + aSeed.w) / -mv.z;
}
`;

export class Life implements System {
  private birds: THREE.InstancedMesh;
  private birdData: Bird[] = [];
  private flies: THREE.InstancedMesh;
  private flyData: Fly[] = [];
  private pollen: THREE.Points;
  private pollenMat: THREE.ShaderMaterial;
  private burst: THREE.Points;
  private burstMat: THREE.ShaderMaterial;
  private shafts: THREE.Mesh[] = [];
  private shaftMat: THREE.MeshBasicMaterial;
  private p = 0;
  private flyCount = 12;
  private field: Field | null = null;
  private burstT = -1;
  private m = new THREE.Matrix4();

  constructor(scene: THREE.Scene, tier: TierSettings) {
    this.birds = new THREE.InstancedMesh(birdGeometry(), flapMaterial('bt-bird', 0x2b2622, 7, 0.45, false), 24);
    this.birds.frustumCulled = false;
    this.birds.count = 0;
    const flyGeo = butterflyGeometry();
    this.flies = new THREE.InstancedMesh(flyGeo, flapMaterial('bt-fly', 0xffffff, 16, 1.2, true), 24);
    this.flies.frustumCulled = false;
    this.flies.count = 0;
    const palette = [0xf2a03a, 0xf5f0e0, 0xf2d43a, 0x6aa0e8, 0xe8743a];
    for (let i = 0; i < 24; i++) this.flies.setColorAt(i, new THREE.Color(palette[i % palette.length]));
    scene.add(this.birds, this.flies);

    const rnd = mulberry32(77);
    const n = 1200;
    const pos = new Float32Array(n * 3);
    const seed = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (rnd() - 0.5) * 36;
      pos[i * 3 + 2] = (rnd() - 0.5) * 36;
      for (let k = 0; k < 4; k++) seed[i * 4 + k] = rnd();
    }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    pg.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    this.pollenMat = new THREE.ShaderMaterial({
      vertexShader: POLLEN_VERT,
      fragmentShader: POLLEN_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uSize: { value: 60 },
        uTile: { value: 36 },
        uCam: { value: new THREE.Vector3() },
        uAmount: { value: 0 },
        uField: { value: null },
        uFieldHalf: { value: 90 },
        uFieldRes: { value: 241 },
        uMap: { value: glow },
        uColor: { value: new THREE.Color(1.0, 0.86, 0.5).multiplyScalar(0.8) },
      },
    });
    this.pollen = new THREE.Points(pg, this.pollenMat);
    this.pollen.frustumCulled = false;
    scene.add(this.pollen);

    const bn = 320;
    const bseed = new Float32Array(bn * 4);
    for (let i = 0; i < bn * 4; i++) bseed[i] = rnd();
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bn * 3), 3));
    bg.setAttribute('aSeed', new THREE.BufferAttribute(bseed, 4));
    this.burstMat = new THREE.ShaderMaterial({
      vertexShader: BURST_VERT,
      fragmentShader: POLLEN_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uT: { value: 0 },
        uCentre: { value: new THREE.Vector3() },
        uSize: { value: 140 },
        uMap: { value: glow },
        uColor: { value: new THREE.Color(1.0, 0.8, 0.35) },
      },
    });
    this.burst = new THREE.Points(bg, this.burstMat);
    this.burst.frustumCulled = false;
    this.burst.visible = false;
    scene.add(this.burst);

    // Light shafts: long soft streaks along the sunlight, faint.
    this.shaftMat = new THREE.MeshBasicMaterial({
      map: shaftTexture(),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      color: new THREE.Color(1.0, 0.85, 0.6),
      opacity: 0,
      fog: false,
      side: THREE.DoubleSide,
    });
    const sg = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < 9; i++) {
      const s = new THREE.Mesh(sg, this.shaftMat);
      s.frustumCulled = false;
      s.renderOrder = 5;
      s.visible = false;
      scene.add(s);
      this.shafts.push(s);
    }
    this.setTier(tier);
  }

  setTier(t: TierSettings) {
    this.flyCount = t.butterflies;
    (this.pollen.geometry as THREE.BufferGeometry).setDrawRange(0, t.pollen);
  }

  setState(ctx: StateContext) {
    this.p = ctx.p;
    this.field = ctx.field;
    const rnd = mulberry32(3);
    this.birdData = [];
    const nb = birdCount(ctx.p);
    for (let i = 0; i < nb; i++) {
      // Loose flocks circling over the green.
      const flock = Math.floor(i / 4);
      const fr = mulberry32(flock + 10);
      this.birdData.push({
        cx: (fr() - 0.5) * 60,
        cz: (fr() - 0.5) * 60,
        r: 14 + fr() * 22 + rnd() * 5,
        h: 22 + fr() * 18 + rnd() * 4,
        speed: (0.12 + fr() * 0.08) * (fr() < 0.5 ? 1 : -1),
        phase: rnd() * 0.8 + flock,
      });
    }
    this.birds.count = nb;
    this.pollenMat.uniforms.uAmount.value = layerAmount('pollen', ctx.p) * 0.9;
    this.pollenMat.uniforms.uField.value = ctx.field.tex;
    this.pollenMat.uniforms.uFieldRes.value = ctx.field.res;
    this.pollen.visible = ctx.p > 0;
  }

  /** The golden swirl around a newly planted tree. */
  burstAt(tree: TreePlacement, y: number) {
    this.burstT = 0;
    this.burstMat.uniforms.uCentre.value.set(tree.x, y, tree.z);
    this.burst.visible = true;
  }

  update(ctx: FrameContext) {
    const t = ctx.time;
    const cam = ctx.camera.position;
    // Birds.
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < this.birdData.length; i++) {
      const b = this.birdData[i];
      const a = b.phase + t * b.speed;
      const x = b.cx + Math.cos(a) * b.r;
      const z = b.cz + Math.sin(a) * b.r;
      const y = b.h + Math.sin(t * 0.3 + i) * 1.5;
      // Facing along the circle, banking inward.
      const s = Math.sign(b.speed);
      q.setFromAxisAngle(up, Math.atan2(s * Math.sin(a), -s * Math.cos(a)));
      q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.3 * Math.sign(b.speed)));
      this.m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1.1, 1.1, 1.1));
      this.birds.setMatrixAt(i, this.m);
    }
    this.birds.instanceMatrix.needsUpdate = true;
    this.birds.visible = this.birdData.length > 0;

    // Butterflies wander from flower to flower near the player.
    const amount = layerAmount('butterflies', this.p);
    const want = ctx.mode === 'walk' ? Math.round(this.flyCount * amount) : 0;
    const field = this.field;
    while (this.flyData.length < want) {
      const rnd = Math.random;
      this.flyData.push({ x: cam.x + (rnd() - 0.5) * 20, y: 1, z: cam.z + (rnd() - 0.5) * 20, tx: cam.x, tz: cam.z, phase: rnd() * 10 });
    }
    this.flyData.length = Math.min(this.flyData.length, want);
    for (let i = 0; i < this.flyData.length; i++) {
      const f = this.flyData[i];
      const dx = f.tx - f.x;
      const dz = f.tz - f.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.5 || Math.hypot(f.x - cam.x, f.z - cam.z) > 22) {
        // New target: somewhere lush near the player.
        for (let k = 0; k < 6; k++) {
          const nx = cam.x + (Math.random() - 0.5) * 24;
          const nz = cam.z + (Math.random() - 0.5) * 24;
          if (!field || field.lifeAt(nx, nz) > 0.4) {
            f.tx = nx;
            f.tz = nz;
            break;
          }
        }
        if (Math.hypot(f.x - cam.x, f.z - cam.z) > 26) {
          f.x = cam.x + (Math.random() - 0.5) * 16;
          f.z = cam.z + (Math.random() - 0.5) * 16;
        }
      }
      const sp = 1.4 * ctx.dt;
      const wob = Math.sin(t * 3 + f.phase) * 0.6;
      if (d > 1e-3) {
        f.x += (dx / d) * sp + Math.cos(t * 2 + f.phase) * wob * ctx.dt;
        f.z += (dz / d) * sp + Math.sin(t * 2.3 + f.phase) * wob * ctx.dt;
      }
      const ground = field ? field.heightAt(f.x, f.z) : 0;
      f.y = ground + 0.7 + Math.sin(t * 1.7 + f.phase) * 0.35 + 0.3 * Math.sin(t * 0.5 + f.phase);
      q.setFromAxisAngle(up, Math.atan2(dx, dz));
      this.m.compose(new THREE.Vector3(f.x, f.y, f.z), q, new THREE.Vector3(1.6, 1.6, 1.6));
      this.flies.setMatrixAt(i, this.m);
    }
    this.flies.count = this.flyData.length;
    this.flies.visible = this.flyData.length > 0;
    this.flies.instanceMatrix.needsUpdate = true;

    // Pollen.
    const pu = this.pollenMat.uniforms;
    pu.uTime.value = t;
    pu.uCam.value.copy(cam);
    this.pollen.visible = this.p > 0 && ctx.mode === 'walk';

    // Growth swirl.
    if (this.burstT >= 0) {
      this.burstT += ctx.dt;
      this.burstMat.uniforms.uT.value = this.burstT;
      if (this.burstT > 6) {
        this.burstT = -1;
        this.burst.visible = false;
      }
    }

    // Light shafts in the woods: fixed spots in front of the player, fading as you move.
    const strength = canopyCover(this.p) * (ctx.mode === 'walk' ? 1 : 0);
    this.shaftMat.opacity = 0.11 * smoothstep(0, 0.5, strength);
    const dir = SUN_DIR;
    for (let i = 0; i < this.shafts.length; i++) {
      const s = this.shafts[i];
      if (strength <= 0) {
        s.visible = false;
        continue;
      }
      // Snap shaft spots to a coarse world grid so they stay put as you walk.
      const cell = 9;
      const gx = Math.round(cam.x / cell) + ((i % 3) - 1);
      const gz = Math.round(cam.z / cell) + (Math.floor(i / 3) - 1);
      const h = mulberry32(gx * 7919 + gz * 104729)();
      const x = gx * cell + (h - 0.5) * cell;
      const z = gz * cell + (((h * 13.7) % 1) - 0.5) * cell;
      const ground = field ? field.heightAt(x, z) : 0;
      const len = 24;
      // From the canopy down toward the ground, along the light.
      const mid = new THREE.Vector3(x, ground, z).addScaledVector(dir, len * 0.5);
      s.position.copy(mid);
      // Billboard around the shaft's own axis.
      const axis = dir.clone();
      const toCam = cam.clone().sub(mid);
      const side = new THREE.Vector3().crossVectors(axis, toCam).normalize();
      const normal = new THREE.Vector3().crossVectors(side, axis).normalize();
      const basis = new THREE.Matrix4().makeBasis(side, axis, normal);
      s.quaternion.setFromRotationMatrix(basis);
      const w = 1.2 + h * 2.2;
      s.scale.set(w, len, 1);
      s.visible = h > 0.35;
    }
  }
}
