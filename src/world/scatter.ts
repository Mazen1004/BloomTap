// Where the small things grow. Each species has a rule for how likely it is
// at a spot; what is present near the player is instanced. Plants that came
// with the newest tree pop up as its ring of life passes.
import * as THREE from 'three';
import { fbm2, gridPlacement, layerAmount, smoothstep, valueNoise, type GridPoint } from '../ecology';
import { FALL, START, cliffDistance, pathDistance } from '../layout';
import { nearestOnStream } from '../logic';
import type { TierSettings } from '../quality';
import { poolEdge } from '../terrain';
import type { Obstacle } from './controls';
import type { Field } from './field';
import { V } from './geo';
import { Instances, ViewCone } from './instances';
import { FLOWERS } from './palette';
import { agave, bigLeaf, bush, cactus, dryTuft, fern, flower, mushrooms, reeds, rocks, tallGrass } from './plants';
import type { Blocker } from './reward';
import { toonMaterial } from './toon';
import { sunk } from './trees';
import type { FrameContext, StateContext, System } from './World';

interface Spot {
  x: number;
  z: number;
  p: number;
  life: number;
  /** 0..1, can something root here. */
  open: number;
  field: Field;
}

interface Species {
  geometry: THREE.BufferGeometry;
  /** A light model for further off, and from where (metres). */
  far?: THREE.BufferGeometry;
  nearRange?: number;
  /** Radius and height (before scale) of things big enough to hide something. */
  bulk?: [number, number];
  /** Soft: lies down in front of the lens. */
  shy?: boolean;
  spacing: number;
  seed: number;
  /** How far it is drawn, metres. */
  range: number;
  cast: boolean;
  /** How likely it is here, 0..1. */
  chance(s: Spot): number;
  size(g: GridPoint): number;
  tint?(g: GridPoint): [number, number, number, number];
  /** Radius that stops the player (before scale). */
  solid?: number;
  /** Trees or people need it gone? Kept at full count on every tier. */
  always?: boolean;
  max: number;
}

const green = (g: GridPoint): [number, number, number, number] => [g.b, g.c, 0, 0];
/** One bush in four is in full blossom. */
const blossomSome = (g: GridPoint): [number, number, number, number] => [g.b, g.c, (g.b * 7.7) % 1 < 0.26 ? 1 : 0, 0];
/** Flowers of a colour grow together in drifts. */
const petals = (shift: number) => (g: GridPoint): [number, number, number, number] => {
  const k = Math.floor((valueNoise(g.x * 0.085 + shift * 31, g.z * 0.085 - shift * 17) * 1.4 - 0.2) * FLOWERS.length + g.b * 1.1 + shift * 2 + 12) % FLOWERS.length;
  const c = FLOWERS[k];
  return [c.r, c.g, c.b, 0];
};
/** 0..1 over the land: where a species clumps. */
const drift = (x: number, z: number, f: number, o: number) => fbm2(x * f + o, z * f - o * 1.7);

const desert = (s: Spot) => 1 - smoothstep(0.02, 0.3, s.life);
/** The hollow where the spring will rise stays bare. */
const awake = (s: Spot) => (Math.hypot(s.x, s.z) < 6.5 ? 0 : 1);
const meadow = (s: Spot, from = 0.45) => smoothstep(from, from + 0.2, s.life) * s.open;
/** Keeps tall plants out of the first metres of the start view. */
const notInView = (x: number, z: number, w = 2.6) => (Math.abs(x) < w + (START.z - z) * 0.18 && z < START.z + 1 && z > 2 ? 0 : 1);

