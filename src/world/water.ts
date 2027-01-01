// Stylized water: turquoise shallows stepping down to deep blue-green, a
// breathing foam line on the shore, drifting light patterns and glints. The
// pool, the stream and the waterfall share one look.
import * as THREE from 'three';
import { smoothstep } from '../ecology';
import { FALL } from '../layout';
import { POOL_LEVEL, mulberry32, springTide, streamLength, streamPath, waterRadius } from '../logic';
import { heightAt, poolEdge, streamWaterAt, streamWidthAt } from '../terrain';
import { KIND, Model, V, grad, hex, ico, place } from './geo';
import { Instances } from './instances';
import { fxMaterial, toonMaterial } from './toon';
import type { StateContext, System } from './World';

const SURFACE_VERT = /* glsl */ `
attribute vec3 aFlow; // pool: 0, 0, distance past the edge. stream: metres along, how much it is a stream, metres across
varying vec3 vW2;
varying vec3 vFlow;
void main() {
  vW2 = (modelMatrix * vec4(position, 1.0)).xyz;
  vFlow = aFlow;
  gl_Position = projectionMatrix * viewMatrix * vec4(vW2, 1.0);
}`;

const SURFACE_FRAG = /* glsl */ `
varying vec3 vW2;
varying vec3 vFlow;
uniform float uStream;
uniform vec3 uFall; // x, z, strength
uniform vec3 uMouth; // where the stream leaves the pool: x, z, reach
// Distance to the nearest cell border: soft, rounded light patterns.
float cells(vec2 p, float t) {
  vec2 i = floor(p);
  float a = 9.0; float b = 9.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
    vec2 c = i + vec2(x, y);
    float h = bt_hash(c);
    vec2 o = c + 0.5 + 0.36 * vec2(sin(t + h * 6.28), cos(t * 0.9 + h * 12.0));
    float d = distance(p, o);
    if (d < a) { b = a; a = d; } else if (d < b) b = d;
  }
  return b - a;
}
void main() {
  if (uStream < 0.5 && vFlow.z > 0.5) discard;
  float depth = vW2.y - sampleField(vW2.xz).x;
  if (depth < 0.0) discard;
  // Fades in over a pixel or two, so the shore has no steps.
  float shore = smoothstep(0.0, max(fwidth(depth) * 1.6, 0.015), depth);
  float t = uTime;
  vec2 xz = vW2.xz;
  vec2 q = uStream > 0.5 ? vec2(vFlow.z, vFlow.x - t * 0.8) : xz;
  float st = uStream * vFlow.y;
  float shape = smoothstep(0.02, mix(0.95, 0.5, st), depth);
  // Two soft steps from shallow to deep.
  shape = mix(shape, smoothstep(0.2, 0.34, shape) * 0.45 + smoothstep(0.6, 0.76, shape) * 0.55, 0.45);
  vec3 c = mix(cWaterShallow, cWaterDeep, shape * mix(1.0, 0.7, st));
  // Drifting light patterns.
  float w = bt_noise(q * 0.9 + t * 0.15);
  float ce = cells(q * vec2(0.85, 1.15) + w * 1.5, t * 0.7);
  float line = 1.0 - smoothstep(0.02, 0.17, ce);
  float dist = length(vW2 - cameraPosition);
  c = mix(c, mix(cWaterShallow, cFoam, 0.45), line * smoothstep(0.3, 0.7, bt_noise(q * 0.5 + 3.0)) * mix(0.34, 0.12, shape) * (1.0 - smoothstep(14.0, 40.0, dist) * 0.7));
  // The sky, more at a glance.
  vec3 V = normalize(cameraPosition - vW2);
  vec3 N = normalize(vec3((bt_noise(q * 1.6 + t * 0.5) - 0.5) * 0.14, 1.0, (bt_noise(q * 1.6 - t * 0.45 + 7.0) - 0.5) * 0.14));
  float fr = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  vec3 R = reflect(-V, N);
  c = mix(c, btSky(vec3(R.x, abs(R.y), R.z)), fr * 0.26);
  // Glints.
  vec2 g = q * 2.6;
  float tw = bt_hash(floor(g));
  vec2 gp = fract(g) - 0.5;
  float star = max(0.0, 1.0 - 2.4 * (abs(gp.x) + abs(gp.y)) - 34.0 * abs(gp.x * gp.y));
  float blink = pow(max(0.0, sin(t * 1.6 + tw * 40.0)), 14.0);
  c += cGlow * star * blink * step(0.72, tw) * 1.5 * (1.0 - smoothstep(18.0, 34.0, dist));
  float sunny = pow(max(dot(R, uSunDisc), 0.0), 40.0);
  c += cGlow * sunny * 0.45;
  // Foam: a line that hugs the shore and a second one that breathes in and out.
  float n = bt_noise(xz * 2.3 + vec2(t * 0.25, -t * 0.2));
  float d1 = depth + (n - 0.5) * 0.07;
  float foam = 1.0 - smoothstep(0.055, 0.085, d1);
  float reach = 0.19 + 0.06 * sin(t * 0.9 + bt_noise(xz * 0.5) * 6.0);
  float wave = smoothstep(0.045, 0.015, abs(d1 - reach)) * smoothstep(0.36, 0.56, bt_noise(xz * 1.3 + t * 0.1));
  foam = max(foam, wave * 0.75);
  // Streaks carried by the stream.
  if (uStream > 0.5) {
    float s = bt_noise(vec2(vFlow.x * 0.9 - t * 1.5, vFlow.z * 2.6 + bt_noise(xz * 0.6) * 1.2));
    foam = max(foam, smoothstep(0.7, 0.82, s) * 0.55 * st);
  }
  // Rings spreading from the waterfall.
  float fd2 = distance(xz, uFall.xy);
  float ring = sin(fd2 * 5.2 - t * 4.2 + n * 1.6);
  foam = max(foam, smoothstep(0.72, 0.95, ring) * exp(-fd2 * 0.62) * 1.7 * uFall.z);
  foam = max(foam, (1.0 - smoothstep(0.5, 0.95, fd2 / (0.55 + 0.75 * uFall.z) + (n - 0.5) * 0.5)) * uFall.z);
  c = mix(c, cFoam, clamp(foam, 0.0, 1.0) * 0.95);
  float a = mix(0.72, 0.97, smoothstep(0.0, 0.6, depth));
  a = max(a, foam);
  // The pool melts into the stream at its mouth.
  if (uStream < 0.5 && uMouth.z > 0.0) a *= 1.0 - smoothstep(-1.5, -0.1, vFlow.z) * (1.0 - smoothstep(uMouth.z, uMouth.z + 0.9, distance(xz, uMouth.xy)));
  c = btGrade(btHaze(c * mix(vec3(1.0), cSun, 0.35), vW2));
  gl_FragColor = vec4(c, a * shore);
  #include <colorspace_fragment>
}`;

