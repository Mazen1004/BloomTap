// Things that move: birds, butterflies, drifting motes and fireflies,
// falling petals, sunbeams, a family of ducks, a frog, a jumping fish, a
// tumbleweed, and the old tortoise whose shell greens with the month.
import * as THREE from 'three';
import { birdCount, layerAmount, smoothstep } from '../ecology';
import { OLD_TREE } from '../layout';
import { POOL_LEVEL, mulberry32, waterRadius } from '../logic';
import type { TierSettings } from '../quality';
import { poolEdge } from '../terrain';
import type { Field } from './field';
import { KIND, Model, V, crown, grad, hex, ico, place } from './geo';
import { Instances } from './instances';
import { WINGS } from './palette';
import { fxMaterial, toonMaterial } from './toon';
import type { FrameContext, StateContext, System } from './World';

// ---------------------------------------------------------------------------
// Models

/** Wing parts carry their distance along the wing in aDat.w (signed by side). */
function birdModel(): THREE.BufferGeometry {
  const m = new Model();
  m.add(ico(2), place(V(0, 0, 0), [0, 0, 0], V(0.13, 0.12, 0.3)), (_, n) => grad(0.55 + 0.45 * n.y), { kind: KIND.petal });
  m.add(ico(2), place(V(0, 0.06, -0.28), [0, 0, 0], 0.11), (_, n) => grad(0.7 + 0.3 * n.y), { kind: KIND.petal });
  m.add(new THREE.ConeGeometry(0.035, 0.12, 6), place(V(0, 0.05, -0.42), [-Math.PI / 2, 0, 0]), hex('#ffb03a'));
  m.add(ico(1), place(V(0, 0.01, 0.4), [0.1, 0, 0], V(0.1, 0.02, 0.18)), grad(0.3), { kind: KIND.petal });
  for (const s of [-1, 1]) {
    const base = m.count;
    for (let i = 0; i <= 5; i++) {
      const t = i / 5;
      const c = 0.2 * Math.pow(1 - t, 0.5) + 0.03;
      const z = 0.16 * t * t;
      for (const e of [-1, 1]) m.vert(V(s * (0.08 + t * 0.62), 0.03, z + e * c * 0.75 - 0.03), V(0, 1, 0), grad(0.95 - 0.55 * t), { kind: KIND.petal, rand: s * t });
    }
    for (let i = 0; i < 5; i++) {
      const a = base + i * 2;
      m.idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
  }
  return m.build();
}

function butterflyModel(): THREE.BufferGeometry {
  const m = new Model();
  m.add(ico(1), place(V(0, 0, 0), [0, 0, 0], V(0.014, 0.014, 0.075)), hex('#5a3a52'));
  m.add(ico(1), place(V(0, 0.01, -0.075), [0, 0, 0], 0.02), hex('#5a3a52'));
  for (const s of [-1, 1]) {
    // Rounded fore and hind wings, with a dark rim and a pale spot.
    for (const [cx, cz, rx, rz, turn] of [[0.105, -0.045, 0.11, 0.078, -0.5], [0.08, 0.06, 0.078, 0.062, 0.55]] as const) {
      const pt = (a: number, k: number) => {
        const x = Math.cos(a) * rx * k;
        const z = Math.sin(a) * rz * k;
        return V(s * (cx + x * Math.cos(turn) - z * Math.sin(turn)), 0, cz + x * Math.sin(turn) + z * Math.cos(turn));
      };
      const n = 12;
      const layer = (k0: number, k1: number, paint: THREE.Color, kind: number, y: number) => {
        const base = m.count;
        for (let i = 0; i <= n; i++) {
          const a = (i / n) * Math.PI * 2;
          for (const k of [k0, k1]) {
            const p = pt(a, k);
            p.y = y;
            m.vert(p, V(0, 1, 0), paint, { kind, rand: p.x });
          }
        }
        for (let i = 0; i < n; i++) {
          const a = base + i * 2;
          m.idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
        }
      };
      layer(0.0, 0.8, grad(0.95), KIND.petal, 0);
      layer(0.8, 1.0, hex('#6a4264'), 0, 0);
      layer(0.0, 0.26, hex('#fff6dc'), 0, 0.004);
    }
  }
  return m.build();
}

function duck(baby: boolean): THREE.BufferGeometry {
  const m = new Model();
  const body = baby ? ['#ffc93e', '#fff09a'] : ['#e8dcea', '#ffffff'];
  const paint = (lo: string, hi: string) => (_: THREE.Vector3, n: THREE.Vector3) => hex(lo).lerp(hex(hi), THREE.MathUtils.clamp(0.5 + n.y * 0.6, 0, 1));
  m.add(ico(3), place(V(0, 0.1, 0.02), [0.06, 0, 0], V(0.2, 0.17, 0.3)), paint(body[0], body[1]));
  m.add(ico(2), place(V(0, 0.2, 0.3), [-0.7, 0, 0], V(0.08, 0.05, 0.13)), paint(body[0], body[1]));
  const big = baby ? 1.25 : 1;
  m.add(ico(3), place(V(0, 0.38, -0.2), [0, 0, 0], V(0.125, 0.125, 0.13).multiplyScalar(big)), paint(body[0], body[1]));
  m.add(ico(2), place(V(0, 0.26, -0.18), [0.2, 0, 0], V(0.085, 0.15, 0.09)), paint(body[0], body[1]));
  m.add(ico(2), place(V(0, 0.355, -0.35), [0.1, 0, 0], V(0.065, 0.026, 0.09)), hex('#ff9636'));
  for (const s of [-1, 1]) {
    m.add(ico(2), place(V(s * 0.095 * big, 0.41, -0.275), [0, 0, 0], 0.022 * big), hex('#3a2c48'));
    m.add(ico(2), place(V(s * 0.17, 0.15, 0.06), [0.1, s * 0.12, s * -0.1], V(0.05, 0.1, 0.19)), paint(baby ? '#ffbd2e' : '#cfc3e0', body[1]));
  }
  return m.build();
}

function frogModel(): THREE.BufferGeometry {
  const m = new Model();
  const skin = (_: THREE.Vector3, n: THREE.Vector3) => hex('#3fae52').lerp(hex('#b6f06a'), THREE.MathUtils.clamp(0.4 + n.y * 0.6, 0, 1));
  m.add(ico(3), place(V(0, 0.13, 0), [0.35, 0, 0], V(0.16, 0.12, 0.19)), skin);
  m.add(ico(2), place(V(0, 0.1, -0.1), [0, 0, 0], V(0.12, 0.08, 0.1)), hex('#f3ffc4'));
  for (const s of [-1, 1]) {
    m.add(ico(2), place(V(s * 0.085, 0.26, -0.1), [0, 0, 0], 0.055), skin);
    m.add(ico(2), place(V(s * 0.098, 0.27, -0.135), [0, 0, 0], V(0.034, 0.038, 0.026)), hex('#ffffff'));
    m.add(ico(1), place(V(s * 0.1, 0.272, -0.158), [0, 0, 0], 0.017), hex('#2b2340'));
    m.add(ico(2), place(V(s * 0.16, 0.07, 0.07), [0, s * 0.5, 0], V(0.07, 0.065, 0.13)), skin);
    m.add(ico(1), place(V(s * 0.13, 0.03, -0.14), [0, 0, 0], V(0.05, 0.025, 0.06)), skin);
  }
  return m.build();
}

/** The old tortoise. Its shell carries moss, then grass and flowers. */
function tortoise(p: number): THREE.BufferGeometry {
  const m = new Model();
  const skin = (_: THREE.Vector3, n: THREE.Vector3) => hex('#a8824e').lerp(hex('#eccf8c'), THREE.MathUtils.clamp(0.4 + n.y * 0.6, 0, 1));
  const green = smoothstep(0.02, 0.6, p);
  const lo = hex('#a0553e').lerp(hex('#4f9a4a'), green * 0.75);
  const hi = hex('#f2a866').lerp(hex('#b9e26a'), green * 0.75);
  // Dome, with raised plates.
  m.add(ico(4), place(V(0, 0.27, 0), [0, 0, 0], V(0.38, 0.31, 0.45)), (q, n) => lo.clone().lerp(hi, THREE.MathUtils.clamp(0.1 + n.y * 0.45, 0, 1)).multiplyScalar(0.9 + 0.1 * Math.min(1, q.y * 2)));
  const plates: [number, number][] = [[0, 0]];
  for (let i = 0; i < 6; i++) plates.push([0.72, (i / 6) * 6.283]);
  for (let i = 0; i < 9; i++) plates.push([1.22, (i / 9) * 6.283 + 0.2]);
  for (const [e, a] of plates) {
    const n = V(Math.sin(e) * Math.cos(a), Math.cos(e), Math.sin(e) * Math.sin(a));
    const at = V(n.x * 0.375, 0.27 + n.y * 0.305, n.z * 0.445);
    const nn = V(n.x / 0.38, n.y / 0.31, n.z / 0.45).normalize();
    m.add(new THREE.CylinderGeometry(0.1, 0.135, 0.06, 6), new THREE.Matrix4().compose(at, new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), nn), V(1, 1, 1)), (_, q) => lo.clone().lerp(hi, THREE.MathUtils.clamp(0.45 + q.y * 0.55, 0, 1)));
  }
  m.add(new THREE.TorusGeometry(0.4, 0.05, 8, 24), place(V(0, 0.17, 0), [Math.PI / 2, 0, 0], V(1, 1.14, 1)), hex('#e9b878'));
  // Head, legs, tail.
  m.add(ico(3), place(V(0, 0.3, -0.63), [0, 0, 0], V(0.13, 0.13, 0.155)), skin);
  m.add(ico(2), place(V(0, 0.22, -0.47), [0.4, 0, 0], V(0.085, 0.09, 0.15)), skin);
  for (const s of [-1, 1]) {
    m.add(ico(2), place(V(s * 0.085, 0.34, -0.715), [0, 0, 0], V(0.03, 0.038, 0.03)), hex('#35284a'));
    m.add(ico(1), place(V(s * 0.092, 0.354, -0.738), [0, 0, 0], 0.01), hex('#ffffff'));
    m.add(ico(1), place(V(s * 0.1, 0.285, -0.71), [0, 0, 0], V(0.028, 0.018, 0.02)), hex('#ffa08a'));
    for (const z of [-0.28, 0.27]) m.add(ico(2), place(V(s * 0.3, 0.1, z), [0, 0, s * 0.25], V(0.1, 0.14, 0.115)), skin);
  }
  m.add(new THREE.ConeGeometry(0.04, 0.14, 6), place(V(0, 0.14, 0.52), [1.9, 0, 0]), hex('#d9b273'));
  if (p > 0.08) {
    // A little garden on its back.
    const k = smoothstep(0.05, 0.9, p);
    const s = 0.1 + 0.1 * k;
    crown(m, m, [{ c: V(0, 0.6, 0.02), r: V(s * 1.25, s * 0.6, s * 1.35) }, { c: V(0.13, 0.55, 0.16), r: V(s * 0.8, s * 0.5, s * 0.8) }, { c: V(-0.13, 0.56, -0.1), r: V(s * 0.8, s * 0.5, s * 0.8) }], { kind: KIND.leaf2, seed: 3, detail: 2, leaves: 60, leafSize: 0.1, sway: 0.02, accent: { kind: KIND.bloom, share: 0.35 * k } });
  }
  return m.build();
}

