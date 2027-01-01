// A thin wrapper over InstancedMesh: fill, tint, finish.
import * as THREE from 'three';
import { popDepth } from './toon';

const Y = new THREE.Vector3(0, 1, 0);
const q = new THREE.Quaternion();
const qt = new THREE.Quaternion();
const m = new THREE.Matrix4();

export class Instances {
  readonly mesh: THREE.InstancedMesh;
  private tint: THREE.InstancedBufferAttribute;
  count = 0;

  constructor(
    private parent: THREE.Object3D,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    readonly capacity: number,
    o: { cast?: boolean; receive?: boolean; pops?: boolean } = {},
  ) {
    // Own copy of the attribute list, so several instance sets can share one model.
    const g = new THREE.BufferGeometry();
    g.index = geometry.index;
    for (const [name, a] of Object.entries(geometry.attributes)) g.setAttribute(name, a);
    this.tint = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    g.setAttribute('aTint', this.tint);
    this.mesh = new THREE.InstancedMesh(g, material, capacity);
    this.mesh.castShadow = o.cast ?? true;
    this.mesh.receiveShadow = o.receive ?? true;
    this.mesh.frustumCulled = false;
    if (o.pops) this.mesh.customDepthMaterial = popDepth;
    this.mesh.count = 0;
    this.mesh.visible = false;
    parent.add(this.mesh);
  }

  clear() {
    this.count = 0;
  }

  /** tint: hue 0..1, lightness 0..1, blossom 0/1, spare. Returns the slot, or -1 when full. */
  add(at: THREE.Vector3, rotY: number, scale: number | THREE.Vector3, tint: readonly number[], lean?: THREE.Vector3): number {
    if (this.count >= this.capacity) return -1;
    const i = this.count++;
    this.set(i, at, rotY, scale, lean);
    this.tint.setXYZW(i, tint[0], tint[1], tint[2], tint[3]);
    return i;
  }

  set(i: number, at: THREE.Vector3, rotY: number, scale: number | THREE.Vector3, lean?: THREE.Vector3) {
    q.setFromAxisAngle(Y, rotY);
    if (lean) q.premultiply(qt.setFromUnitVectors(Y, lean));
    m.compose(at, q, typeof scale === 'number' ? new THREE.Vector3(scale, scale, scale) : scale);
    this.mesh.setMatrixAt(i, m);
  }

  touch() {
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  finish() {
    this.mesh.count = this.count;
    this.mesh.visible = this.count > 0;
    this.touch();
    this.tint.needsUpdate = true;
  }

  dispose() {
    this.parent.remove(this.mesh);
    this.mesh.dispose();
  }
}

/**
 * The slice of land the player can see or could turn to before the next
 * refill. Saves drawing what stands behind them.
 */
export class ViewCone {
  private x = 0;
  private z = -1;
  private edge = -1;
  /** Looking down at your feet, the land further off is out of the picture. */
  private reach = Infinity;
  private dir = new THREE.Vector3();

  private read(camera: THREE.PerspectiveCamera): number {
    camera.getWorldDirection(this.dir);
    return Math.hypot(this.dir.x, this.dir.z) || 1;
  }

  /** Has the view turned far enough to need a refill? */
  turned(camera: THREE.PerspectiveCamera): boolean {
    const l = this.read(camera);
    return (this.dir.x * this.x + this.dir.z * this.z) / l < 0.955 || Math.abs(this.dir.y) > 0.6 !== this.edge < -1 || this.down(camera) > this.reach || this.down(camera) < this.reach * 0.55;
  }

  /** How far off the top edge of the picture meets the ground, with room to spare. */
  private down(camera: THREE.PerspectiveCamera): number {
    const top = Math.asin(THREE.MathUtils.clamp(-this.dir.y, -1, 1)) - (camera.fov * Math.PI) / 360;
    return top > 0.12 ? 9 + Math.max(2.4, camera.position.y + 2) / Math.tan(top) : Infinity;
  }

  set(camera: THREE.PerspectiveCamera) {
    const l = this.read(camera);
    this.reach = this.down(camera) * 1.2;
    this.x = this.dir.x / l;
    this.z = this.dir.z / l;
    const half = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect) + 0.5;
    // Looking steeply up or down shows land all around.
    this.edge = Math.abs(this.dir.y) > 0.6 ? -2 : Math.cos(Math.min(Math.PI, half));
  }

  behind(dx: number, dz: number, distance: number): boolean {
    return distance > this.reach || (dx * this.x + dz * this.z) / distance < this.edge;
  }
}