const FALL_VERT = /* glsl */ `
attribute vec2 aUV; // across -1..1, metres down the fall
varying vec2 vUV2;
varying vec3 vW2;
varying vec3 vN2;
void main() {
  vec3 p = position;
  float d = aUV.y;
  p.z += (bt_noise(vec2(aUV.x * 2.4, d * 0.8 - uTime * 2.6)) - 0.5) * 0.16 * smoothstep(0.0, 1.5, d);
  vUV2 = aUV;
  vW2 = p;
  vN2 = normal;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const FALL_FRAG = /* glsl */ `
varying vec2 vUV2;
varying vec3 vW2;
varying vec3 vN2;
uniform float uLength;
uniform float uWidth;
void main() {
  float x = vUV2.x;
  float d = vUV2.y;
  float t = uTime;
  float speed = 1.0 + 0.25 * smoothstep(0.0, 3.0, d);
  float across = x * uWidth;
  float s1 = bt_noise(vec2(across * 3.4, d * 0.55 * speed - t * 2.9));
  float s2 = bt_noise(vec2(across * 7.5 + 5.0, d * 0.8 * speed - t * 3.8));
  float s = s1 * 0.65 + s2 * 0.35;
  // Lively edges, soft over a pixel or two.
  float e = abs(x) + (bt_noise(vec2(d * 1.1 - t * 2.6, sign(x) * 3.0)) - 0.5) * 0.2;
  float a = 1.0 - smoothstep(0.9 - max(fwidth(e) * 1.5, 0.02), 0.9, e);
  if (a <= 0.0) discard;
  float fall = smoothstep(0.3, 1.0, d);
  vec3 c = mix(cWaterShallow, cWaterDeep, 0.24 + smoothstep(0.38, 0.62, s) * mix(0.6, 0.4, fall));
  c = mix(c, cFoam, smoothstep(0.56, 0.7, s) * (0.3 + 0.42 * fall));
  c = mix(c, cFoam, smoothstep(0.66, 0.84, e) * 0.85);
  // White water where it lands and a bright lip where it turns over.
  float low = smoothstep(uLength - 1.5, uLength - 0.1, d + (s - 0.5) * 1.3);
  c = mix(c, cFoam, low * 0.95);
  c = mix(c, cFoam, smoothstep(0.35, 0.0, abs(d - 0.25)) * 0.3);
  // The land's own light: sun on the lip, sky and shade further down the gully.
  c *= mix(cSun, mix(cSun, cShade + cBounce * 0.4, 0.5), smoothstep(0.2, 2.4, d)) * 0.82 + 0.14;
  c = mix(c, btSky(vec3(0.0, 0.25, 1.0)), 0.1);
  gl_FragColor = vec4(btGrade(btHaze(c, vW2)), a);
  #include <colorspace_fragment>
}`;

// Mist at the foot of the fall: a few big soft puffs that swell, drift and fade.
const MIST_VERT = /* glsl */ `
attribute vec4 aAt; // position, random
uniform float uWidth;
varying vec2 vQ;
varying float vA;
void main() {
  vQ = position.xy;
  float k = fract(uTime * (0.16 + 0.08 * aAt.w) + aAt.w * 7.0);
  vec3 p = aAt.xyz + vec3(sin(aAt.w * 30.0) * 0.5 * k, k * (0.8 + aAt.w * 0.7), k * 0.5);
  vA = sin(k * 3.1416);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  mv.xy += position.xy * (0.45 + 0.75 * k) * (0.5 + 0.5 * uWidth);
  gl_Position = projectionMatrix * mv;
}`;
const MIST_FRAG = /* glsl */ `
varying vec2 vQ;
varying float vA;
void main() {
  float r = length(vQ);
  float a = pow(max(0.0, 1.0 - r), 1.6) * vA * 0.34;
  gl_FragColor = vec4(btGrade(mix(cFoam, cSkyLow, 0.35) * mix(vec3(1.0), cSun, 0.5)), a);
  #include <colorspace_fragment>
}`;

function lilyPad(): THREE.BufferGeometry {
  const m = new Model();
  const seg = 18;
  const centre = m.vert(V(0, 0.035, 0), V(0, 1, 0), grad(0.5), { kind: KIND.palm });
  const ring: number[] = [];
  const low: number[] = [];
  for (let i = 0; i <= seg; i++) {
    const a = 0.32 + (i / seg) * (Math.PI * 2 - 0.64);
    const c = Math.cos(a);
    const s = Math.sin(a);
    ring.push(m.vert(V(c * 0.5, 0.065, s * 0.5), V(-c * 0.35, 0.9, -s * 0.35).normalize(), grad(0.82), { kind: KIND.palm }));
    low.push(m.vert(V(c * 0.46, -0.03, s * 0.46), V(c, -0.2, s).normalize(), grad(0.1), { kind: KIND.palm, ao: 0.7 }));
  }
  for (let i = 0; i < seg; i++) m.idx.push(centre, ring[i + 1], ring[i], ring[i], ring[i + 1], low[i], ring[i + 1], low[i + 1], low[i]);
  return m.build();
}
function lotus(): THREE.BufferGeometry {
  const m = new Model();
  for (let k = 0; k < 2; k++) for (let i = 0; i < 7; i++) {
    const a = (i / 7) * 6.283 + k * 0.45;
    const tilt = k ? 1.05 : 0.5;
    const r = k ? 0.1 : 0.16;
    m.add(ico(2), place(V(Math.cos(a) * r, 0.09 + k * 0.06, Math.sin(a) * r), [0, -a, tilt], V(0.13, 0.03, 0.065)), (p) => grad(THREE.MathUtils.clamp(0.25 + p.y * 3.4, 0, 1)), { kind: KIND.bloom });
  }
  m.add(ico(2), place(V(0, 0.13, 0), [0, 0, 0], V(0.055, 0.05, 0.055)), hex('#ffd24a'));
  return m.build();
}

// Lily pads: x, z, size, flower. They appear one by one from the oasis on.
const PADS: [number, number, number, number][] = [
  [-1.9, 1.2, 1.0, 1], [-2.7, 0.2, 0.75, 0], [-1.3, 2.2, 0.62, 0], [2.5, -0.9, 0.9, 1], [3.1, 0.2, 0.68, 0], [-3.3, 1.7, 0.9, 0], [-4.1, 0.6, 0.72, 1], [3.7, -1.8, 0.8, 0], [-4.6, 1.9, 0.64, 0], [-3.4, -2.6, 0.9, 1], [4.3, 1.9, 0.95, 1], [3.4, 2.9, 0.66, 0], [-5.2, -0.9, 0.85, 0], [4.9, 0.4, 0.62, 0],
];

const TOP_Z = -13.2;

export class Water implements System {
  private pool: THREE.Mesh;
  private stream: THREE.Mesh;
  private fall: THREE.Mesh;
  private mist: THREE.Mesh;
  private pads: Instances;
  private flowers: Instances;
  private foam: Instances;
  private key = '';
  private uFall = { value: new THREE.Vector3(FALL.x, FALL.baseZ + 0.25, 0) };
  private uMouth = { value: new THREE.Vector3() };
  private uLength = { value: 5 };
  private uWidth = { value: 1 };

  constructor(scene: THREE.Scene) {
    const mat = (stream: number) => fxMaterial({ vertex: SURFACE_VERT, fragment: SURFACE_FRAG, side: THREE.FrontSide, uniforms: { uStream: { value: stream }, uFall: this.uFall, uMouth: this.uMouth } });
    this.pool = new THREE.Mesh(new THREE.BufferGeometry(), mat(0));
    this.stream = new THREE.Mesh(new THREE.BufferGeometry(), mat(1));
    this.fall = new THREE.Mesh(new THREE.BufferGeometry(), fxMaterial({ vertex: FALL_VERT, fragment: FALL_FRAG, depthWrite: true, uniforms: { uLength: this.uLength, uWidth: this.uWidth } }));
    this.pool.renderOrder = 2;
    this.stream.renderOrder = 1;
    this.fall.renderOrder = 3;
    const puffs = new THREE.InstancedBufferGeometry();
    puffs.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    puffs.setIndex([0, 1, 2, 0, 2, 3]);
    const at = Array.from({ length: 14 }, (_, i) => [FALL.x + (((i * 0.618) % 1) - 0.5) * 2.6, POOL_LEVEL + 0.15, FALL.baseZ + 0.5 + ((i * 0.37) % 1) * 0.5, (i * 0.731) % 1]).flat();
    puffs.setAttribute('aAt', new THREE.InstancedBufferAttribute(new Float32Array(at), 4));
    puffs.instanceCount = 14;
    this.mist = new THREE.Mesh(puffs, fxMaterial({ vertex: MIST_VERT, fragment: MIST_FRAG, uniforms: { uWidth: this.uWidth } }));
    this.mist.renderOrder = 5;
    for (const m of [this.pool, this.stream, this.fall, this.mist]) {
      m.frustumCulled = false;
      scene.add(m);
    }
    const float = toonMaterial({ side: THREE.DoubleSide, vertex: 'W.y += sin(uTime * 1.1 + root.x * 2.0 + root.z) * 0.018; W.xz += vec2(sin(uTime * 0.3 + root.z * 3.0), cos(uTime * 0.27 + root.x * 3.0)) * 0.05; shadowAt = W;' });
    this.pads = new Instances(scene, lilyPad(), float, PADS.length);
    this.flowers = new Instances(scene, lotus(), float, PADS.length);
    // Puffs of white water bobbing at the foot of the fall.
    const ball = new Model().add(ico(3), new THREE.Matrix4(), hex('#ffffff')).build();
    const churn = toonMaterial({
      receive: 0,
      wrap: 1,
      vertex: 'float bob = 0.5 + 0.5 * sin(uTime * (2.4 + tint.x * 2.2) + tint.y * 6.28); W = root + (W - root) * (0.72 + 0.4 * bob); W.y += bob * 0.07; col = cFoam;',
    });
    this.foam = new Instances(scene, ball, churn, 16, { cast: false, receive: false });
  }

  setState(ctx: StateContext) {
    const p = ctx.p;
    const key = p.toFixed(4);
    if (key === this.key) return;
    this.key = key;
    const wet = waterRadius(p) > 0;
    this.pool.visible = this.fall.visible = this.mist.visible = wet;
    const len = streamLength(p);
    this.stream.visible = len > 0;
    for (const i of [this.pads, this.flowers, this.foam]) i.clear();
    if (wet) {
      this.pool.geometry.dispose();
      this.pool.geometry = poolSurface(p);
      const width = 0.42 + 1.15 * smoothstep(0, 0.9, p);
      this.fall.geometry.dispose();
      const { geometry, length } = fallSheet(p, width);
      this.fall.geometry = geometry;
      this.uLength.value = length;
      this.uWidth.value = width;
      this.uFall.value.z = 0.45 + 0.55 * smoothstep(0, 0.8, p);
      PADS.forEach(([x, z, s, bloom], i) => {
        const k = smoothstep(0.1 + i * 0.04, 0.2 + i * 0.045, springTide(p));
        if (k <= 0 || poolEdge(x, z, p) > -0.5) return;
        const at = V(x, POOL_LEVEL, z);
        this.pads.add(at, i * 2.1, s * 1.15 * k, [0.5, (i * 0.37) % 1, 0, 0]);
        if (bloom) this.flowers.add(V(x + 0.08, POOL_LEVEL + 0.05, z), i, 1.15 * k, [0.5, (i * 0.61) % 1, 0, 0]);
      });
      const rnd = mulberry32(3);
      const n = 7 + Math.round(8 * p);
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1) - 0.5) * 2 * (width + 0.15);
        this.foam.add(V(FALL.x + x, POOL_LEVEL - 0.03, FALL.baseZ + 0.2 + rnd() * 0.45 - Math.abs(x) * 0.12), rnd() * 6, 0.16 + rnd() * 0.17, [rnd(), rnd(), 0, 0]);
      }
    }
    for (const i of [this.pads, this.flowers, this.foam]) i.finish();
    this.uMouth.value.z = 0;
    if (len > 0) {
      const mouth = streamPath().find((q) => poolEdge(q.x, q.z, p) > -0.4);
      if (mouth) this.uMouth.value.set(mouth.x, mouth.z, streamWidthAt(mouth.s, p) + 0.3);
      this.stream.geometry.dispose();
      this.stream.geometry = ribbon(len, p);
    }
  }
}

/** A grid over the pool; the land hides what lies beyond the shore. */
function poolSurface(p: number): THREE.BufferGeometry {
  const half = waterRadius(p) * 1.2 + 1.5;
  const z0 = Math.min(-half, FALL.baseZ - 1.6);
  const nx = 40;
  const nz = 44;
  const pos: number[] = [];
  const flow: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const x = -half + (2 * half * i) / nx;
      const z = z0 + ((half - z0) * j) / nz;
      pos.push(x, POOL_LEVEL, z);
      flow.push(0, 0, poolEdge(x, z, p));
      if (i < nx && j < nz) {
        const a = j * (nx + 1) + i;
        idx.push(a, a + nx + 1, a + 1, a + 1, a + nx + 1, a + nx + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aFlow', new THREE.Float32BufferAttribute(flow, 3));
  g.setIndex(idx);
  return g;
}

/** Water surface along the stream from the pool's edge to its end. */
function ribbon(len: number, p: number): THREE.BufferGeometry {
  const pts = streamPath();
  const pos: number[] = [];
  const flow: number[] = [];
  const idx: number[] = [];
  let rows = 0;
  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k];
    const edge = poolEdge(a.x, a.z, p);
    if (edge < -2.4 || a.s > len) continue;
    const q = pts[Math.max(0, k - 1)];
    const b = pts[k + 1];
    const l = Math.hypot(b.x - q.x, b.z - q.z);
    const fx = (b.x - q.x) / l;
    const fz = (b.z - q.z) / l;
    const w = streamWidthAt(a.s, p) + 0.5;
    // Just under the pool where they meet, so the two never fight.
    const y = streamWaterAt(a.s, p) - (edge < 0.8 ? 0.012 : 0);
    for (const s of [-1, 0, 1]) {
      pos.push(a.x - fz * w * s, y, a.z + fx * w * s);
      flow.push(a.s, smoothstep(0, 4.5, edge), w * s);
    }
    if (rows > 0) {
      const i = rows * 3;
      for (const c of [0, 1]) idx.push(i - 3 + c, i - 2 + c, i + c, i + c, i - 2 + c, i + 1 + c);
    }
    rows++;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aFlow', new THREE.Float32BufferAttribute(flow, 3));
  g.setIndex(idx);
  return g;
}

/** The sheet of falling water: along the top of the rock, over the lip, down into the pool. */
function fallSheet(p: number, width: number): { geometry: THREE.BufferGeometry; length: number } {
  const top = heightAt(FALL.x, -12, p) + 0.16;
  const line: [number, number][] = [];
  for (let i = 0; i <= 4; i++) line.push([TOP_Z + ((FALL.topZ - TOP_Z) * i) / 4, top - 0.02 * i]);
  const drop = top - POOL_LEVEL + 0.25;
  for (let i = 1; i <= 16; i++) {
    const t = i / 16;
    line.push([FALL.topZ + (FALL.baseZ - FALL.topZ) * Math.pow(t, 0.62), top - 0.08 - drop * Math.pow(t, 1.7)]);
  }
  const cols = 10;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  let run = -(FALL.topZ - TOP_Z);
  line.forEach(([z, y], j) => {
    if (j > 0) run += Math.hypot(z - line[j - 1][0], y - line[j - 1][1]);
    const w = width * (1 + 0.14 * smoothstep(0, 4, run));
    for (let i = 0; i <= cols; i++) {
      const x = (i / cols) * 2 - 1;
      // Bulges forward in the middle.
      pos.push(FALL.x + x * w, y, z + (1 - x * x) * 0.2 * smoothstep(-0.5, 1.5, run));
      uv.push(x, run);
    }
    if (j > 0) for (let i = 0; i < cols; i++) {
      const a = (j - 1) * (cols + 1) + i;
      idx.push(a, a + cols + 1, a + 1, a + 1, a + cols + 1, a + cols + 2);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aUV', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return { geometry: g, length: run };
}
