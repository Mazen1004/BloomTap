// What breaks the skyline: sandstone mesas near the map's edge (grass-topped
// once the green reaches them) and two far ranges whose outline changes from
// desert tables to rolling forested hills over the month.
import * as THREE from 'three';
import { createNoise2D } from 'simplex-noise';
import { mulberry32 } from '../logic';
import { KIND, Model, V, grad, wobble } from './geo';
import { Instances } from './instances';
import { fxMaterial, toonMaterial } from './toon';
import type { StateContext, System } from './World';

const noise = createNoise2D(mulberry32(99));

/** A layered sandstone table: bulging bands stacked with narrow ledges. */
function mesa(seed: number, tiers: number, topR: number): THREE.BufferGeometry {
  const m = new Model();
  const seg = 44;
  // Profile: [radius, height] pairs from the skirt to the flat top.
  const prof: [number, number, number][] = [[1.75, -0.1, 0.25], [1.38, 0.1, 0.35]];
  let y = 0.16;
  for (let t = 0; t < tiers; t++) {
    const r0 = THREE.MathUtils.lerp(1.16, topR, t / Math.max(1, tiers - 1));
    const h = (1 - 0.16) / tiers;
    prof.push([r0 * 1.02, y, 0.2], [r0 * 1.03, y + h * 0.3, 0.55], [r0 * 0.99, y + h * 0.36, 0.35], [r0, y + h * 0.62, 0.7], [r0 * 0.97, y + h * 0.9, 0.85], [r0 * 0.91, y + h, 0.95]);
    y += h;
  }
  prof.push([topR * 0.5, 1.02, 1], [0.001, 1.03, 1]);
  const pts: THREE.Vector3[][] = prof.map(([r, h]) =>
    Array.from({ length: seg }, (_, k) => {
      const a = (k / seg) * Math.PI * 2;
      const u = V(Math.cos(a), 0, Math.sin(a));
      const rr = r * (1 + 0.17 * wobble(u, 1.9, seed) + 0.03 * wobble(u, 4.5, seed + 3));
      return V(u.x * rr, h, u.z * rr);
    }),
  );
  for (let i = 0; i < prof.length; i++) {
    for (let k = 0; k < seg; k++) {
      const along = V().subVectors(pts[i][(k + 1) % seg], pts[i][(k + seg - 1) % seg]);
      const upv = V().subVectors(pts[Math.min(prof.length - 1, i + 1)][k], pts[Math.max(0, i - 1)][k]);
      const n = V().crossVectors(upv, along).normalize();
      // Ledges stay bare; only the flat top turns green.
      if (i < prof.length - 3) n.setY(Math.min(n.y, 0.35)).normalize();
      if (i === prof.length - 1) n.set(0, 1, 0);
      m.vert(pts[i][k], n, grad(prof[i][2]), { kind: KIND.rock, ao: i === 0 ? 0.7 : 1 });
    }
  }
  for (let i = 0; i < prof.length - 1; i++) {
    for (let k = 0; k < seg; k++) {
      const a = i * seg + k;
      const b = i * seg + ((k + 1) % seg);
      m.idx.push(a, a + seg, b, b, a + seg, b + seg);
    }
  }
  return m.build();
}

// [azimuth°, distance, width, height, model]
const MESAS: [number, number, number, number, number][] = [
  [-34, 178, 26, 34, 0],
  [-24, 250, 30, 46, 1],
  [-46, 150, 15, 24, 2],
  [15, 235, 34, 38, 0],
  [26, 170, 13, 32, 2],
  [39, 205, 28, 30, 1],
  [58, 160, 20, 28, 0],
  [85, 220, 34, 42, 1],
  [110, 165, 14, 30, 2],
  [135, 230, 36, 36, 0],
  [165, 190, 24, 30, 1],
  [195, 240, 34, 44, 0],
  [222, 165, 15, 28, 2],
  [245, 210, 28, 34, 1],
  [272, 180, 24, 30, 0],
  [298, 240, 32, 42, 1],
];

