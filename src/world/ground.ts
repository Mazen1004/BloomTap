// The land: a 180 m height grid around the map plus a coarse ring out to the
// horizon, painted in broad soft shapes: dunes, the worn path, and the meadow
// with its bright, wobbly edge.
import * as THREE from 'three';
import { heightAt } from '../terrain';
import { FIELD_HALF, type Field } from './field';
import { toonMaterial } from './toon';

const PAINT = /* glsl */ `
vec2 xz = vW.xz;
vec4 F = sampleField(xz);
vec4 F2 = inField(xz) ? texture2D(uField2, fieldUV(xz)) : vec4(0.0);
float d = length(vW - cameraPosition);
ao = 1.0;
float life = F.y;
// Sand: two warm tones in big soft patches, darker on the lee of dunes.
float n = bt_soft(xz * 0.07);
float m = bt_noise(xz * 0.55);
vec3 sand = mix(cSandB, cSandA, smoothstep(0.28, 0.6, n + (m - 0.5) * 0.16 + (N.y - 0.93) * 2.2));
// Wind-drawn ripples: a few soft curved lines, only up close.
float near = 1.0 - smoothstep(9.0, 26.0, d);
float warp = bt_noise(xz * 0.23) * 7.0 + bt_noise(xz * 0.8) * 1.1;
float rp = abs(fract((xz.x * 0.35 + xz.y * 0.94) * 0.62 + warp * 0.34) - 0.5) * 2.0;
float rip = smoothstep(0.62, 0.95, rp) * smoothstep(0.42, 0.62, bt_noise(xz * 0.16 + 9.0)) * near;
sand = mix(sand, cSandB * 0.97, rip * 0.42);
sand = mix(sand, cPath, smoothstep(0.3, 0.05, rp) * near * 0.22 * smoothstep(0.42, 0.62, bt_noise(xz * 0.16 + 9.0)));
// The path: paler and worn smooth, with a soft ragged edge.
float pn = F2.a + (bt_noise(xz * 1.7) - 0.5) * 0.5 * step(0.01, F2.a);
float pathK = smoothstep(0.32, 0.5, pn);
// Living ground.
float mead = meadow(xz, life) * smoothstep(0.02, 0.35, F.z + 0.35 * step(0.9, F2.r));
vec3 grass = grassBase(xz);
// Further off, where tufts thin out, painted clumps and flower drifts stand in for them.
float afar = smoothstep(16.0, 44.0, d);
float cl = bt_noise(xz * 0.62 + 5.0) * 0.6 + bt_noise(xz * 1.5) * 0.4;
grass = mix(grass, cGrassTip, smoothstep(0.56, 0.64, cl) * 0.34 * afar);
grass = mix(grass, cGrassB * 0.9, smoothstep(0.42, 0.34, cl) * 0.5 * afar);
float gust = windGust(xz);
grass = mix(grass, cGrassTip, gust * 0.13);
vec3 col = mix(sand, cDry, smoothstep(0.0, 0.5, mead) * 0.85);
col = mix(col, grass, smoothstep(0.35, 0.75, mead));
// Outside the closed meadow a dry blush and scattered sprouts run on ahead of it, so its edge is never a cut-out.
float ahead = smoothstep(0.03, 0.34, life) * (1.0 - smoothstep(0.2, 0.7, mead)) * smoothstep(0.1, 0.4, F.z);
float spk = bt_noise(xz * 0.85 + 2.0) * 0.55 + bt_noise(xz * 2.1 + 6.0) * 0.45 + (life - 0.34) * 0.9;
col = mix(col, cDry, ahead * 0.3);
col = mix(col, mix(cDry, grass, 0.8), ahead * smoothstep(0.5, 0.58, spk) * mix(0.55, 0.9, afar));
vec3 path = mix(cPath, cSandA, smoothstep(0.35, 0.7, m));
path = mix(path, cSandB, (1.0 - smoothstep(0.5, 0.72, pn)) * 0.45);
col = mix(col, path, pathK * (uProgress > 0.0 ? 0.96 : 0.7));
// Damp sand at the water's edge.
float wet = F.w;
col = mix(col, mix(cSandB, cWaterDeep, 0.22) * 0.92, smoothstep(0.45, 0.8, wet) * (uGreenR > 0.0 ? 0.75 : 0.0));
// Bed of the pool and stream.
float under = smoothstep(0.55, 0.95, F2.g);
col = mix(col, mix(cSandA, cWaterShallow, 0.4), under);
// The dry hollow where the spring will rise: cracked clay.
if (uGreenR <= 0.0) {
  float r = length(xz) * (1.0 + 0.1 * bt_noise(xz * 1.3));
  float hollow = 1.0 - smoothstep(2.6, 3.8, r);
  vec2 q = xz * 1.25 + bt_noise(xz * 1.4) * 0.5;
  vec2 i = floor(q);
  float d1 = 9.0; float d2 = 9.0;
  for (int a = -1; a <= 1; a++) for (int b = -1; b <= 1; b++) {
    vec2 c = i + vec2(a, b);
    vec2 o = c + 0.5 + 0.38 * (vec2(bt_hash(c), bt_hash(c + 7.7)) * 2.0 - 1.0);
    float dd = distance(q, o);
    if (dd < d1) { d2 = d1; d1 = dd; } else if (dd < d2) d2 = dd;
  }
  float crack = 1.0 - smoothstep(0.03, 0.1, d2 - d1);
  vec3 clay = mix(mix(cSandB, cRockB, 0.5), cRockA, crack * 0.6);
  col = mix(col, clay, hollow);
}
// Steep faces show rock.
float steep = smoothstep(0.8, 0.66, N.y) * step(d, 120.0);
col = mix(col, mix(cRockA, cRockB, 0.45 + 0.3 * (m - 0.5)), steep * 0.9);
// Contact shade under trees and props.
ao *= 1.0 - F2.b * 0.8;
// The ring of new life glows as it passes.
glow += mix(cGrassTip, cGlow, 0.5) * growRing(xz) * 0.55;
albedo = col;
`;

