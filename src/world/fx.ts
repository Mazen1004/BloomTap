// The moment a tree is planted: leaves and sparkles burst from the crown and
// a puff of petals rolls out along the ground. All motion is worked out in
// the vertex shader from one clock.
import * as THREE from 'three';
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
