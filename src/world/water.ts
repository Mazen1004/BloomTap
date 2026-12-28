// The pool and the stream: clear shallows fading to deep teal, rippling,
// reflecting the sky. The stream flows along its bed.
import * as THREE from 'three';
import { POOL_LEVEL, streamLength, streamPath, waterRadius } from '../logic';
import { streamWaterAt, streamWidthAt } from '../terrain';
import { FIELD_GLSL, patchMaterial } from './shaders';
import type { FrameContext, StateContext, System } from './World';

const VERT_HEAD = /* glsl */ `
attribute vec2 aFlow;
varying vec3 vWPos;
varying vec2 vFlow;
`;
const FRAG_HEAD = /* glsl */ `
varying vec3 vWPos;
varying vec2 vFlow;
uniform float uStream;
${FIELD_GLSL}
float bt_waves(vec2 p) {
  vec2 q = p - vFlow * uTime * 1.1;
  float t = uTime * (0.35 + uStream * 0.4);
  return bt_noise(q * 1.7 + vec2(t, -t * 0.7)) * 0.6 + bt_noise(q * 4.3 - vec2(t * 1.3, t * 0.4)) * 0.3 + bt_noise(q * 9.0 + t * 1.7) * 0.1;
}
`;

const PAINT = /* glsl */ `
vec4 bt_F = sampleField(vWPos.xz);
float bt_depth = max(0.0, vWPos.y - bt_F.x);
vec3 shallow = vec3(0.32, 0.42, 0.30);
vec3 deep = vec3(0.03, 0.13, 0.13);
diffuseColor.rgb = mix(shallow, deep, smoothstep(0.0, 0.9, bt_depth));
diffuseColor.a = mix(0.0, 0.88, smoothstep(0.0, 0.55, bt_depth));
// Bright, broken edge where it laps the shore.
float bt_foam = (1.0 - smoothstep(0.0, 0.05, bt_depth)) * smoothstep(0.55, 0.8, bt_noise(vWPos.xz * 5.0 + uTime * 0.5)) * step(0.004, bt_depth);
diffuseColor.rgb += bt_foam * 0.12;
diffuseColor.a = max(diffuseColor.a, bt_foam * 0.3);
`;

const NORMAL = /* glsl */ `
{
  float e = 0.08;
  float h0 = bt_waves(vWPos.xz);
  float hx = bt_waves(vWPos.xz + vec2(e, 0.0));
  float hz = bt_waves(vWPos.xz + vec2(0.0, e));
  float amp = 0.08 + uStream * 0.1;
  float fade = 1.0 - smoothstep(30.0, 90.0, length(vWPos - cameraPosition)) * 0.7;
  vec3 dn = vec3(-(hx - h0) / e * amp * fade, 0.0, -(hz - h0) / e * amp * fade);
  normal = normalize(normal + (viewMatrix * vec4(dn, 0.0)).xyz);
}
`;

function waterMaterial(stream: boolean): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    roughness: 0.12,
    metalness: 0,
    transparent: true,
    depthWrite: false,
    envMapIntensity: 1,
  });
  return patchMaterial(
    m,
    {
      vertexHead: VERT_HEAD,
      vertex: [['worldpos_vertex', '$&\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvFlow = aFlow;']],
      fragmentHead: FRAG_HEAD,
      fragment: [
        ['map_fragment', PAINT],
        ['normal_fragment_maps', '$&\n' + NORMAL],
      ],
      uniforms: { uStream: { value: stream ? 1 : 0 } },
    },
    stream ? 'bt-stream' : 'bt-pool',
  );
}

export class Water implements System {
  readonly poolMat = waterMaterial(false);
  readonly streamMat = waterMaterial(true);
  private pool: THREE.Mesh;
  private stream: THREE.Mesh;
  private key = '';

  constructor(scene: THREE.Scene) {
    this.pool = new THREE.Mesh(new THREE.BufferGeometry(), this.poolMat);
    this.stream = new THREE.Mesh(new THREE.BufferGeometry(), this.streamMat);
    for (const m of [this.pool, this.stream]) {
      m.renderOrder = 2;
      m.receiveShadow = true;
      m.frustumCulled = false;
      scene.add(m);
    }
  }

  setEnv(env: THREE.Texture | null) {
    this.poolMat.envMap = env;
    this.streamMat.envMap = env;
    this.poolMat.needsUpdate = true;
    this.streamMat.needsUpdate = true;
  }

  setState(ctx: StateContext) {
    const p = ctx.p;
    const key = p.toFixed(4);
    if (key === this.key) return;
    this.key = key;
    const wr = waterRadius(p);
    this.pool.visible = wr > 0;
    if (wr > 0) {
      const g = new THREE.CircleGeometry(wr + 0.7, 96);
      g.rotateX(-Math.PI / 2);
      g.translate(0, POOL_LEVEL, 0);
      g.setAttribute('aFlow', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      this.pool.geometry.dispose();
      this.pool.geometry = g;
    }
    const len = streamLength(p);
    this.stream.visible = len > 0;
    if (len > 0) {
      this.stream.geometry.dispose();
      this.stream.geometry = ribbon(wr, len, p);
    }
  }

  update(_ctx: FrameContext) {}
}

/** Water surface along the stream from the pool's edge to its end. */
function ribbon(wr: number, len: number, p: number): THREE.BufferGeometry {
  const pts = streamPath();
  const pos: number[] = [];
  const flow: number[] = [];
  const idx: number[] = [];
  let rows = 0;
  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k];
    if (a.s < wr - 1.2 || a.s > len) continue;
    const b = pts[k + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const l = Math.hypot(dx, dz);
    const fx = dx / l;
    const fz = dz / l;
    const w = streamWidthAt(a.s, p) + 0.5;
    // Just under the pool where they meet, so the two don't double up.
    const y = streamWaterAt(a.s, p) - (a.s < wr + 0.8 ? 0.012 : 0);
    pos.push(a.x - fz * w, y, a.z + fx * w, a.x + fz * w, y, a.z - fx * w);
    flow.push(fx, fz, fx, fz);
    if (rows > 0) {
      const i = rows * 2;
      idx.push(i - 2, i, i - 1, i - 1, i, i + 1);
    }
    rows++;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aFlow', new THREE.Float32BufferAttribute(flow, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Flat water: normals straight up.
  const n = g.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  return g;
}