export class Ground {
  readonly near: THREE.Mesh;
  readonly far: THREE.Mesh;
  readonly material = toonMaterial({ fragment: PAINT, wrap: 0.32 });
  private farGeo: THREE.BufferGeometry;

  constructor(
    private scene: THREE.Scene,
    private field: Field,
  ) {
    this.near = new THREE.Mesh(this.grid(), this.material);
    this.near.receiveShadow = true;
    this.near.frustumCulled = false;
    this.farGeo = buildFarRing();
    this.far = new THREE.Mesh(this.farGeo, this.material);
    this.far.receiveShadow = false;
    this.far.frustumCulled = false;
    scene.add(this.near, this.far);
  }

  private grid() {
    const seg = this.field.res - 1;
    const g = new THREE.PlaneGeometry(FIELD_HALF * 2, FIELD_HALF * 2, seg, seg);
    g.rotateX(-Math.PI / 2);
    const pos = g.attributes.position;
    const { res, lines } = this.field;
    for (let k = 0; k < pos.count; k++) pos.setXYZ(k, lines[k % res], 0, lines[Math.floor(k / res)]);
    g.deleteAttribute('uv');
    return g;
  }

  /** Copy baked heights into the grid and re-shape the ring for progress `p`. */
  update(p: number) {
    const pos = this.near.geometry.attributes.position as THREE.BufferAttribute;
    const h = this.field.heights;
    for (let k = 0; k < pos.count; k++) pos.setY(k, h[k]);
    pos.needsUpdate = true;
    this.near.geometry.computeVertexNormals();
    const fp = this.farGeo.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < fp.count; k++) {
      const x = fp.getX(k);
      const z = fp.getZ(k);
      const inner = Math.max(Math.abs(x), Math.abs(z)) < FIELD_HALF;
      fp.setY(k, heightAt(x, z, p) - (inner ? 0.4 : 0));
    }
    fp.needsUpdate = true;
    this.farGeo.computeVertexNormals();
  }

  dispose() {
    this.scene.remove(this.near, this.far);
  }
}

/** Square rings from just inside the field's edge out to the horizon. */
function buildFarRing(): THREE.BufferGeometry {
  const rings = [86, 89.5, 93, 97, 102, 108, 115, 123, 132, 142, 154, 168, 185, 205, 230, 265, 320, 400, 540, 800, 1300];
  const perSide = 72;
  const perRing = perSide * 4;
  const verts: number[] = [];
  for (const h of rings) {
    for (let k = 0; k < perRing; k++) {
      const side = Math.floor(k / perSide);
      const t = (k % perSide) / perSide;
      const a = -h + 2 * h * t;
      const [x, z] = side === 0 ? [a, -h] : side === 1 ? [h, a] : side === 2 ? [-a, h] : [-h, -a];
      verts.push(x, 0, z);
    }
  }
  const idx: number[] = [];
  for (let r = 0; r < rings.length - 1; r++) {
    for (let k = 0; k < perRing; k++) {
      const a = r * perRing + k;
      const b = r * perRing + ((k + 1) % perRing);
      const c = (r + 1) * perRing + k;
      const d = (r + 1) * perRing + ((k + 1) % perRing);
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setIndex(idx);
  return g;
}
