// The old well on the pool's bank: courses of cut sandstone blocks, a
// wooden frame with a little roof, a crank, a rope and a bucket.
import * as THREE from 'three';
import { mulberry32 } from '../logic';
import { WELL } from '../terrain';
import type { StateContext, System } from './World';

function colored(g: THREE.BufferGeometry, c: THREE.Color, jitter = 0, rnd = Math.random): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  const n = geo.attributes.position.count;
  const cols = new Float32Array(n * 3);
  // One colour per face, slightly varied.
  for (let i = 0; i < n; i += 3) {
    const k = 1 + (rnd() - 0.5) * jitter;
    for (let j = 0; j < 3 && i + j < n; j++) {
      cols[(i + j) * 3] = c.r * k;
      cols[(i + j) * 3 + 1] = c.g * k;
      cols[(i + j) * 3 + 2] = c.b * k;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.deleteAttribute('uv');
  return geo;
}

/** Turn a closed shape inside out: faces and normals point inward. */
function inward(g: THREE.BufferGeometry): THREE.BufferGeometry {
  g.scale(-1, 1, 1);
  const n = g.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  return g;
}

function mergeAll(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let total = 0;
  for (const g of list) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  let o = 0;
  for (const g of list) {
    pos.set(g.attributes.position.array as Float32Array, o * 3);
    nor.set(g.attributes.normal.array as Float32Array, o * 3);
    col.set(g.attributes.color.array as Float32Array, o * 3);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}

export function wellGeometry(): THREE.BufferGeometry {
  const rnd = mulberry32(55);
  const parts: THREE.BufferGeometry[] = [];
  const outer = WELL.radius;
  const thick = 0.3;
  const courses = 5;
  const h = 0.17;
  const sand = [new THREE.Color(0xc8a06a), new THREE.Color(0xb88f5c), new THREE.Color(0xd2b07c), new THREE.Color(0xa98352)];
  for (let c = 0; c < courses; c++) {
    const n = 15;
    const rMid = outer - thick / 2 + (c === courses - 1 ? 0.04 : 0);
    for (let i = 0; i < n; i++) {
      const a = ((i + (c % 2) * 0.5) / n) * Math.PI * 2;
      const w = ((Math.PI * 2 * rMid) / n) * 0.94;
      const top = c === courses - 1;
      const g = new THREE.BoxGeometry(w * (0.96 + rnd() * 0.04), h * 0.93 * (top ? 1.1 : 1), thick * (top ? 1.15 : 1) * (0.95 + rnd() * 0.1));
      g.rotateY(-a + Math.PI / 2 + (rnd() - 0.5) * 0.04);
      g.translate(Math.cos(a) * rMid, h * (c + 0.5) + (rnd() - 0.5) * 0.01, Math.sin(a) * rMid);
      parts.push(colored(g, sand[Math.floor(rnd() * sand.length)].clone().multiplyScalar(c === 0 ? 0.8 : 1), 0.08, rnd));
    }
  }
  // Dark inside and a deep, dim bottom.
  const inner = new THREE.CylinderGeometry(outer - thick, outer - thick, h * courses, 24, 1, true);
  inward(inner);
  inner.translate(0, (h * courses) / 2 - 0.02, 0);
  parts.push(colored(inner, new THREE.Color(0x3a2c1c), 0.1, rnd));
  const bottom = new THREE.CircleGeometry(outer - thick, 24);
  bottom.rotateX(-Math.PI / 2);
  bottom.translate(0, 0.08, 0);
  parts.push(colored(bottom, new THREE.Color(0x0c1512), 0, rnd));
  // Wooden frame.
  const wood = new THREE.Color(0x6b4a2b);
  const top = h * courses;
  for (const sx of [-1, 1]) {
    const post = new THREE.BoxGeometry(0.11, 1.55, 0.11);
    post.translate(sx * (outer - thick / 2), top + 0.7, 0);
    parts.push(colored(post, wood, 0.15, rnd));
  }
  const axle = new THREE.CylinderGeometry(0.06, 0.06, outer * 2 + 0.25, 10);
  axle.rotateZ(Math.PI / 2);
  axle.translate(0, top + 1.2, 0);
  parts.push(colored(axle, wood.clone().multiplyScalar(1.15), 0.1, rnd));
  // Crank.
  const arm = new THREE.BoxGeometry(0.05, 0.32, 0.05);
  arm.translate(outer + 0.14, top + 1.06, 0);
  parts.push(colored(arm, new THREE.Color(0x3d3a36), 0.05, rnd));
  const grip = new THREE.CylinderGeometry(0.025, 0.025, 0.2, 8);
  grip.rotateZ(Math.PI / 2);
  grip.translate(outer + 0.24, top + 0.92, 0);
  parts.push(colored(grip, wood, 0.05, rnd));
  // Roof: two planks in a shallow gable.
  for (const sz of [-1, 1]) {
    const plank = new THREE.BoxGeometry(outer * 2 + 0.5, 0.05, 0.75);
    plank.rotateX(sz * 0.5);
    plank.translate(0, top + 1.62, sz * 0.32);
    parts.push(colored(plank, new THREE.Color(0x7a5634), 0.2, rnd));
  }
  // Rope and bucket.
  const rope = new THREE.CylinderGeometry(0.012, 0.012, 0.55, 6);
  rope.translate(0.08, top + 0.92, 0);
  parts.push(colored(rope, new THREE.Color(0xb39a6c), 0, rnd));
  const bucket = new THREE.CylinderGeometry(0.15, 0.12, 0.22, 14, 1, true);
  bucket.translate(0.08, top + 0.55, 0);
  parts.push(colored(bucket, new THREE.Color(0x7c5a36), 0.1, rnd));
  const bucketIn = new THREE.CylinderGeometry(0.145, 0.115, 0.21, 14, 1, true);
  inward(bucketIn);
  bucketIn.translate(0.08, top + 0.555, 0);
  parts.push(colored(bucketIn, new THREE.Color(0x3a2a18), 0, rnd));
  for (const y of [0.47, 0.62]) {
    const band = new THREE.TorusGeometry(y < 0.5 ? 0.125 : 0.145, 0.008, 4, 16);
    band.rotateX(Math.PI / 2);
    band.translate(0.08, top + y, 0);
    parts.push(colored(band, new THREE.Color(0x4a4a48), 0, rnd));
  }
  return mergeAll(parts);
}

export class Well implements System {
  readonly mesh: THREE.Mesh;

  constructor(scene: THREE.Scene) {
    this.mesh = new THREE.Mesh(wellGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }));
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    // Crank side toward the start position, frame across the view.
    this.mesh.rotation.y = 0.5;
    this.mesh.position.set(WELL.x, 0, WELL.z);
    scene.add(this.mesh);
  }

  setState(ctx: StateContext) {
    // Sit on the lowest point of the ground under the ring so no gap shows.
    let low = Infinity;
    for (let a = 0; a < Math.PI * 2; a += 0.5) low = Math.min(low, ctx.field.heightAt(WELL.x + Math.cos(a) * WELL.radius, WELL.z + Math.sin(a) * WELL.radius));
    this.mesh.position.y = low - 0.06;
  }
}