function tumbleweed(): THREE.BufferGeometry {
  const m = new Model();
  const rnd = mulberry32(12);
  for (let i = 0; i < 16; i++) {
    const axis = V(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize();
    const u = V().crossVectors(axis, V(0.3, 1, 0.2)).normalize();
    const w = V().crossVectors(axis, u);
    const r = 0.26 + rnd() * 0.2;
    const from = rnd() * 6;
    const pts = Array.from({ length: 12 }, (_, k) => {
      const a = from + (k / 11) * 4.6;
      const rr = r * (0.85 + 0.25 * Math.sin(a * 2.3 + i));
      return V().addScaledVector(u, Math.cos(a) * rr).addScaledVector(w, Math.sin(a) * rr).addScaledVector(axis, 0.1 * Math.sin(a * 1.7));
    });
    m.tube(pts, pts.map((_, k) => 0.02 - 0.008 * (k / 11)), 5, (t) => hex('#a8683c').lerp(hex('#f2c27c'), 0.3 + 0.6 * t));
  }
  return m.build();
}

function fishModel(): THREE.BufferGeometry {
  const m = new Model();
  const c = (_: THREE.Vector3, n: THREE.Vector3) => hex('#fff0d0').lerp(hex('#ff7f4a'), THREE.MathUtils.clamp(0.5 + n.y * 0.9, 0, 1));
  m.add(ico(3), place(V(), [0, 0, 0], V(0.07, 0.11, 0.24)), c);
  m.add(ico(1), place(V(0, 0.02, 0.28), [0.5, 0, 0], V(0.015, 0.06, 0.12)), hex('#ffa05c'));
  m.add(ico(1), place(V(0, -0.03, 0.28), [-0.5, 0, 0], V(0.015, 0.06, 0.12)), hex('#ffa05c'));
  m.add(ico(1), place(V(0, 0.12, 0.02), [0.4, 0, 0], V(0.012, 0.06, 0.1)), hex('#ffa05c'));
  for (const s of [-1, 1]) m.add(ico(1), place(V(s * 0.055, 0.03, -0.15), [0, 0, 0], 0.02), hex('#35284a'));
  return m.build();
}

// ---------------------------------------------------------------------------
// Shaders

const WING_TURN = /* glsl */ `
vec3 lp = position;
`;

const BIRD_VERT = WING_TURN + /* glsl */ `
{
  float R = tint.w;
  float ph = root.y * 1.7 + root.x;
  float sp = 5.5 / R;
  float a = uTime * sp + ph;
  vec2 dirv = vec2(-sin(a), cos(a));
  float s = length(vec3(instanceMatrix[0]));
  float beat = sin(uTime * 7.0 + ph * 3.0);
  // Flap a few beats, then glide.
  float glide = smoothstep(-0.2, 0.3, sin(uTime * 0.7 + ph * 5.0));
  float w = abs(aDat.w);
  lp.y += w * (0.12 + beat * 0.36 * glide);
  lp.x *= 1.0 - w * 0.12 * abs(beat) * glide;
  vec3 f = vec3(dirv.x, 0.0, dirv.y);
  vec3 r = vec3(-f.z, 0.0, f.x);
  float bank = 0.35;
  vec3 up = normalize(vec3(0.0, 1.0, 0.0) + r * bank);
  r = normalize(cross(f, up));
  vec3 c = root + vec3(cos(a) * R, sin(a * 2.0 + ph) * 1.4, sin(a) * R * 0.8);
  W = c + (r * lp.x + up * lp.y - f * lp.z) * s;
  N = normalize(r * normal.x + up * normal.y - f * normal.z);
  dat.w = 0.0;
  shadowAt = W;
}`;

const BUTTERFLY_VERT = WING_TURN + /* glsl */ `
{
  float tile = 26.0;
  float ph = root.y;
  vec2 home = root.xz + tile * floor((uPlayer.xz - root.xz) / tile + 0.5);
  float t = uTime * 0.55 + ph * 20.0;
  vec2 o = vec2(sin(t) + 0.5 * sin(t * 2.3 + 1.0), cos(t * 0.9) + 0.5 * cos(t * 1.9)) * 1.1;
  vec2 v = vec2(cos(t) + 1.15 * cos(t * 2.3 + 1.0), -0.9 * sin(t * 0.9) - 0.95 * sin(t * 1.9));
  vec2 xz = home + o;
  vec4 F = sampleField(xz);
  float y = max(F.x, uPoolLevel) + 0.55 + 0.35 * sin(t * 2.7) + 0.4 * ph;
  float fl = sin(uTime * 13.0 + ph * 60.0) * 0.5 + 0.35;
  float wg = position.x;
  lp.x = wg * cos(fl * 1.25);
  lp.y = position.y + abs(wg) * sin(fl * 1.25);
  vec2 dv = normalize(v);
  vec3 f = vec3(dv.x, 0.0, dv.y);
  vec3 r = vec3(-f.z, 0.0, f.x);
  float s = 1.35 * smoothstep(0.35, 0.55, F.y) * (1.0 - smoothstep(tile * 0.38, tile * 0.48, distance(xz, uPlayer.xz))) * smoothstep(1.2, 2.2, distance(xz, uPlayer.xz));
  W = vec3(xz.x, y, xz.y) + (r * lp.x + vec3(0.0, 1.0, 0.0) * lp.y - f * lp.z) * s;
  N = vec3(0.0, 1.0, 0.0);
  dat.w = 0.0;
  shadowAt = W;
}`;

// Motes: warm dust in the desert, pollen over the meadow, blinking fireflies low in the woods.
const MOTE_VERT = /* glsl */ `
attribute vec4 aSeed;
varying vec2 vQ;
varying float vA;
varying float vFly;
void main() {
  float tile = 22.0;
  vec3 h = vec3(aSeed.x * tile, aSeed.y, aSeed.z * tile);
  float t = uTime;
  h.xz += uWindDir * t * (0.25 + 0.3 * aSeed.w) + vec2(sin(t * 0.5 + aSeed.w * 30.0), cos(t * 0.43 + aSeed.y * 30.0)) * 0.6;
  vec2 c = uPlayer.xz;
  vec2 xz = h.xz + tile * floor((c - h.xz) / tile + 0.5);
  float fly = step(0.62, aSeed.w) * smoothstep(0.45, 0.7, uProgress);
  float y = sampleField(xz).x + mix(0.4 + aSeed.y * 3.6, 0.3 + aSeed.y * 1.3, fly) + 0.25 * sin(t * 0.8 + aSeed.x * 40.0);
  vec3 p = vec3(xz.x, max(y, uPoolLevel + 0.2), xz.y);
  float d = distance(p, cameraPosition);
  float blink = mix(0.55 + 0.45 * sin(t * 1.1 + aSeed.y * 50.0), pow(0.5 + 0.5 * sin(t * 1.9 + aSeed.y * 60.0), 3.0), fly);
  vA = blink * smoothstep(1.2, 3.0, d) * (1.0 - smoothstep(tile * 0.36, tile * 0.48, distance(xz, c)));
  vFly = fly;
  vQ = position.xy;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  mv.xy += position.xy * mix(0.022 + 0.022 * aSeed.w, 0.13, fly);
  gl_Position = projectionMatrix * mv;
}`;
const MOTE_FRAG = /* glsl */ `
varying vec2 vQ;
varying float vA;
varying float vFly;
void main() {
  float r = length(vQ);
  float a = mix(smoothstep(1.0, 0.25, r) * 0.55, pow(max(0.0, 1.0 - r), 2.2) * 0.9 + smoothstep(0.28, 0.16, r), vFly);
  vec3 c = mix(mix(cGlow, vec3(1.0), 0.4), vec3(0.95, 1.0, 0.45), vFly);
  gl_FragColor = vec4(c, a * vA);
  #include <colorspace_fragment>
}`;

// Petals let go by the Old Tree.
const PETAL_VERT = /* glsl */ `
attribute vec4 aSeed;
uniform vec3 uTop;
uniform float uShare;
varying vec2 vQ;
varying float vR;
void main() {
  float span = 7.0 + aSeed.w * 4.0;
  float k = fract(uTime / span + aSeed.x);
  float cycle = floor(uTime / span + aSeed.x);
  vec2 off = vec2(bt_hash(vec2(aSeed.y * 91.0, cycle)) - 0.5, bt_hash(vec2(aSeed.z * 57.0, cycle)) - 0.5) * 7.0;
  vec3 p = uTop + vec3(off.x, 0.0, off.y);
  p.xz += uWindDir * k * 7.0 + vec2(sin(k * 21.0 + aSeed.w * 9.0), cos(k * 17.0 + aSeed.w * 7.0)) * 0.5;
  float g = max(sampleField(p.xz).x, uPoolLevel) + 0.04;
  p.y = max(g, uTop.y - k * 9.5 + 0.3 * sin(k * 30.0));
  float s = 0.1 * step(aSeed.z, uShare) * smoothstep(0.0, 0.05, k) * (1.0 - smoothstep(0.92, 1.0, k));
  float a = uTime * (1.0 + aSeed.w) + aSeed.y * 40.0;
  if (p.y <= g + 0.001) a = aSeed.y * 40.0;
  vec3 u = normalize(vec3(cos(a), 0.35 * sin(a * 1.3), sin(a)));
  vec3 v = normalize(cross(u, vec3(0.3 * sin(a * 0.7), 1.0, 0.2)));
  p += (u * position.x * 0.7 + v * position.y) * s;
  vQ = position.xy;
  vR = aSeed.w;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const PETAL_FRAG = /* glsl */ `
varying vec2 vQ;
varying float vR;
void main() {
  if (length(vQ) > 1.0) discard;
  gl_FragColor = vec4(mix(cBloomShade, cBloomLight, 0.35 + 0.65 * vR) * (0.94 + 0.08 * vQ.y), 1.0);
  #include <colorspace_fragment>
}`;

// Sunbeams: soft slabs of light that lean with the sun and turn to face you.
const BEAM_VERT = /* glsl */ `
attribute vec4 aSeed; // x, z, width, phase (negative: stands at x, z in metres, else tiles round the player)
varying vec2 vQ;
varying float vA;
uniform float uBeams;
void main() {
  float tile = 44.0;
  vec2 xz = aSeed.xy * tile;
  bool placed = aSeed.w < 0.0;
  xz = placed ? aSeed.xy : xz + tile * floor((uPlayer.xz - xz) / tile + 0.5);
  vec3 foot = vec3(xz.x, sampleField(xz).x - 0.5, xz.y);
  vec3 axis = normalize(vec3(0.5, 1.0, -0.22));
  float len = placed ? 24.0 : 17.0;
  vec3 mid = foot + axis * len * (position.y * 0.5 + 0.5);
  vec3 side = normalize(cross(axis, cameraPosition - mid));
  float w = aSeed.z * mix(1.25, 0.8, position.y * 0.5 + 0.5);
  vec3 p = mid + side * position.x * w;
  float d = distance(xz, uPlayer.xz);
  vA = uBeams * (0.7 + 0.3 * sin(uTime * 0.35 + aSeed.w * 6.28)) * smoothstep(3.0, 8.0, d) * (placed ? 1.5 : 1.0 - smoothstep(tile * 0.36, tile * 0.48, d));
  vQ = position.xy;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const BEAM_FRAG = /* glsl */ `
varying vec2 vQ;
varying float vA;
void main() {
  float x = abs(vQ.x);
  float soft = smoothstep(1.0, 0.72, x) * 0.7 + smoothstep(0.62, 0.4, x) * 0.3;
  float streak = 0.75 + 0.25 * bt_noise(vec2(vQ.x * 4.0, 1.0));
  float y = smoothstep(-1.0, -0.55, vQ.y) * smoothstep(1.0, -0.1, vQ.y);
  gl_FragColor = vec4(cGlow, soft * streak * y * vA);
  #include <colorspace_fragment>
}`;

/** A few shafts over the rock and the pool, the rest in the forest round the player. */
function beamQuads(): THREE.InstancedBufferGeometry {
  const placed = [[-9.5, -13, 0.9], [-7.2, -12, 0.45], [-1.6, -11.5, 1.0], [0.6, -12.5, 0.4], [6.4, -10.5, 1.2], [9.2, -12, 0.5], [13.5, -13, 0.9], [-14, -5, 0.8]];
  return quads(18, 21, (r, i) => (i < placed.length ? [...placed[i], -0.1 - r() * 0.8] : [r(), r(), 0.5 + r() * 0.9, r()]));
}

function quads(n: number, seed: number, fill: (rnd: () => number, i: number) => number[]): THREE.InstancedBufferGeometry {
  const rnd = mulberry32(seed);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const data: number[] = [];
  for (let i = 0; i < n; i++) data.push(...fill(rnd, i));
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(data), 4));
  g.instanceCount = n;
  return g;
}