const RANGE_VERT = /* glsl */ `
attribute float aDry;
attribute float aGreen;
attribute float aLayer;
varying float vH;
varying vec3 vW3;
varying float vLayer;
void main() {
  float k = smoothstep(0.1, 0.55, uProgress);
  float top = mix(aDry, aGreen, k);
  vec3 p = position;
  float t = p.y;
  p.y = mix(-20.0, top, t);
  vH = t;
  vLayer = aLayer;
  vW3 = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const RANGE_FRAG = /* glsl */ `
varying float vH;
varying vec3 vW3;
varying float vLayer;
void main() {
  vec3 dir = normalize(vW3 - cameraPosition);
  vec3 air = btSky(vec3(dir.x, max(dir.y, 0.0) * 0.5, dir.z));
  vec3 c = mix(cFarA, cFarB, vLayer);
  // Soft sunlit side.
  float s = bt_noise(vec2(atan(dir.x, -dir.z) * 26.0 + vLayer * 7.0, vH * 1.5));
  c *= 0.94 + 0.12 * smoothstep(0.35, 0.65, s);
  float clear = mix(0.72, 0.42, vLayer) * smoothstep(0.35, 1.0, vH);
  gl_FragColor = vec4(btGrade(mix(air, c, clear)), 1.0);
  #include <colorspace_fragment>
}`;

function ranges(): THREE.BufferGeometry {
  const seg = 420;
  const pos: number[] = [];
  const dry: number[] = [];
  const green: number[] = [];
  const layer: number[] = [];
  const idx: number[] = [];
  [620, 950].forEach((r, l) => {
    const base = pos.length / 3;
    for (let k = 0; k <= seg; k++) {
      const a = (k / seg) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      // Tables with soft steps.
      const n = noise(c * 2.6 + l * 9, s * 2.6) * 0.5 + 0.5;
      const step = THREE.MathUtils.smoothstep(n, 0.42, 0.5) * 0.55 + THREE.MathUtils.smoothstep(n, 0.66, 0.72) * 0.45;
      const d = (22 + step * 62 + noise(c * 9, s * 9 + l) * 4) * (1 + l * 0.75);
      // Rolling hills with a bumpy treeline.
      const h = noise(c * 2.2 + 4, s * 2.2 + l * 5) * 0.5 + 0.5;
      const g = (26 + h * 62 + Math.abs(noise(c * 46, s * 46 + l)) * 4) * (1 + l * 0.75);
      for (const y of [0, 0.5, 1]) {
        pos.push(c * r, y, s * r);
        dry.push(d);
        green.push(g);
        layer.push(l);
      }
      if (k < seg) for (const q of [0, 1]) {
        const i = base + k * 3 + q;
        idx.push(i, i + 3, i + 1, i + 1, i + 3, i + 4);
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aDry', new THREE.Float32BufferAttribute(dry, 1));
  g.setAttribute('aGreen', new THREE.Float32BufferAttribute(green, 1));
  g.setAttribute('aLayer', new THREE.Float32BufferAttribute(layer, 1));
  g.setIndex(idx);
  return g;
}

export class Horizon implements System {
  private mesas: Instances[];

  constructor(scene: THREE.Scene) {
    const mat = toonMaterial({ receive: 0 });
    this.mesas = [mesa(3, 3, 0.86), mesa(8, 2, 0.94), mesa(5, 4, 0.72)].map((g) => new Instances(scene, g, mat, MESAS.length, { cast: false, receive: false }));
    const far = new THREE.Mesh(ranges(), fxMaterial({ transparent: false, depthWrite: true, vertex: RANGE_VERT, fragment: RANGE_FRAG }));
    far.frustumCulled = false;
    scene.add(far);
  }

  setState(ctx: StateContext) {
    for (const m of this.mesas) m.clear();
    MESAS.forEach(([az, d, w, h, model], i) => {
      const a = THREE.MathUtils.degToRad(az);
      const x = Math.sin(a) * d;
      const z = -Math.cos(a) * d;
      this.mesas[model].add(V(x, ctx.field.heightAt(x, z) - 2.5, z), i * 1.3, V(w, h, w * 0.9), [0.5, 0.5, 0, 0]);
    });
    for (const m of this.mesas) m.finish();
  }
}
