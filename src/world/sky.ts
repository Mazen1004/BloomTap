// Gradient sky with a soft stylized sun, big puffy clouds made of real
// geometry, and the one light that casts shadows.
import * as THREE from 'three';
import { mulberry32 } from '../logic';
import type { TierSettings } from '../quality';
import { V, ico, wobble } from './geo';
import { mood } from './palette';
import { fxMaterial, shared } from './toon';
import type { FrameContext, System } from './World';

/** Compass directions, degrees clockwise from north (the way the start view looks). */
const LIGHT_AZIMUTH = 112;
const DISC_AZIMUTH = 21;

function direction(azimuth: number, elevation: number, out: THREE.Vector3): THREE.Vector3 {
  const a = THREE.MathUtils.degToRad(azimuth);
  const e = THREE.MathUtils.degToRad(elevation);
  return out.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
}

const DOME_FRAG = /* glsl */ `
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  vec3 c = btSky(vec3(d.x, max(d.y, 0.0), d.z));
  // The sun: a soft-edged disc in two rings of glow.
  float a = acos(clamp(dot(d, uSunDisc), -1.0, 1.0));
  c = mix(c, cGlow, (1.0 - smoothstep(0.05, 0.13, a)) * 0.35);
  c = mix(c, cGlow, (1.0 - smoothstep(0.068, 0.073, a)) * 0.4);
  c = mix(c, cSunDisc, 1.0 - smoothstep(0.043, 0.047, a));
  // Long, thin painted streaks high up.
  vec2 q = d.xz / max(d.y + 0.12, 0.05);
  float s = bt_noise(vec2(q.x * 0.9 + q.y * 0.35 + uTime * 0.004, q.y * 3.2)) * 0.6 + bt_noise(vec2(q.x * 2.1, q.y * 6.5) + 9.0) * 0.4;
  c = mix(c, cCloudLight, smoothstep(0.6, 0.78, s) * smoothstep(0.12, 0.4, d.y) * 0.28);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

const CLOUD_VERT = /* glsl */ `
attribute float aUp;
varying vec3 vN2;
varying vec3 vW2;
varying float vUp;
void main() {
  mat4 M = modelMatrix * instanceMatrix;
  vec4 w = M * vec4(position, 1.0);
  vW2 = w.xyz;
  vN2 = normalize(mat3(M) * normal);
  vUp = aUp;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const CLOUD_FRAG = /* glsl */ `
varying vec3 vN2;
varying vec3 vW2;
varying float vUp;
void main() {
  vec3 N = normalize(vN2);
  vec3 toSun = normalize(mix(uSunDir, uSunDisc, 0.5) + vec3(0.0, 0.45, 0.0));
  float h = dot(N, toSun) * 0.5 + 0.5;
  float lit = smoothstep(0.34, 0.62, h) * 0.7 + smoothstep(0.1, 0.9, vUp) * 0.3;
  vec3 c = mix(cCloudShade, cCloudLight, lit);
  vec3 V = normalize(cameraPosition - vW2);
  c += cGlow * pow(1.0 - max(dot(N, V), 0.0), 2.5) * 0.18;
  vec3 dir = -V;
  float low = 1.0 - smoothstep(0.03, 0.3, dir.y);
  c = mix(c, btSky(vec3(dir.x, max(dir.y, 0.0), dir.z)), 0.12 + low * 0.5);
  gl_FragColor = vec4(btGrade(c), 1.0);
  #include <colorspace_fragment>
}`;

function cloudGeometry(seed: number, detail: number): THREE.BufferGeometry {
  const rnd = mulberry32(seed);
  const pos: number[] = [];
  const nor: number[] = [];
  const up: number[] = [];
  const idx: number[] = [];
  const g = ico(detail);
  const n = 7 + Math.floor(rnd() * 3);
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * 2 - 1;
    const big = 1 - 0.62 * Math.abs(t) ** 1.4;
    const r = V(9 + 5 * rnd(), 7 + 4 * rnd(), 8 + 3 * rnd()).multiplyScalar(0.55 + 0.75 * big);
    const c = V(t * 26 + (rnd() - 0.5) * 5, r.y * 0.45 + big * rnd() * 7, (rnd() - 0.5) * 10);
    const base = pos.length / 3;
    const gp = g.attributes.position;
    for (let k = 0; k < gp.count; k++) {
      const u = V().fromBufferAttribute(gp, k);
      const lump = 1 + 0.06 * wobble(u, 3, seed + i);
      const p = V(c.x + u.x * r.x * lump, c.y + u.y * r.y * lump, c.z + u.z * r.z * lump);
      // Flat underneath.
      const floor = -1.2;
      const nn = V(u.x / r.x, u.y / r.y, u.z / r.z).normalize();
      if (p.y < floor) {
        p.y = floor + (p.y - floor) * 0.16;
        nn.lerp(V(0, -1, 0), 0.6).normalize();
      }
      // Normals lean to the whole cloud, for one soft mass.
      nn.lerp(V(p.x / 30, p.y / 14 - 0.1, p.z / 14).normalize(), 0.35).normalize();
      pos.push(p.x, p.y, p.z);
      nor.push(nn.x, nn.y, nn.z);
      up.push(THREE.MathUtils.clamp((p.y + 2) / 20, 0, 1));
    }
    for (let k = 0; k < g.index!.count; k++) idx.push(base + g.index!.getX(k));
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('aUp', new THREE.Float32BufferAttribute(up, 1));
  out.setIndex(idx);
  return out;
}

// [azimuth°, distance, height, scale, turn] placed for the start view first, then all round.
const CLOUDS: [number, number, number, number, number][] = [
  [-27, 330, 92, 1.25, 0.2],
  [-6, 430, 74, 1.0, -0.1],
  [5, 380, 118, 0.95, 0.1],
  [40, 360, 104, 1.2, -0.3],
  [-52, 380, 124, 1.3, 0.2],
  [75, 400, 110, 1.1, 0],
  [105, 350, 84, 1.3, 0.3],
  [140, 400, 130, 1.2, 0],
  [172, 360, 90, 1.3, 0.1],
  [205, 420, 120, 1.1, -0.2],
  [238, 350, 95, 1.3, 0.2],
  [275, 400, 134, 1.2, 0],
  [-80, 360, 88, 1.15, 0.1],
  [28, 480, 66, 0.9, 0],
];

export class SkySystem implements System {
  readonly light = new THREE.DirectionalLight(0xffffff, 1);
  private dome: THREE.Mesh;
  private clouds = new THREE.Group();

  constructor(scene: THREE.Scene) {
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(1900, 48, 24),
      fxMaterial({
        transparent: false,
        side: THREE.BackSide,
        vertex: /* glsl */ `varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0); }`,
        fragment: DOME_FRAG,
      }),
    );
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -10;
    scene.add(this.dome, this.clouds, this.light, this.light.target);
    this.light.castShadow = true;
  }

  setTier(t: TierSettings) {
    for (const m of this.clouds.children as THREE.InstancedMesh[]) {
      m.geometry.dispose();
      m.dispose();
    }
    this.clouds.clear();
    const mat = fxMaterial({ transparent: false, depthWrite: true, side: THREE.FrontSide, vertex: CLOUD_VERT, fragment: CLOUD_FRAG });
    for (let v = 0; v < 3; v++) {
      const list = CLOUDS.filter((_, i) => i % 3 === v);
      const mesh = new THREE.InstancedMesh(cloudGeometry(40 + v * 7, t.tier === 'low' ? 2 : 3), mat, list.length);
      list.forEach(([az, d, h, s, turn], i) => {
        const a = THREE.MathUtils.degToRad(az);
        mesh.setMatrixAt(i, new THREE.Matrix4().compose(V(Math.sin(a) * d, h, -Math.cos(a) * d), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -a + turn, 0)), V(s * 1.35, s, s)));
      });
      mesh.frustumCulled = false;
      this.clouds.add(mesh);
    }
    const l = this.light;
    l.castShadow = t.shadows;
    if (l.shadow.mapSize.x !== t.shadowMapSize) {
      l.shadow.mapSize.set(t.shadowMapSize, t.shadowMapSize);
      l.shadow.map?.dispose();
      l.shadow.map = null;
    }
    this.reach = t.shadowReach;
    this.air = null;
    l.shadow.camera.near = 1;
    l.shadow.camera.far = 190;
    l.shadow.bias = -0.0006;
    l.shadow.normalBias = 0.09;
    l.shadow.radius = t.tier === 'high' ? 1.7 : 1.3;
  }

  /** From the air the shadow box covers the whole map, and the air is clearer. */
  private frame(air: boolean) {
    if (air === this.air) return;
    this.air = air;
    const e = air ? 62 : this.reach;
    const cam = this.light.shadow.camera;
    cam.left = cam.bottom = -e;
    cam.right = cam.top = e;
    cam.updateProjectionMatrix();
    shared.uShadowReach.value = e * (air ? 1.4 : 0.95);
  }
  private air: boolean | null = null;
  private reach = 40;

  setState() {
    direction(LIGHT_AZIMUTH, mood.elevation, shared.uSunDir.value);
    direction(DISC_AZIMUTH, mood.elevation * 0.2 + 9.5, shared.uSunDisc.value);
  }

  update(ctx: FrameContext) {
    this.clouds.rotation.y = ctx.time * 0.0009;
    // The shadow box sits a little ahead of the player, snapped to whole
    // texels so shadow edges don't crawl while walking.
    const air = ctx.mode !== 'walk';
    this.frame(air);
    shared.uHaze.value += ((air ? mood.haze * 0.3 : mood.haze) - shared.uHaze.value) * (ctx.dt > 0 ? Math.min(1, ctx.dt * 2) : 1);
    const l = this.light;
    const f = ctx.camera.getWorldDirection(V());
    f.y = 0;
    f.normalize().multiplyScalar(shared.uShadowReach.value * 0.55);
    const focus = ctx.mode === 'walk' ? ctx.player.clone().add(f) : V();
    const texel = (l.shadow.camera.right * 2) / l.shadow.mapSize.x;
    const dir = shared.uSunDir.value;
    const q = new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), dir);
    const local = focus.applyQuaternion(q.clone().invert());
    local.x = Math.round(local.x / texel) * texel;
    local.y = Math.round(local.y / texel) * texel;
    const at = local.applyQuaternion(q);
    l.target.position.copy(at);
    l.position.copy(at).addScaledVector(dir, 95);
    l.target.updateMatrixWorld();
  }
}
