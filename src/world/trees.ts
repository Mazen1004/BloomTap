// Every tree in the world: the ones you planted, wild ones that join them
// late in the month, the Old Tree on the rock, and the running session's
// sapling. Instanced, with a leafy model close by and a light one further off.
import * as THREE from 'three';
import { fbm2, smoothstep } from '../ecology';
import { OLD_TREE, keepClear } from '../layout';
import { TREE_VARIANTS, WORLD_HALF, mulberry32, nearestOnStream, type TreeKind, type TreePlacement } from '../logic';
import type { TierSettings } from '../quality';
import type { Occluder } from './field';
import { V } from './geo';
import { Instances, ViewCone } from './instances';
import { toonMaterial } from './toon';
import { buildTree, oldTree, saplingBed, saplingModel, type TreeModel } from './treeModels';
import type { FrameContext, StateContext, System } from './World';

const KINDS: TreeKind[] = ['palm', 'broadleaf', 'tall'];

interface Tree {
  x: number;
  y: number;
  z: number;
  scale: number;
  rot: number;
  tint: [number, number, number, number];
  key: string;
  /** Outside the walkable map: always the light model. */
  far: boolean;
  /** Arrived with the newest tree. */
  fresh: boolean;
}

interface Batch {
  model: TreeModel;
  body: Instances;
  shell: Instances;
  far: Instances;
}

/** Blossom for the early broadleafs, then a mix. */
function tintOf(t: TreePlacement, i: number, goal: number): [number, number, number, number] {
  const early = (i + 1) / goal < 0.4;
  const share = t.kind === 'broadleaf' ? (early ? 0.72 : 0.16) : t.kind === 'tall' ? 0.14 : 0;
  const blossom = t.hue < share ? 1 : 0;
  return [(t.hue * 7.13) % 1, (t.hue * 3.77) % 1, blossom, 0];
}

const bodyMat = toonMaterial({ side: THREE.DoubleSide, receive: 0.62, wrap: 0.5, pops: true });

export class Trees implements System {
  private batches = new Map<string, Batch>();
  private trees: Tree[] = [];
  private tier!: TierSettings;
  private last = new THREE.Vector2(1e9, 0);
  private view = new ViewCone();
  private old: THREE.Group = new THREE.Group();
  private oldKey = '';
  private newest: { tree: Tree; t: number; body: Instances; shell: Instances } | null = null;
  private reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private ctx: StateContext | null = null;

  // Sapling
  private sapling = new THREE.Group();
  private saplingMesh: THREE.Mesh;
  private growth: number | null = null;
  private builtGrowth = -1;
  private planted = -1;

  constructor(private scene: THREE.Scene) {
    scene.add(this.old, this.sapling);
    const bed = new THREE.Mesh(saplingBed(), bodyMat);
    this.saplingMesh = new THREE.Mesh(new THREE.BufferGeometry(), bodyMat);
    for (const m of [bed, this.saplingMesh]) {
      m.castShadow = true;
      m.receiveShadow = true;
      this.sapling.add(m);
    }
    this.sapling.visible = false;
    for (const kind of KINDS) {
      for (let v = 0; v < TREE_VARIANTS; v++) {
        const model = buildTree(kind, v);
        this.batches.set(`${kind}${v}`, {
          model,
          body: new Instances(scene, model.body, bodyMat, 90),
          shell: new Instances(scene, model.shell, bodyMat, 90, { cast: false }),
          far: new Instances(scene, model.far, bodyMat, 260, { cast: false }),
        });
      }
    }
  }

  setTier(t: TierSettings) {
    this.tier = t;
    if (this.ctx) this.setState(this.ctx);
  }

  /** Contact shade for the ground, known before the field is baked. */
  occluders(trees: readonly TreePlacement[]): Occluder[] {
    return trees
      .map((t) => {
        const m = this.batches.get(`${t.kind}${t.variant}`)!.model;
        return { x: t.x, z: t.z, r: (m.trunk * 2.6 + m.spread * 0.16) * t.scale, strength: 0.55 };
      })
      .concat([{ x: OLD_TREE.x, z: OLD_TREE.z, r: 2.4, strength: 0.5 }]);
  }

  setState(ctx: StateContext) {
    this.ctx = ctx;
    this.trees = ctx.trees.map((t, i) => ({
      x: t.x,
      y: ctx.field.heightAt(t.x, t.z),
      z: t.z,
      scale: t.scale,
      rot: t.rotation,
      tint: tintOf(t, i, ctx.goal),
      key: `${t.kind}${t.variant}`,
      far: false,
      fresh: false,
    }));
    this.clearNewest();
    if (ctx.growing && this.trees.length) {
      const tree = this.trees.pop()!;
      const b = this.batches.get(tree.key)!;
      const body = new Instances(this.scene, b.model.body, bodyMat, 1);
      const shell = new Instances(this.scene, b.model.shell, bodyMat, 1, { cast: false });
      this.newest = { tree, t: -1, body, shell };
      for (const i of [body, shell]) {
        i.add(V(tree.x, tree.y - 0.05, tree.z), tree.rot, 0.001, tree.tint);
        i.finish();
      }
    }
    this.trees.push(...this.wild(ctx));
    this.buildOld(ctx);
    this.last.set(1e9, 0);
  }