function species(): Species[] {
  return [
    { geometry: rocks(0), spacing: 2.6, seed: 11, range: 34, cast: false, max: 500, chance: (s) => 0.2 * (0.3 + 0.7 * desert(s)) * (s.field.isWater(s.x, s.z) ? 0 : 1), size: (g) => 0.7 + g.b * 1.1, tint: green },
    { geometry: rocks(1), bulk: [0.9, 0.7], spacing: 8, seed: 12, range: 70, cast: true, max: 160, solid: 0.75, always: true, chance: (s) => (cliffDistance(s.x, s.z) < 1.15 ? 0 : 0.3 * s.open * notInView(s.x, s.z, 3)), size: (g) => 0.6 + g.b * 0.9, tint: green },
    { geometry: rocks(2), bulk: [2.0, 2.9], spacing: 21, seed: 14, range: 120, cast: true, max: 60, solid: 1.9, always: true, chance: (s) => (cliffDistance(s.x, s.z) < 1.5 || Math.hypot(s.x, s.z) < 21 || nearestOnStream(s.x, s.z).distance < 5 ? 0 : 0.55), size: (g) => 0.8 + g.b * 0.9, tint: green },
    { geometry: cactus(0), bulk: [0.6, 2.9], spacing: 9, seed: 21, range: 90, cast: true, max: 90, solid: 0.45, always: true, chance: (s) => 0.34 * awake(s) * desert(s) * s.open * notInView(s.x, s.z, 4) * (cliffDistance(s.x, s.z) < 1.2 ? 0 : 1), size: (g) => 0.75 + g.b * 0.6, tint: green },
    { geometry: cactus(1), bulk: [0.9, 1.9], spacing: 10, seed: 23, range: 80, cast: true, max: 80, solid: 0.5, always: true, chance: (s) => 0.32 * awake(s) * desert(s) * s.open * notInView(s.x, s.z, 3) * (cliffDistance(s.x, s.z) < 1.2 ? 0 : 1), size: (g) => 0.6 + g.b * 0.5, tint: green },
    { geometry: agave(), spacing: 5.5, seed: 25, range: 55, cast: true, max: 200, chance: (s) => 0.24 * awake(s) * desert(s) * s.open * notInView(s.x, s.z, 1), size: (g) => 0.7 + g.b * 0.7, tint: green },
    { geometry: dryTuft(), spacing: 1.9, seed: 27, range: 42, cast: false, max: 600, chance: (s) => 0.9 * awake(s) * notInView(s.x, s.z, 1) * smoothstep(0.52, 0.72, drift(s.x, s.z, 0.11, 3)) * (1 - smoothstep(0.1, 0.36, s.life)) * s.open, size: (g) => 0.7 + g.b * 0.7, tint: green },

    { geometry: flower(0), spacing: 0.72, seed: 31, range: 30, cast: false, max: 1500, chance: (s) => 0.9 * layerAmount('flowers', s.p) * meadow(s) * smoothstep(0.5, 0.64, drift(s.x, s.z, 0.14, 5)), size: (g) => 0.72 + g.b * 0.42, tint: petals(0) },
    { geometry: flower(1), spacing: 0.85, seed: 32, range: 28, cast: false, max: 900, chance: (s) => 0.9 * layerAmount('flowers', s.p) * meadow(s) * smoothstep(0.56, 0.68, drift(s.x, s.z, 0.12, 11)), size: (g) => 0.75 + g.b * 0.4, tint: petals(1) },
    { geometry: flower(2), spacing: 0.8, seed: 33, range: 30, cast: false, max: 900, chance: (s) => 0.9 * layerAmount('flowers', s.p) * meadow(s) * smoothstep(0.58, 0.68, drift(s.x, s.z, 0.1, 19)), size: (g) => 0.85 + g.b * 0.5, tint: petals(2) },
    { geometry: tallGrass(), shy: true, spacing: 1.35, seed: 35, range: 40, cast: false, max: 600, chance: (s) => 0.5 * layerAmount('weeds', s.p) * meadow(s, 0.38) * smoothstep(0.38, 0.6, drift(s.x, s.z, 0.17, 23)) * notInView(s.x, s.z, 0.8), size: (g) => 0.75 + g.b * 0.55, tint: green },
    { geometry: bush(0), far: bush(0, true), bulk: [1.0, 1.0], solid: 0.55, spacing: 4.2, seed: 41, range: 75, cast: true, max: 260, chance: (s) => (0.12 + 0.5 * layerAmount('bushes', s.p)) * smoothstep(0.06, 0.2, s.p) * meadow(s, 0.5) * smoothstep(0.36, 0.6, drift(s.x, s.z, 0.08, 29)) * notInView(s.x, s.z), size: (g) => 0.75 + g.b * 0.8, tint: blossomSome },
    { geometry: bush(1), far: bush(1, true), bulk: [0.85, 1.05], solid: 0.5, spacing: 5.2, seed: 43, range: 60, cast: true, max: 140, chance: (s) => (0.1 + 0.4 * layerAmount('bushes', s.p)) * smoothstep(0.06, 0.2, s.p) * meadow(s, 0.5) * notInView(s.x, s.z), size: (g) => 0.75 + g.b * 0.6, tint: petals(3) },
    { geometry: fern(), shy: true, spacing: 2.3, seed: 45, range: 32, cast: false, max: 260, chance: (s) => (0.6 + 0.3 * smoothstep(0.7, 1, s.p)) * layerAmount('ferns', s.p) * meadow(s, 0.5) * smoothstep(0.38 - 0.1 * smoothstep(0.7, 1, s.p), 0.55 - 0.1 * smoothstep(0.7, 1, s.p), drift(s.x, s.z, 0.12, 37)) * notInView(s.x, s.z, 1.6), size: (g) => 0.7 + g.b * 0.6, tint: green },
    { geometry: bigLeaf(), shy: true, bulk: [0.9, 1.3], spacing: 3.3, seed: 47, range: 36, cast: true, max: 160, chance: (s) => 0.6 * smoothstep(0.55, 0.95, s.p) * meadow(s, 0.5) * smoothstep(0.38, 0.56, drift(s.x, s.z, 0.1, 43)) * notInView(s.x, s.z, 2.6), size: (g) => 0.75 + g.b * 0.6, tint: green },
    { geometry: mushrooms(false), spacing: 2.4, seed: 49, range: 22, cast: false, max: 160, chance: (s) => 0.4 * smoothstep(0.4, 0.8, s.p) * meadow(s, 0.5) * smoothstep(0.55, 0.7, drift(s.x, s.z, 0.13, 47)), size: (g) => 0.8 + g.b * 0.8, tint: green },
    {
      geometry: reeds(),
      spacing: 0.9,
      seed: 51,
      range: 60,
      cast: true,
      max: 260,
      chance: (s) => {
        if (s.p <= 0.04 || Math.hypot(s.x, s.z) > 46) return 0;
        const near = nearestOnStream(s.x, s.z);
        const stream = s.p >= 0.4 ? Math.abs(near.distance - 1.5) : 9;
        const shore = Math.min(Math.abs(poolEdge(s.x, s.z, s.p)), stream);
        if (shore > 0.4 || poolEdge(s.x, s.z, s.p) < -0.45 || Math.hypot(s.x - FALL.x, s.z - FALL.baseZ) < 3 || pathDistance(s.x, s.z) < 1.6) return 0;
        // Bunches along the bank, leaving the near shore open.
        const front = s.z > 1.5 && Math.abs(s.x) < 3.6 ? 0 : 1;
        return front * smoothstep(0.5, 0.62, drift(s.x, s.z, 0.28, 53));
      },
      size: (g) => 0.65 + g.b * 0.4,
      tint: green,
    },
  ];
}