// ---------------------------------------------------------------------------

export class Life implements System {
  private birds: Instances;
  private butterflies: Instances;
  private motes: THREE.Mesh;
  private petals: THREE.Mesh;
  private beams: THREE.Mesh;
  private uTop = { value: new THREE.Vector3() };
  private uShare = { value: 0 };
  private uBeams = { value: 0 };
  private ducks: THREE.Mesh[];
  private frog: THREE.Mesh;
  private fish: THREE.Mesh;
  private weed: THREE.Mesh;
  private turtle: THREE.Mesh;
  private turtleKey = '';
  private field: Field | null = null;
  private p = 0;
  private tier!: TierSettings;

  constructor(scene: THREE.Scene) {
    const birdMat = toonMaterial({ side: THREE.DoubleSide, receive: 0, wrap: 0.6, vertex: BIRD_VERT });
    this.birds = new Instances(scene, birdModel(), birdMat, 24, { cast: false, receive: false });
    const wingMat = toonMaterial({ side: THREE.DoubleSide, receive: 0, wrap: 1, vertex: BUTTERFLY_VERT });
    this.butterflies = new Instances(scene, butterflyModel(), wingMat, 24, { cast: false, receive: false });
    const four = (r: () => number) => [r(), r(), r(), r()];
    this.motes = new THREE.Mesh(quads(180, 5, four), fxMaterial({ vertex: MOTE_VERT, fragment: MOTE_FRAG, blending: THREE.AdditiveBlending }));
    this.petals = new THREE.Mesh(quads(46, 6, four), fxMaterial({ vertex: PETAL_VERT, fragment: PETAL_FRAG, transparent: false, depthWrite: true, uniforms: { uTop: this.uTop, uShare: this.uShare } }));
    this.beams = new THREE.Mesh(beamQuads(), fxMaterial({ vertex: BEAM_VERT, fragment: BEAM_FRAG, blending: THREE.AdditiveBlending, uniforms: { uBeams: this.uBeams } }));
    for (const m of [this.motes, this.petals, this.beams]) {
      m.frustumCulled = false;
      m.renderOrder = 5;
      scene.add(m);
    }
    const mat = toonMaterial({ side: THREE.DoubleSide, wrap: 0.45 });
    const mesh = (g: THREE.BufferGeometry, cast = true) => {
      const m = new THREE.Mesh(g, mat);
      m.castShadow = cast;
      m.receiveShadow = true;
      scene.add(m);
      return m;
    };
    const baby = duck(true);
    this.ducks = [mesh(duck(false), false), mesh(baby, false), mesh(baby, false), mesh(baby, false)];
    this.frog = mesh(frogModel(), false);
    this.fish = mesh(fishModel(), false);
    this.weed = mesh(tumbleweed());
    this.turtle = mesh(new THREE.BufferGeometry());
  }