  private clearNewest() {
    this.newest?.body.dispose();
    this.newest?.shell.dispose();
    this.newest = null;
  }

  /** Self-seeded trees: woodland fills in, the jungle closes, hills beyond the map grow forest. */
  private wild(ctx: StateContext): Tree[] {
    const out: Tree[] = [];
    const p = ctx.p;
    const keep = this.tier.forestKeep;
    const rnd = mulberry32(5150);
    const spots: { x: number; z: number }[] = ctx.trees.map((t) => ({ x: t.x, z: t.z }));
    const inner = Math.round(smoothstep(0.45, 1, p) * 74 * keep);
    for (let tries = 0, made = 0; tries < 900 && made < inner; tries++) {
      // Thickest in a ring behind the landmarks, so the start view has a green wall.
      const a = rnd() * Math.PI * 2;
      const r = 17 + Math.sqrt(rnd()) * 42;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const [r1, r2, r3, r4] = [rnd(), rnd(), rnd(), rnd()];
      if (Math.abs(x) > WORLD_HALF + 4 || Math.abs(z) > WORLD_HALF + 4) continue;
      if (keepClear(x, z, 0.6) || nearestOnStream(x, z).distance < 3.6) continue;
      if (ctx.field.lifeAt(x, z) < 0.6 || ctx.field.slopeAt(x, z) > 0.6) continue;
      if (spots.some((s) => Math.hypot(s.x - x, s.z - z) < 5)) continue;
      spots.push({ x, z });
      const tallShare = smoothstep(0.62, 0.9, p) * 0.62;
      const kind: TreeKind = r1 < tallShare ? 'tall' : r1 > 0.93 ? 'palm' : 'broadleaf';
      const s = (kind === 'tall' ? 0.9 : 0.78) + r2 * 0.4;
      out.push({ x, y: ctx.field.heightAt(x, z), z, scale: s, rot: r3 * 6.28, tint: [r4, r2, kind !== 'palm' && r4 > 0.44 && r4 < 0.58 ? 1 : 0, 0], key: `${kind}${Math.floor(r3 * 7) % TREE_VARIANTS}`, far: false, fresh: false });
      made++;
    }
    // Forested hills beyond the map, in groves.
    const ring = Math.round((smoothstep(0.12, 0.35, p) * 60 + smoothstep(0.4, 1, p) * 260) * keep);
    for (let i = 0, tries = 0; i < ring && tries < 3000; tries++) {
      const a = rnd() * Math.PI * 2;
      const r = 64 + rnd() * rnd() * 130;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const [r1, r2, r3] = [rnd(), rnd(), rnd()];
      if (fbm2(x * 0.03, z * 0.03) < 0.5 - 0.3 * smoothstep(0.4, 1, p)) continue;
      // Green must have reached it.
      if (r > 12 + p * 82 + 90 * smoothstep(0.35, 1, p) + 10) continue;
      const kind: TreeKind = r1 < smoothstep(0.6, 1, p) * 0.6 ? 'tall' : 'broadleaf';
      out.push({ x, y: ctx.field.heightAt(x, z) - 0.2, z, scale: 0.9 + r2 * 0.6, rot: r3 * 6.28, tint: [r2, r3, 0, 0], key: `${kind}${Math.floor(r3 * 7) % TREE_VARIANTS}`, far: true, fresh: false });
      i++;
    }
    return out;
  }

  private buildOld(ctx: StateContext) {
    const key = ctx.p.toFixed(3);
    if (key !== this.oldKey) {
      this.oldKey = key;
      for (const c of this.old.children as THREE.Mesh[]) c.geometry.dispose();
      this.old.clear();
      const { body, shell } = oldTree(ctx.p);
      const a = new THREE.Mesh(body, bodyMat);
      const b = new THREE.Mesh(shell, bodyMat);
      a.castShadow = true;
      a.receiveShadow = b.receiveShadow = true;
      this.old.add(a, b);
    }
    this.old.scale.setScalar(0.82 + 0.34 * ctx.p);
    this.old.position.set(OLD_TREE.x, ctx.field.heightAt(OLD_TREE.x, OLD_TREE.z) - 0.1, OLD_TREE.z);
  }

  // -------------------------------------------------------------------------
  // The newest tree springs up

  /** Starts the pop. Returns where its crown is, for the bursts. */
  startPop(): { at: THREE.Vector3; spread: number } | null {
    const n = this.newest;
    if (!n) return null;
    n.t = 0;
    const m = this.batches.get(n.tree.key)!.model;
    return { at: V(n.tree.x, n.tree.y + m.height * 0.72 * n.tree.scale, n.tree.z), spread: m.spread * n.tree.scale };
  }

