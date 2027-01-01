import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { planTreeShot, stayPut, type Blocker, type Stage } from './reward';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const lens = { fov: 58, aspect: 16 / 9 };
const tree = (x: number, z: number) => ({
  at: V(x, 0, z),
  height: 7,
  spread: 2.5,
  blobs: [
    { c: V(x, 2, z), r: V(0.4, 2.4, 0.4) },
    { c: V(x, 5, z), r: V(2.5, 2, 2.5) },
  ],
});
const flat = (blockers: Blocker[]): Stage => ({ blockers, ground: () => 0, sun: V(1, 1, 0).normalize() });
const wall = (x: number, z: number, r: number): Blocker => ({ cost: 2, blobs: [{ c: V(x, 3, z), r: V(r, 6, r) }] });

/** Where a point lands on screen, -1..1. */
function project(shot: { position: THREE.Vector3; quaternion: THREE.Quaternion }, p: THREE.Vector3) {
  const cam = new THREE.PerspectiveCamera(lens.fov, lens.aspect, 0.1, 500);
  cam.position.copy(shot.position);
  cam.quaternion.copy(shot.quaternion);
  cam.updateMatrixWorld();
  return p.clone().project(cam);
}

describe('reward shots', () => {
  const player = V(0, 1.7, 16);

  it('puts the new tree in the middle of the picture, about half its height', () => {
    const shot = planTreeShot(tree(5, -20), player, lens, flat([]));
    const foot = project(shot, V(5, 0, -20));
    const top = project(shot, V(5, 7, -20));
    expect(Math.abs(foot.x)).toBeLessThan(0.05);
    expect((top.y - foot.y) / 2).toBeGreaterThan(0.35);
    expect((top.y - foot.y) / 2).toBeLessThan(0.55);
    expect(shot.hidden).toBe(0);
  });

  it('walks round what stands in the way', () => {
    // A rock between the player and the tree.
    const rock = wall(3.5, -9, 4);
    const shot = planTreeShot(tree(5, -20), player, lens, flat([rock]));
    expect(shot.hidden).toBe(0);
    expect(shot.position.distanceTo(rock.blobs[0].c)).toBeGreaterThan(4);
  });

  it('asks plants to duck when they stand all round', () => {
    const ring: Blocker[] = Array.from({ length: 24 }, (_, i) => ({ ...wall(Math.sin(i * 0.2618) * 6, -20 + Math.cos(i * 0.2618) * 6, 1.4), cost: 0.3, duck: { duck: 0, tint: [0, 0, 0, 0] } }));
    const shot = planTreeShot(tree(0, -20), player, lens, flat(ring));
    expect(shot.hidden).toBe(0);
    expect(shot.ducks.length).toBeGreaterThan(0);
    expect(shot.ducks.length).toBeLessThan(12);
  });

  it('leaves the camera alone when the tree already stands clear', () => {
    const view = { position: player, quaternion: new THREE.Quaternion() };
    const near = tree(0, 0);
    expect(stayPut(view, near, lens, flat([]))).not.toBeNull();
    expect(stayPut(view, near, lens, flat([wall(0, 8, 2)]))).toBeNull();
    expect(stayPut(view, tree(0, 40), lens, flat([]))).toBeNull();
  });
});
