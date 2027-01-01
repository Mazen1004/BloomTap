// The moment a tree is planted: leaves and sparkles burst from the crown and
// a puff of petals rolls out along the ground. All motion is worked out in
// the vertex shader from one clock.
import * as THREE from 'three';
import { smoothstep } from '../ecology';
import { mulberry32 } from '../logic';
import { fxMaterial } from './toon';
import type { FrameContext, System } from './World';

const VERT = /* glsl */ `
attribute vec4 aDir;  // direction, speed
attribute vec4 aSeed; // kind (0 leaf, 1 sparkle, 2 petal), delay, size, random
uniform vec3 uFrom;
uniform vec3 uFoot;
uniform float uT;
uniform float uSpread;
varying vec2 vQ;
varying float vKind;
varying float vLife;
varying float vRnd;
void main() {
  float kind = aSeed.x;
  float t = uT - aSeed.y;
  float span = kind < 0.5 ? 2.6 : kind < 1.5 ? 1.5 : 2.2;
  float k = clamp(t / span, 0.0, 1.0);
  vec3 p = kind > 1.5 ? uFoot : uFrom;
  float go = (1.0 - exp(-3.2 * max(t, 0.0))) * aDir.w * uSpread;
  p += aDir.xyz * go;
  if (kind < 0.5) {
    p.y -= 0.55 * t * t * 0.9;
    p.xz += vec2(sin(t * 3.0 + aSeed.w * 20.0), cos(t * 2.6 + aSeed.w * 14.0)) * 0.3 * k + uWindDir * t * 0.5;
  } else if (kind > 1.5) {
    p.y += sin(k * 3.1416) * 0.9 * aSeed.w + 0.15;
  } else {
    p.y += t * 0.25;
  }
  if (inField(p.xz)) p.y = max(p.y, sampleField(p.xz).x + 0.06);
  float size = aSeed.z * (kind > 0.5 && kind < 1.5 ? sin(k * 3.1416) : smoothstep(0.0, 0.08, k) * (1.0 - smoothstep(0.75, 1.0, k)));
  if (t < 0.0 || k >= 1.0) size = 0.0;
  vec2 q = position.xy;
  float spin = kind > 0.5 && kind < 1.5 ? aSeed.w * 0.6 : t * (2.0 + 3.0 * aSeed.w) + aSeed.w * 30.0;
  float c = cos(spin), s = sin(spin);
  vec2 r = mat2(c, s, -s, c) * q;
  if (kind < 0.5 || kind > 1.5) r.x *= 0.45 + 0.55 * abs(cos(t * 4.0 + aSeed.w * 9.0));
  vec4 mv = viewMatrix * vec4(p, 1.0);
  mv.xy += r * size;
  vQ = q;
  vKind = kind;
  vLife = k;
  vRnd = aSeed.w;
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = /* glsl */ `
varying vec2 vQ;
varying float vKind;
varying float vLife;
varying float vRnd;
void main() {
  vec2 q = vQ;
  vec3 c;
  float a = 1.0;
  if (vKind > 0.5 && vKind < 1.5) {
    // Four-pointed star with a warm core.
    float d = pow(abs(q.x), 0.55) + pow(abs(q.y), 0.55);
    if (d > 1.0) discard;
    c = mix(cGlow, vec3(1.0, 0.82, 0.35), smoothstep(0.3, 1.0, d));
    c = mix(vec3(1.0), c, smoothstep(0.0, 0.5, d));
  } else {
    // A plump leaf or petal.
    float w = 0.62 * sqrt(max(0.0, 1.0 - q.y * q.y)) * (1.0 - 0.3 * q.y);
    if (abs(q.x) > w) discard;
    c = vKind < 0.5 ? mix(cLeafShade, cLeafLight, 0.45 + 0.55 * vRnd) : mix(cBloomShade, cBloomLight, 0.35 + 0.65 * vRnd);
    c *= 1.0 - 0.16 * smoothstep(0.06, 0.0, abs(q.x));
    c *= 0.9 + 0.2 * q.y;
  }
  gl_FragColor = vec4(c, a);
  #include <colorspace_fragment>
}`;

const N = 170;

export class Bursts implements System {
  private mesh: THREE.Mesh;
  private uT = { value: 99 };
  private uFrom = { value: new THREE.Vector3() };
  private uFoot = { value: new THREE.Vector3() };
  private uSpread = { value: 1 };
  private reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(scene: THREE.Scene) {
    const rnd = mulberry32(64);
    const dir: number[] = [];
    const seed: number[] = [];
    for (let i = 0; i < N; i++) {
      const kind = i % 5 < 2 ? 0 : i % 5 < 4 ? 1 : 2;
      const a = rnd() * Math.PI * 2;
      const y = kind === 2 ? 0 : rnd() * 1.5 - 0.5;
      const s = Math.sqrt(Math.max(0, 1 - Math.min(1, y * y)));
      dir.push(Math.cos(a) * s, y, Math.sin(a) * s, kind === 2 ? 1.1 + rnd() * 0.7 : 0.75 + rnd() * 0.85);
      seed.push(kind, kind === 2 ? 0.25 + rnd() * 0.15 : 0.42 + rnd() * (kind === 1 ? 1.1 : 0.3), kind === 1 ? 0.16 + rnd() * 0.3 : 0.1 + rnd() * 0.1, rnd());
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('aDir', new THREE.InstancedBufferAttribute(new Float32Array(dir), 4));
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(seed), 4));
    g.instanceCount = N;
    this.mesh = new THREE.Mesh(g, fxMaterial({ vertex: VERT, fragment: FRAG, transparent: false, depthWrite: true, uniforms: { uT: this.uT, uFrom: this.uFrom, uFoot: this.uFoot, uSpread: this.uSpread } }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** Burst from a new tree's crown and foot. Skipped when the system asks for less motion. */
  fire(crown: THREE.Vector3, foot: THREE.Vector3, spread: number) {
    if (this.reduced) return;
    this.uFrom.value.copy(crown);
    this.uFoot.value.copy(foot);
    this.uSpread.value = Math.max(1, spread * 0.95);
    this.uT.value = 0;
    this.mesh.visible = true;
  }

  update(ctx: FrameContext) {
    if (!this.mesh.visible) return;
    this.uT.value += ctx.dt;
    if (this.uT.value > 4.5) this.mesh.visible = false;
  }
}

// ---------------------------------------------------------------------------
// The whole month is done: a rainbow over the rock and petals from the sky.

const RAIN_VERT = /* glsl */ `
attribute vec4 aSeed;
uniform float uT;
uniform float uAmount;
varying vec2 vQ;
varying vec3 vTone;
void main() {
  // A box of falling petals that goes where the camera goes.
  vec3 size = vec3(26.0, 15.0, 26.0);
  vec3 p = aSeed.xyz * size + vec3(0.0, -(1.5 + aSeed.w) * uT, 0.0);
  p.xz += vec2(sin(uT * 1.4 + aSeed.w * 30.0), cos(uT * 1.1 + aSeed.w * 50.0)) * 0.5 + uWindDir * uT * 0.6;
  p = mod(p - cameraPosition + size * 0.5, size) - size * 0.5 + cameraPosition;
  float d = distance(p, cameraPosition);
  float s = (0.09 + 0.07 * aSeed.w) * smoothstep(2.0, 4.0, d) * smoothstep(12.5, 9.0, d) * step(aSeed.w, uAmount);
  float spin = uT * (1.5 + 3.0 * aSeed.w) + aSeed.w * 40.0;
  vec2 q = position.xy;
  vec2 r = mat2(cos(spin), sin(spin), -sin(spin), cos(spin)) * q;
  r.x *= 0.3 + 0.7 * abs(cos(spin * 1.3));
  vec4 mv = viewMatrix * vec4(p, 1.0);
  mv.xy += r * s;
  vQ = q;
  vTone = aSeed.w < 0.3 ? vec3(1.0, 0.84, 0.36) : aSeed.w < 0.55 ? vec3(1.0) : mix(cBloomShade, cBloomLight, fract(aSeed.w * 9.0));
  gl_Position = projectionMatrix * mv;
}`;
const RAIN_FRAG = /* glsl */ `
varying vec2 vQ;
varying vec3 vTone;
void main() {
  float w = 0.62 * sqrt(max(0.0, 1.0 - vQ.y * vQ.y)) * (1.0 - 0.3 * vQ.y);
  if (abs(vQ.x) > w) discard;
  gl_FragColor = vec4(vTone * (0.92 + 0.14 * vQ.y), 1.0);
  #include <colorspace_fragment>
}`;
const BOW_VERT = /* glsl */ `varying vec2 vQ; void main() { vQ = position.xy; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }`;
const BOW_FRAG = /* glsl */ `
varying vec2 vQ;
uniform float uBow; // how far it has drawn itself, then how bright
uniform float uFade;
void main() {
  float r = length(vQ);
  float k = (r - 0.8) / 0.2;
  if (k < 0.0 || k > 1.0) discard;
  // Six soft bands, painted rather than smeared.
  float i = clamp(k * 6.0 + 0.5, 0.5, 6.5);
  float b = floor(i) + smoothstep(0.3, 0.7, fract(i)) - 0.5;
  vec3 c = mix(vec3(0.62, 0.5, 0.95), vec3(0.32, 0.72, 1.0), clamp(b, 0.0, 1.0));
  c = mix(c, vec3(0.42, 0.9, 0.55), clamp(b - 1.0, 0.0, 1.0));
  c = mix(c, vec3(1.0, 0.9, 0.38), clamp(b - 2.0, 0.0, 1.0));
  c = mix(c, vec3(1.0, 0.66, 0.32), clamp(b - 3.0, 0.0, 1.0));
  c = mix(c, vec3(1.0, 0.44, 0.48), clamp(b - 4.0, 0.0, 1.0));
  float along = 1.0 - atan(vQ.y, vQ.x) / 3.1416;
  float a = smoothstep(0.0, 0.16, k) * smoothstep(1.0, 0.84, k) * smoothstep(uBow, uBow - 0.08, along) * uFade * 0.72;
  gl_FragColor = vec4(c, a * smoothstep(0.0, 0.3, vQ.y));
  #include <colorspace_fragment>
}`;

export class Finale implements System {
  private t = -1;
  private uT = { value: 0 };
  private uAmount = { value: 0 };
  private uBow = { value: 0 };
  private uFade = { value: 0 };
  private petals: THREE.Mesh;
  private bow: THREE.Mesh;
  private reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(scene: THREE.Scene) {
    const rnd = mulberry32(606);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(Array.from({ length: 900 * 4 }, rnd)), 4));
    g.instanceCount = 900;
    this.petals = new THREE.Mesh(g, fxMaterial({ vertex: RAIN_VERT, fragment: RAIN_FRAG, transparent: false, depthWrite: true, uniforms: { uT: this.uT, uAmount: this.uAmount } }));
    this.bow = new THREE.Mesh(new THREE.RingGeometry(0.79, 1.01, 72, 1, 0, Math.PI), fxMaterial({ vertex: BOW_VERT, fragment: BOW_FRAG, uniforms: { uBow: this.uBow, uFade: this.uFade } }));
    this.bow.position.set(4, -6, -92);
    this.bow.scale.set(88, 55, 1);
    this.bow.renderOrder = -5;
    this.petals.frustumCulled = this.bow.frustumCulled = false;
    scene.add(this.petals, this.bow);
    this.show(false);
  }

  private show(on: boolean) {
    this.bow.visible = on;
    this.petals.visible = on && !this.reduced;
  }

  start() {
    this.t = 0;
    this.show(true);
  }

  setState() {
    this.t = -1;
    this.show(false);
  }

  update(ctx: FrameContext) {
    if (this.t < 0) return;
    const t = (this.t += ctx.dt);
    this.uT.value = t;
    // Drawn from one end to the other; with less motion it only fades in.
    this.uBow.value = this.reduced ? 1.1 : smoothstep(0.6, 2.8, t) * 1.1;
    this.uFade.value = smoothstep(0.3, 2, t) * (1 - smoothstep(13, 19, t));
    this.uAmount.value = smoothstep(0.8, 3, t) * (1 - smoothstep(8, 15, t));
    if (t > 19) this.setState();
  }
}