interface Item extends GridPoint {
  y: number;
  scale: number;
  tint: [number, number, number, number];
  /** 0 standing .. 1 sunk out of the way of a camera shot. */
  duck: number;
}

interface Layer {
  s: Species;
  points: GridPoint[];
  items: Item[];
  inst: Instances;
  far: Instances | null;
}

const HALF = 64;
const mat = toonMaterial({ side: THREE.DoubleSide, receive: 0.8, wrap: 0.4, pops: true });
const shyMat = toonMaterial({ side: THREE.DoubleSide, receive: 0.8, wrap: 0.4, pops: true, shy: true });

export class Scatter implements System {
  obstacles: Obstacle[] = [];
  private layers: Layer[];
  private tier!: TierSettings;
  private last = new THREE.Vector2(1e9, 0);
  private view = new ViewCone();
  private ctx: StateContext | null = null;
  /** Set after changing any plant's `duck`. */
  dirty = false;

  constructor(scene: THREE.Scene) {
    this.layers = species().map((s) => ({
      s,
      points: gridPlacement(s.seed, s.spacing, HALF),
      items: [],
      inst: new Instances(scene, s.geometry, s.shy ? shyMat : mat, s.max, { cast: s.cast, pops: true }),
      far: s.far ? new Instances(scene, s.far, mat, s.max, { cast: false }) : null,
    }));
  }