  private pop(dt: number) {
    const n = this.newest;
    if (!n || n.t < 0) return;
    n.t += dt;
    const s = n.tree.scale;
    const t = n.t;
    let sx: number;
    let sy: number;
    if (this.reduced) {
      const k = smoothstep(0, 1.6, t);
      sx = sy = Math.max(0.001, k);
    } else if (t < 0.28) {
      // Crouch: a wide little bump.
      const k = t / 0.28;
      sx = 0.16 + 0.12 * k;
      sy = 0.12 - 0.05 * Math.sin(k * 3.14);
    } else {
      // Spring: overshoots tall and thin, then settles wide and short.
      const u = t - 0.28;
      const spring = 1 - Math.exp(-4.2 * u) * Math.cos(8.6 * u);
      const late = 1 - Math.exp(-4.2 * u) * Math.cos(8.6 * u - 0.75);
      sy = 0.12 + 0.88 * spring;
      sx = 0.26 + 0.74 * late;
    }
    const at = V(n.tree.x, n.tree.y - 0.05, n.tree.z);
    for (const i of [n.body, n.shell]) {
      i.set(0, at, n.tree.rot, V(s * sx, s * Math.max(0.01, sy), s * sx));
      i.touch();
    }
    if (t > 4) {
      // Hand it over to the batches.
      this.trees.push(n.tree);
      this.clearNewest();
      this.last.set(1e9, 0);
    }
  }

  // -------------------------------------------------------------------------
  // Sapling

  /** growth 0..1 while a session runs, else null. */
  setSapling(growth: number | null) {
    this.growth = growth;
    if (growth === null) this.sapling.visible = false;
  }

  get saplingShown(): boolean {
    return this.sapling.visible;
  }

  /** Put the sapling's bed here. */
  plantSapling(at: THREE.Vector3, size: number) {
    this.sapling.position.copy(at);
    this.sapling.scale.setScalar(size);
    this.sapling.visible = true;
    this.planted = 0;
    this.builtGrowth = -1;
  }

  private updateSapling(ctx: FrameContext) {
    if (this.growth === null || !this.sapling.visible) return;
    const g = Math.round(Math.min(1, Math.max(0, this.growth)) * 50) / 50;
    if (g !== this.builtGrowth) {
      this.builtGrowth = g;
      this.saplingMesh.geometry.dispose();
      this.saplingMesh.geometry = saplingModel(g);
    }
    if (this.planted >= 0) this.planted += ctx.dt;
    const u = this.planted;
    const inK = this.reduced ? 1 : 1 - Math.exp(-5 * u) * Math.cos(10 * u);
    // A gentle breathing squash, as if it were humming to itself.
    const b = this.reduced ? 0 : Math.sin(ctx.time * 2.4) * 0.025;
    this.saplingMesh.scale.set(inK * (1 - b), inK * (1 + b * 1.4), inK * (1 - b));
    this.saplingMesh.position.y = 0.13;
    this.saplingMesh.rotation.y = Math.sin(ctx.time * 0.7) * 0.18;
    this.sapling.children[0].scale.setScalar(Math.max(0.01, this.reduced ? 1 : 1 - Math.exp(-7 * u)));
  }

  // -------------------------------------------------------------------------

  update(ctx: FrameContext) {
    this.pop(ctx.dt);
    this.updateSapling(ctx);
    const c = ctx.mode === 'walk' ? ctx.player : ctx.camera.position;
    const k = ctx.mode === 'walk' ? 0 : 1;
    if (Math.hypot(c.x - this.last.x, c.z - this.last.y) < 3 + k * 30 && (k || !this.view.turned(ctx.camera))) return;
    this.last.set(c.x, c.z);
    this.view.set(ctx.camera);
    for (const b of this.batches.values()) for (const i of [b.body, b.shell, b.far]) i.clear();
    const near = this.tier.treeNear;
    // The light palm is plain, and there are few of them: keep the full one longer.
    const palms = Math.max(34, near);
    for (const t of this.trees) {
      const b = this.batches.get(t.key)!;
      const d = Math.hypot(t.x - c.x, t.z - c.z);
      const close = k ? Math.hypot(t.x, t.z) < 38 : d < (t.key.startsWith('palm') ? palms : near);
      const at = V(t.x, t.y - 0.05, t.z);
      // Behind the player only a shadow could matter, and only nearby.
      const hidden = !k && d > 9 && this.view.behind(t.x - c.x, t.z - c.z, d);
      if (hidden && (t.far || d > near * 0.8)) continue;
      if (!t.far && close) {
        b.body.add(at, t.rot, t.scale, t.tint);
        // From the air the smooth bodies are enough on lower tiers.
        if (!hidden && (ctx.mode === 'walk' || this.tier.tier === 'high')) b.shell.add(at, t.rot, t.scale, t.tint);
      } else {
        b.far.add(at, t.rot, t.scale, t.tint);
      }
    }
    for (const b of this.batches.values()) for (const i of [b.body, b.shell, b.far]) i.finish();
  }

  /** Where trunks stand, for collisions. */
  obstacles(): { x: number; z: number; r: number }[] {
    const all = this.newest ? [...this.trees, this.newest.tree] : this.trees;
    return all
      .filter((t) => !t.far)
      .map((t) => ({ x: t.x, z: t.z, r: this.batches.get(t.key)!.model.trunk * t.scale }))
      .concat([{ x: OLD_TREE.x, z: OLD_TREE.z, r: 0.85 }]);
  }
}