  setTier(t: TierSettings) {
    this.tier = t;
    (this.motes.geometry as THREE.InstancedBufferGeometry).instanceCount = t.motes;
    this.fill();
  }

  setState(ctx: StateContext) {
    this.p = ctx.p;
    this.field = ctx.field;
    const k = smoothstep(0.02, 0.9, ctx.p);
    this.uTop.value.set(OLD_TREE.x, ctx.field.heightAt(OLD_TREE.x, OLD_TREE.z) + 6.4 * (0.82 + 0.34 * ctx.p), OLD_TREE.z);
    this.uShare.value = 0.2 + 0.8 * k;
    this.petals.visible = ctx.p > 0.05;
    this.uBeams.value = smoothstep(0.55, 1, ctx.p) * 0.2;
    this.beams.visible = this.uBeams.value > 0;
    const key = (Math.round(ctx.p * 20) / 20).toFixed(2);
    if (key !== this.turtleKey) {
      this.turtleKey = key;
      this.turtle.geometry.dispose();
      this.turtle.geometry = tortoise(ctx.p);
    }
    this.weed.visible = ctx.p < 0.12;
    this.ducks.forEach((d, i) => (d.visible = ctx.p >= 0.2 + i * 0.03));
    this.frog.visible = ctx.p >= 0.18;
    this.fish.visible = ctx.p >= 0.12;
    this.fill();
  }