  setTier(t: TierSettings) {
    this.tier = t;
    // Small plants keep only their painted contact shade on the low tier.
    for (const l of this.layers) l.inst.mesh.castShadow = l.s.cast && (t.tier !== 'low' || !!l.s.always);
    if (this.ctx) this.setState(this.ctx);
  }

  setState(ctx: StateContext) {
    this.ctx = ctx;
    this.obstacles = [];
    const f = ctx.field;
    const spot: Spot = { x: 0, z: 0, p: ctx.p, life: 0, open: 1, field: f };
    for (const l of this.layers) {
      l.items = [];
      const keep = l.s.always ? 1 : this.tier.plantKeep;
      for (const g of l.points) {
        if (g.c > keep) continue;
        spot.x = g.x;
        spot.z = g.z;
        spot.open = f.plantableAt(g.x, g.z);
        spot.p = ctx.p;
        spot.life = f.lifeAt(g.x, g.z);
        if (spot.life <= 0 && ctx.p > 0 && l.s.range < 33) continue;
        const c = l.s.chance(spot);
        if (g.a >= c) continue;
        if (l.s.solid && ctx.trees.some((t) => Math.hypot(t.x - g.x, t.z - g.z) < 2.2)) continue;
        if (f.slopeAt(g.x, g.z) > 0.75) continue;
        // Did it only arrive with the newest tree?
        let fresh = 0;
        if (ctx.growing) {
          spot.p = ctx.prevP;
          spot.life = f.lifeAt(g.x, g.z, true);
          if (g.a >= l.s.chance(spot)) fresh = 1;
        }
        const scale = l.s.size(g);
        const tint = l.s.tint?.(g) ?? [0.5, 0.5, 0, 0];
        tint[3] = fresh;
        l.items.push({ ...g, y: f.heightAt(g.x, g.z), scale, tint, duck: 0 });
        if (l.s.solid) this.obstacles.push({ x: g.x, z: g.z, r: l.s.solid * scale });
      }
    }
    this.last.set(1e9, 0);
  }

  update(ctx: FrameContext) {
    const air = ctx.mode !== 'walk';
    const c = air ? { x: 0, z: 0 } : ctx.player;
    if (!this.dirty && Math.hypot(c.x - this.last.x, c.z - this.last.y) < 2.5 && (air || !this.view.turned(ctx.camera))) return;
    this.dirty = false;
    this.last.set(c.x, c.z);
    this.view.set(ctx.camera);
    for (const l of this.layers) {
      l.inst.clear();
      l.far?.clear();
      const near = (l.s.nearRange ?? 17) * (this.tier.tier === 'high' ? 1 : this.tier.tier === 'medium' ? 0.7 : 0.45);
      // From the air only what reads at that size.
      const range = air ? (l.s.cast ? 90 : l.s.tint !== green && this.tier.tier === 'high' ? 34 : 0) : l.s.range * this.tier.plantReach;
      for (const it of l.items) {
        const d = Math.hypot(it.x - c.x, it.z - c.z);
        if (d > range || it.duck > 0.995) continue;
        // Out of sight behind the player; casters stay a little longer for their shadow.
        if (!air && d > (l.s.cast ? 15 : 5) && this.view.behind(it.x - c.x, it.z - c.z, d)) continue;
        // Ease down to nothing at the edge of the range.
        const k = smoothstep(range, range * 0.82, d);
        const to = l.far && (air || d > near) ? l.far : l.inst;
        to.add(V(it.x, it.y - 0.02, it.z), it.b * 50, sunk(it.scale * k, it.duck), it.tint);
      }
      l.inst.finish();
      l.far?.finish();
    }
  }

  /** Every plant and stone big enough to hide a shot's subject. */
  blockers(): Blocker[] {
    const out: Blocker[] = [];
    for (const l of this.layers) {
      if (!l.s.bulk) continue;
      const [r, h] = l.s.bulk;
      for (const it of l.items) out.push({ cost: 0.04 + 0.02 * r * h, duck: it, blobs: [{ c: V(it.x, it.y + (h / 2) * it.scale, it.z), r: V(r * it.scale, (h / 2) * 1.1 * it.scale, r * it.scale) }] });
    }
    return out;
  }
}