  private fill() {
    const rnd = mulberry32(88);
    this.birds.clear();
    const n = birdCount(this.p);
    for (let i = 0; i < n; i++) {
      const c = WINGS[[4, 2, 0, 4, 5, 1][i % 6]];
      // Small flocks at a few heights, out over the valley and in the start view.
      const flock = i % 3;
      const centre = [V(4, 15, -34), V(-16, 19, -40), V(10, 13, 8)][flock];
      const size = 1.5 + rnd() * 0.5;
      this.birds.add(centre.add(V(rnd() * 5, rnd() * 3.5, rnd() * 5)), 0, size, [c.r, c.g, c.b, 13 + flock * 5 + rnd() * 4]);
    }
    this.birds.finish();
    this.butterflies.clear();
    const b = Math.round(this.tier.butterflies * layerAmount('butterflies', this.p));
    for (let i = 0; i < b; i++) {
      const c = WINGS[i % WINGS.length];
      this.butterflies.add(V(rnd() * 26, rnd(), rnd() * 26), 0, 1, [c.r, c.g, c.b, 0]);
    }
    this.butterflies.finish();
  }

  update(ctx: FrameContext) {
    const f = this.field;
    if (!f) return;
    const t = ctx.time;
    this.motes.visible = ctx.mode === 'walk';
    this.beams.visible = this.uBeams.value > 0 && ctx.mode === 'walk';
    // Ducks follow their mother round the pool.
    const wr = waterRadius(this.p);
    const track = (u: number) => {
      const a = 0.6 + Math.sin(u) * 1.15 + Math.PI / 2;
      const r = wr * (0.56 + 0.13 * Math.sin(u * 2.3));
      return V(Math.cos(a) * r, 0, Math.sin(a) * r);
    };
    this.ducks.forEach((d, i) => {
      if (!d.visible) return;
      const u = t * 0.11 - i * (i === 0 ? 0 : 0.5 / wr) - (i > 0 ? 0.28 / wr : 0) + 0.4;
      const at = track(u);
      const to = track(u + 0.02);
      const s = (i === 0 ? 1.25 : 0.62) * Math.min(1, wr / 3.4);
      d.position.set(at.x, POOL_LEVEL - 0.05 * s + Math.sin(t * 2.1 + i) * 0.012, at.z);
      d.rotation.set(Math.sin(t * 2.1 + i) * 0.03, Math.atan2(-(to.x - at.x), -(to.z - at.z)), Math.sin(t * 2.6 + i * 2) * 0.05);
      d.scale.setScalar(s);
    });
    // The frog sits on the first lily pad and hops on the spot now and then.
    if (this.frog.visible) {
      const x = -1.9;
      const z = 1.2;
      const hop = Math.max(0, Math.sin((t % 5.2) * 5.2)) * ((t % 5.2) < 0.6 ? 1 : 0);
      const breathe = Math.sin(t * 3.4) * 0.04;
      this.frog.visible = poolEdge(x, z, this.p) < -0.45;
      this.frog.position.set(x - 0.05, POOL_LEVEL + 0.06 + hop * 0.35 + Math.sin(t * 1.1 + x * 2 + z) * 0.018, z + 0.02);
      this.frog.rotation.y = Math.PI - 0.5 + Math.sin(t * 0.4) * 0.3;
      this.frog.scale.set(1.25 * (1 - hop * 0.12 + breathe), 1.25 * (1 + hop * 0.25 - breathe), 1.25);
    }
    // A fish leaps every few seconds.
    if (this.p >= 0.12) {
      const cycle = 6.5;
      const k = (t % cycle) / 1.05;
      const n = Math.floor(t / cycle);
      const a = ((n * 2.4) % 3.1) + 0.2;
      const show = k < 1;
      this.fish.visible = show;
      if (show) {
        const c = V(Math.cos(a) * wr * 0.35 + 0.3, 0, Math.sin(a) * wr * 0.35);
        const dir = n % 2 ? 1 : -1;
        const u = k * 2 - 1;
        this.fish.position.set(c.x + dir * u * 0.65, POOL_LEVEL - 0.1 + (1 - u * u) * 0.8, c.z);
        this.fish.rotation.set(0, dir > 0 ? -Math.PI / 2 : Math.PI / 2, 0);
        this.fish.rotateX(-u * 1.05);
        this.fish.scale.setScalar(1.2);
      }
    }
    // The tortoise ambles up and down beside the path.
    {
      const walk = (u: number) => V(-4.1 + Math.sin(u) * 1.5, 0, 9.3 + Math.cos(u) * 0.9);
      const u = t * 0.06 + 0.9;
      const at = walk(u);
      const to = walk(u + 0.02);
      const step = Math.sin(t * 3);
      this.turtle.position.set(at.x, f.heightAt(at.x, at.z) + 0.02 + Math.abs(step) * 0.015, at.z);
      this.turtle.rotation.set(0, Math.atan2(-(to.x - at.x), -(to.z - at.z)), step * 0.035);
      this.turtle.scale.setScalar(1.05);
    }
    if (this.weed.visible) {
      const k = (t * 0.045 + 0.42) % 1;
      const x = -34 + k * 68;
      // Along the open sand behind the spring rock, clear of everything that stands.
      const z = -19 + Math.sin(k * 9) * 2;
      const b = Math.abs(Math.sin(k * 42));
      this.weed.position.set(x, f.heightAt(x, z) + 0.6 + b * 0.8, z);
      this.weed.rotation.set(0.3, 0, -x * 1.9);
      this.weed.scale.setScalar(1.5);
    }
  }
}
