// The first-person world: scene, render loop, overview flight, growth.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { greenRadius, nearestOnStream, POOL_LEVEL, stageFor, treePlacement, type Stage as StageName, type TreePlacement } from '../logic';
import { FrameMonitor, pickTier, stepDown, tierSettings, type Tier, type TierSettings } from '../quality';
import { landRadius, smoothstep } from '../ecology';
import { START } from '../layout';
import { poolEdge, streamWaterAt } from '../terrain';
import { Controls, EYE_HEIGHT, type Obstacle } from './controls';
import { Field } from './field';
import { Bursts, Finale } from './fx';
import { Grass } from './grass';
import { Ground } from './ground';
import { Horizon } from './horizon';
import { Life } from './life';
import { blendPalette, setPalette } from './palette';
import { Props, deckAt } from './props';
import { Director, planTreeShot, planView, stayPut, type Pose, type Shot, type Stage } from './reward';
import { Scatter } from './scatter';
import { SkySystem } from './sky';
import { shared } from './toon';
import { Trees, type WildTree } from './trees';
import { Water } from './water';

export type Mode = 'walk' | 'flying' | 'overview';

export interface WorldOptions {
  joystick: HTMLElement;
  quality: string | null;
  cam: string | null;
  time: string | null;
}

/** Something in the world that reacts to the month and animates each frame. */
export interface System {
  /** Called when progress or the trees change. */
  setState?(ctx: StateContext): void;
  update?(ctx: FrameContext): void;
  setTier?(t: TierSettings): void;
}

export interface StateContext {
  p: number;
  count: number;
  goal: number;
  trees: TreePlacement[];
  /** Trees nobody planted, now and before the newest one. */
  wild: WildTree[];
  prevWild: WildTree[];
  field: Field;
  /** Progress just before the newest tree, when it is growing (else = p). */
  prevP: number;
  /** True while the newest tree's life spreads out. */
  growing: boolean;
}

export interface FrameContext {
  time: number;
  dt: number;
  camera: THREE.PerspectiveCamera;
  /** Where the eye is: the player, or the camera while it admires a new tree. */
  player: THREE.Vector3;
  mode: Mode;
}

/** A new stage has begun and its moment starts now. */
export interface StageMoment {
  stage: StageName;
  /** The month's goal is reached. */
  final: boolean;
}

export class World {
  readonly ready: Promise<void>;
  readonly controls: Controls;
  onModeChange?: (mode: Mode) => void;
  onStageUp?: (m: StageMoment) => void;

  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(58, 1, 0.1, 2600);
  private sky: SkySystem;
  private field: Field;
  private ground: Ground;
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  private systems: System[] = [];
  private tier: Tier;
  private settings: TierSettings;
  private tierLocked: boolean;
  private monitor = new FrameMonitor();
  private fixedTime: number | null;
  private time = 0;
  private last = performance.now();
  private lastRender = 0;
  private fps = 0;
  private paused = false;
  private running = false;
  private mode: Mode = 'walk';
  private flight = { t: 0, from: new THREE.Vector3(), fromQ: new THREE.Quaternion(), dir: 1 as 1 | -1, angle: 0.2, orbit: 50 };
  private state = { count: -1, goal: -1, p: -1 };
  private planted: TreePlacement[] = [];
  private ctx: StateContext | null = null;
  private resolveReady!: () => void;
  private isReady = false;

  constructor(
    private canvas: HTMLCanvasElement,
    opts: WorldOptions,
  ) {
    this.ready = new Promise((r) => (this.resolveReady = r));
    this.fixedTime = opts.time !== null && opts.time !== '' && Number.isFinite(Number(opts.time)) ? Number(opts.time) : null;
    const probe = this.probeDevice();
    this.tier = pickTier(probe, opts.quality);
    this.tierLocked = opts.quality !== null;
    this.settings = tierSettings(this.tier);

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.settings.antialias, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Colours come out as the palette means them: the shared shader rolls off brights itself.
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // Count every pass of a frame (bloom renders several).
    this.renderer.info.autoReset = false;

    setPalette(0);
    this.field = new Field(this.settings.groundSegments);
    this.ground = new Ground(this.scene, this.field);
    this.sky = new SkySystem(this.scene);
    this.controls = new Controls(canvas, opts.joystick, {
      ground: (x, z) => deckAt(x, z, this.state.p, this.field) ?? this.field.heightAt(x, z),
      waterDepth: (x, z) => this.waterDepth(x, z),
      obstacles: (x, z) => this.nearObstacles(x, z),
    });
    this.controls.onInput = this.comeBack;
    this.applyTier();
    this.startCamera(opts.cam);

    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => this.kick());
    this.resize();
    this.kick();
    void this.build();
  }

  private probeDevice() {
    let gpu = '';
    try {
      const gl = document.createElement('canvas').getContext('webgl2');
      const ext = gl?.getExtension('WEBGL_debug_renderer_info');
      if (gl && ext) gpu = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
    } catch {
      // ignore
    }
    const nav = navigator as Navigator & { deviceMemory?: number };
    return {
      userAgent: navigator.userAgent,
      gpu,
      touch: matchMedia('(pointer: coarse)').matches,
      cores: navigator.hardwareConcurrency,
      memory: nav.deviceMemory,
      screenShort: Math.min(screen.width, screen.height),
    };
  }

  /** Build every model, then resolve `ready`. */
  private async build() {
    // Let the page paint its controls first.
    await new Promise((r) => setTimeout(r, 0));
    try {
      this.trees = new Trees(this.scene);
      this.scatter = new Scatter(this.scene);
      this.props = new Props(this.scene);
      this.bursts = new Bursts(this.scene);
      this.finale = new Finale(this.scene);
      this.systems.push(this.sky, new Horizon(this.scene), new Grass(this.scene), new Water(this.scene), this.props, this.scatter, this.trees, new Life(this.scene), this.bursts, this.finale);
      for (const sys of this.systems) sys.setTier?.(this.settings);
    } catch (err) {
      console.error('BloomTap world:', err);
    }
    // Re-apply state now that every system exists.
    const { count, goal, p } = this.state;
    const grow = this.pendingGrow;
    if (count >= 0) {
      this.state.count = -1;
      this.setState(count, goal, p, grow);
    }
    this.isReady = true;
    this.setSapling(this.saplingGrowth);
    // Let the GPU compile shaders with a first frame before saying we're ready.
    this.renderFrame(0);
    this.resolveReady();
    if (grow) this.startGrow(this.planted[this.planted.length - 1]);
    this.pendingGrow = false;
  }

  /** A tree finished before the world was ready: show it growing once it is. */
  private pendingGrow = false;
  private trees: Trees | null = null;
  private scatter: Scatter | null = null;
  private props: Props | null = null;
  private bursts: Bursts | null = null;
  private finale: Finale | null = null;

  /** Rebuild the list of things the player can't walk through. */
  private collectObstacles() {
    const list: Obstacle[] = [];
    if (this.trees) list.push(...this.trees.obstacles());
    if (this.scatter) list.push(...this.scatter.obstacles);
    if (this.props) list.push(...this.props.obstacles);
    this.obstacleGrid.clear();
    for (const o of list) {
      const key = this.cellKey(o.x, o.z);
      let cell = this.obstacleGrid.get(key);
      if (!cell) this.obstacleGrid.set(key, (cell = []));
      cell.push(o);
    }
  }

  private obstacleGrid = new Map<number, Obstacle[]>();
  private cellKey(x: number, z: number): number {
    return Math.floor(x / 4) * 1000 + Math.floor(z / 4);
  }

  private nearObstacles(x: number, z: number): Obstacle[] {
    const out: Obstacle[] = [];
    const cx = Math.floor(x / 4);
    const cz = Math.floor(z / 4);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) out.push(...(this.obstacleGrid.get((cx + i) * 1000 + cz + j) ?? []));
    return out;
  }

  private applyTier() {
    const s = this.settings;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, s.pixelRatio));
    this.renderer.shadowMap.enabled = s.shadows;
    for (const sys of this.systems) sys.setTier?.(s);
    if (s.bloom && !this.composer) {
      // Multisampled, so leaves stay smooth with bloom on.
      const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
      this.composer = new EffectComposer(this.renderer, rt);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      // Only the sun, foam, lanterns and sparkles glow.
      this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.1, 0.5, 0.94);
      this.composer.addPass(this.bloom);
      this.composer.addPass(new OutputPass());
    } else if (!s.bloom && this.composer) {
      this.composer.dispose();
      this.composer = null;
      this.bloom = null;
    }
    this.resize();
  }

  private resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer?.setPixelRatio(this.renderer.getPixelRatio());
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
    // Wider view on tall phone screens.
    this.camera.fov = w < h ? 72 : 58;
    this.camera.updateProjectionMatrix();
  }

  private startCamera(cam: string | null) {
    const parts = (cam ?? '').split(',').map(Number);
    if (parts.length >= 2 && parts.every((n) => Number.isFinite(n))) {
      this.pendingCam = [parts[0], parts[1], parts[2] ?? 0, parts[3] ?? 0];
    } else {
      this.pendingCam = [START.x, START.z, START.yaw, START.pitch];
    }
  }

  private pendingCam: [number, number, number, number] | null = null;

  private waterDepth(x: number, z: number): number {
    if (deckAt(x, z, this.state.p, this.field) !== null) return 0;
    const h = this.field.heightAt(x, z);
    if (h < POOL_LEVEL && poolEdge(x, z, Math.max(0, this.state.p)) < 0.3) return POOL_LEVEL - h;
    return this.streamDepth(x, z, h);
  }

  private streamDepth(x: number, z: number, h: number): number {
    if (!this.field.isWater(x, z)) return 0;
    const near = nearestOnStream(x, z);
    return Math.max(0, streamWaterAt(near.s, this.state.p) - h);
  }

  // ---------------------------------------------------------------------------
  // Public API used by main.ts

  setState(count: number, goal: number, progress: number, animateNewest: boolean) {
    const s = this.state;
    if (s.count === count && s.goal === goal && s.p === progress) return;
    // The newest tree grows in: after a session ends here, or on coming back to a finished one.
    const grew = animateNewest && count >= 1 && (s.count < 0 || (count === s.count + 1 && goal === s.goal));
    this.state = { count, goal, p: progress };
    this.planted = [];
    for (let i = 0; i < count; i++) this.planted.push(treePlacement(i, goal));
    const prevP = grew ? Math.max(0, (count - 1) / goal) : progress;
    const prevTrees = grew ? this.planted.slice(0, -1) : this.planted;
    this.director.release();
    this.grow = null;
    this.moment = null;
    this.pendingMoment = grew && (stageFor(prevP) !== stageFor(progress) || (progress >= 1 && prevP < 1)) ? { stage: stageFor(progress), final: progress >= 1, from: prevP } : null;
    shared.uWave.value.w = 0;
    // A new stage's colours wait for its moment. The first tree's come with it.
    if (this.pendingMoment && prevP > 0) setPalette(prevP);
    else setPalette(progress);
    shared.uProgress.value = progress;
    shared.uGreenR.value = greenRadius(progress);
    shared.uLandR.value = landRadius(progress);
    shared.uPoolLevel.value = POOL_LEVEL;
    const wild = this.trees?.wild(progress, this.planted) ?? [];
    const prevWild = grew ? (this.trees?.wild(prevP, prevTrees) ?? []) : wild;
    const occluders = [...(this.trees?.occluders(this.planted, wild) ?? []), ...(this.props?.occluders(progress) ?? [])];
    this.field.bake(progress, [...this.planted, ...wild], Math.min(prevP, progress), [...prevTrees, ...prevWild], occluders);
    this.ground.update(progress);
    const ctx: StateContext = (this.ctx = { p: progress, count, goal, trees: this.planted, wild, prevWild, field: this.field, prevP: Math.min(prevP, progress), growing: grew });
    for (const sys of this.systems) sys.setState?.(ctx);
    this.collectObstacles();
    if (this.pendingCam) {
      const [x, z, yaw, pitch] = this.pendingCam;
      this.pendingCam = null;
      this.controls.set(x, z, yaw, pitch);
    }
    shared.uGrow.value.w = 0;
    if (grew) {
      if (this.isReady) this.startGrow(this.planted[count - 1]);
      else this.pendingGrow = true;
    }
    this.kick();
  }

  setSapling(growth: number | null) {
    this.saplingGrowth = growth;
    if (!this.trees || !this.isReady) return;
    this.trees.setSapling(growth);
    if (growth !== null && !this.trees.saplingShown) {
      const at = this.saplingSpot();
      // Bigger when it has to stand further off.
      const d = Math.hypot(at.x - this.controls.position.x, at.z - this.controls.position.z);
      this.trees.plantSapling(at, Math.min(1.9, Math.max(1, d / 4.4)));
    };
  }

  /** A clear patch a few steps in front of the player, above the Plant button on screen. */
  private saplingSpot(): THREE.Vector3 {
    const p = this.controls.position;
    const at = (x: number, z: number) => new THREE.Vector3(x, this.field.heightAt(x, z), z);
    for (const d of [8.4, 7.4, 6.4, 5.2, 4.2, 3.2]) {
      for (const off of [0.06, -0.06, 0.14, 0.22, -0.2]) {
        const a = this.controls.yaw + off;
        const x = p.x - Math.sin(a) * d;
        const z = p.z - Math.cos(a) * d;
        if (this.field.plantableAt(x, z) < 0.6 || this.field.slopeAt(x, z) > 0.5) continue;
        if (this.nearObstacles(x, z).some((o) => Math.hypot(o.x - x, o.z - z) < o.r + 0.7)) continue;
        return at(x, z);
      }
    }
    return at(p.x - Math.sin(this.controls.yaw + 0.3) * 3, p.z - Math.cos(this.controls.yaw + 0.3) * 3);
  }

  private saplingGrowth: number | null = null;

  setPaused(paused: boolean) {
    this.paused = paused;
    this.kick();
  }

  toggleOverview() {
    if (this.mode === 'flying') return;
    const f = this.flight;
    f.t = 0;
    f.dir = this.mode === 'walk' ? 1 : -1;
    if (f.dir === 1) {
      // Further out as the land grows.
      f.orbit = 40 + 13 * smoothstep(0, 1, this.state.p);
      f.from.copy(this.camera.position);
      f.fromQ.copy(this.camera.quaternion);
      this.director.release();
      if (document.pointerLockElement) document.exitPointerLock();
    }
    this.controls.frozen = false;
    this.setMode('flying');
  }

  setCam(x: number, z: number, yawDeg: number, pitchDeg: number) {
    if (this.mode !== 'walk') this.setMode('walk');
    this.director.release();
    this.controls.frozen = false;
    this.controls.set(x, z, yawDeg, pitchDeg);
    this.kick();
  }

  info() {
    const i = this.renderer.info;
    const p = this.controls.position;
    return {
      calls: i.render.calls,
      triangles: i.render.triangles,
      points: i.render.points,
      geometries: i.memory.geometries,
      textures: i.memory.textures,
      tier: this.tier,
      /** Seconds since the newest tree began to spring up, or null. */
      growing: this.grow ? +this.grow.t.toFixed(2) : null,
      /** Seconds into a new stage's moment, or null. */
      moment: this.moment ? +this.moment.t.toFixed(2) : null,
      /** True while the camera is away from the player. */
      away: this.director.away,
      fps: Math.round(this.fps),
      mode: this.mode,
      player: { x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2) },
      yawDeg: +THREE.MathUtils.radToDeg(this.controls.yaw).toFixed(1),
      pitchDeg: +THREE.MathUtils.radToDeg(this.controls.pitch).toFixed(1),
    };
  }

  // ---------------------------------------------------------------------------

  private setMode(m: Mode) {
    this.mode = m;
    this.controls.enabled = m === 'walk';
    this.onModeChange?.(m);
  }

  // ---------------------------------------------------------------------------
  // A tree is planted, a stage begins

  private reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private director = new Director();
  /** The newest tree springing up: `wait` seconds in it pops, `hold` is when the shot is over. */
  private grow: { t: number; tree: TreePlacement; wait: number; hold: number } | null = null;
  private pendingMoment: { stage: StageName; final: boolean; from: number } | null = null;
  private moment: { stage: StageName; final: boolean; from: number; t: number; shown: boolean } | null = null;

  /** True from a stage's first tree until its moment begins: the HUD waits too. */
  get stagePending(): boolean {
    return this.pendingMoment !== null;
  }

  /** What the camera planner needs to know about the land as it stands. */
  private stage(): Stage {
    return {
      blockers: [...(this.trees?.blockers() ?? []), ...(this.scatter?.blockers() ?? []), ...(this.props?.blockers() ?? [])],
      ground: (x, z) => this.field.heightAt(x, z),
      sun: shared.uSunDir.value,
    };
  }

  /** The view from the player's eyes. */
  private ownView(): Pose {
    const c = new THREE.PerspectiveCamera();
    this.controls.apply(c);
    return { position: c.position, quaternion: c.quaternion };
  }

  /** Send the camera to a shot, or home with null. A cut when the system asks for less motion. */
  private fly(shot: Shot | null, seconds: number) {
    const now = this.director.away ? { position: this.camera.position, quaternion: this.camera.quaternion } : this.ownView();
    this.director.go(now, this.ownView(), shot, this.reducedMotion ? 0 : seconds, this.stage());
    this.controls.frozen = shot !== null;
  }

  /** The newest tree springs up and life spreads out from its foot. */
  private startGrow(tree: TreePlacement) {
    shared.uGrow.value.set(tree.x, tree.z, 0, 1);
    this.grow = { t: 0, tree, wait: 0.25, hold: 4.4 };
    this.watching = true;
    const hero = this.trees?.hero;
    if (!hero || this.mode !== 'walk') return;
    const stage = this.stage();
    const own = this.ownView();
    const stay = stayPut(own, hero, this.camera, stage);
    if (stay) {
      this.director.hold(stay.ducks);
      return;
    }
    this.trees!.holdNewest = true;
    const shot = planTreeShot(hero, own.position, this.camera, stage);
    // Far trees take longer to reach, so the trip never whips past.
    const seconds = THREE.MathUtils.clamp(0.8 + shot.position.distanceTo(own.position) * 0.024, 1.35, 2.4);
    this.fly(shot, seconds);
    this.grow.wait = this.reducedMotion ? 0.3 : seconds - 0.15;
  }

  /** Any input takes the player straight back. */
  private comeBack = () => {
    this.watching = false;
    this.goHome(0.5);
  };
  /** False once the player has moved since the reward began. */
  private watching = false;

  /** Back to the player, and let what ducked stand up again. */
  private goHome(seconds: number) {
    if (!this.director.away) this.director.letGo();
    else if (!this.director.homeward) this.fly(null, seconds);
  }

  /** The beat where it pops out of the ground. */
  private popTree(tree: TreePlacement) {
    const c = this.trees?.startPop();
    if (c) this.bursts?.fire(c.at, new THREE.Vector3(tree.x, this.field.heightAt(tree.x, tree.z), tree.z), c.spread);
    // A landmark that needs no moment of its own follows while the player can see it.
    if (this.props && !this.pendingMoment && !this.director.away) this.props.pop(1.5);
  }

  private updateGrow(dt: number) {
    const g = this.grow;
    if (!g) return;
    const before = g.t;
    g.t += dt;
    if (before < g.wait && g.t >= g.wait) this.popTree(g.tree);
    const u = Math.max(0, g.t - g.wait - 0.3);
    shared.uGrow.value.z = u * 2.6 + u * u * 0.9;
    if (before < g.wait + g.hold && g.t >= g.wait + g.hold) {
      if (this.pendingMoment) this.startMoment();
      else {
        this.goHome(THREE.MathUtils.clamp(0.8 + this.camera.position.distanceTo(this.ownView().position) * 0.024, 1.6, 2.4));
        this.props?.pop(0.9);
      }
    }
    if (u > 5.5) {
      shared.uGrow.value.w = 0;
      this.grow = null;
      if (this.trees) this.trees.holdNewest = false;
      if (this.ctx) this.ctx.growing = false; // in case the systems are rebuilt later
    }
  }

  /** A new stage: its name goes up, its colours sweep over the land and its landmark arrives. */
  private startMoment() {
    const m = (this.moment = { ...this.pendingMoment!, t: 0, shown: false });
    this.pendingMoment = null;
    this.onStageUp?.({ stage: m.stage, final: m.final });
    if (m.final) this.finale?.start();
    const view = this.props?.vista(m.stage, m.final);
    // Only if the player is still watching.
    if (this.watching && this.mode === 'walk' && view) {
      this.fly(planView(view.eye, view.target, view.radius, this.camera, this.stage()), 1.7);
    }
  }

  private updateMoment(dt: number) {
    const m = this.moment;
    if (!m) return;
    m.t += dt;
    const p = this.state.p;
    const wave = shared.uWave.value;
    const tree = this.planted[this.planted.length - 1];
    const colours = m.from > 0;
    if (this.reducedMotion) {
      // The colours change softly where they are.
      if (colours) blendPalette(m.from, p, smoothstep(0.1, 1.9, m.t), false);
    } else {
      const u = Math.max(0, m.t - 0.5);
      wave.set(tree.x, tree.z, u * 9 + u * u * 11, 1 - smoothstep(3.2, 3.9, u));
      if (colours) blendPalette(m.from, p, smoothstep(0.4, 3, m.t), true);
    }
    this.sky.setState();
    if (!m.shown && m.t > (this.reducedMotion ? 0.4 : 1.5)) {
      m.shown = true;
      const at = this.props?.pop(0);
      if (at) this.bursts?.fire(at, at, m.final ? 6 : 3);
    }
    if (m.t > (m.final ? 7 : 5)) {
      wave.w = 0;
      setPalette(p);
      this.sky.setState();
      this.moment = null;
      this.goHome(1.8);
    }
  }

  /** Restart the render loop if it stopped. */
  private kick() {
    if (this.running || this.paused || document.hidden) return;
    this.running = true;
    this.last = performance.now();
    requestAnimationFrame(this.loop);
  }

  private loop = (now: number) => {
    if (this.paused || document.hidden) {
      this.running = false;
      return;
    }
    requestAnimationFrame(this.loop);
    const idle = now - this.controls.lastInput > 20_000 && !this.grow && !this.moment && !this.director.away && this.mode !== 'flying' && !this.controls.moving;
    // Idle: about 30 fps is plenty.
    if (idle && now - this.lastRender < 30) return;
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.lastRender = now;
    this.fps = this.fps * 0.95 + (dt > 0 ? 1 / dt : 0) * 0.05;
    if (!this.tierLocked && !idle && !this.grow && !this.moment && this.monitor.push(dt * 1000)) {
      const next = stepDown(this.tier);
      if (next) {
        this.tier = next;
        this.settings = tierSettings(next);
        this.applyTier();
      }
    }
    this.renderFrame(dt);
  };

  private renderFrame(dt: number) {
    this.time = this.fixedTime ?? this.time + dt;
    shared.uTime.value = this.time;
    this.updateCamera(dt);
    const player = this.controls.position;
    const eye = this.director.away && this.mode === 'walk' ? this.camera.position : player;
    shared.uPlayer.value.set(eye.x, eye.y - EYE_HEIGHT, eye.z);
    const ctx: FrameContext = { time: this.time, dt, camera: this.camera, player: eye, mode: this.mode };
    for (const sys of this.systems) sys.update?.(ctx);
    this.renderer.info.reset();
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  private updateCamera(dt: number) {
    this.updateGrow(dt);
    this.updateMoment(dt);
    if (this.director.update(dt)) {
      if (this.trees) this.trees.dirty = true;
      if (this.scatter) this.scatter.dirty = true;
    }
    if (this.mode === 'walk') {
      this.controls.update(dt);
      this.controls.apply(this.camera);
      this.director.apply(this.camera, this.time, this.reducedMotion);
      return;
    }
    const f = this.flight;
    if (!this.reducedMotion) f.angle += dt * 0.035;
    const orbit = new THREE.Vector3(Math.sin(f.angle) * f.orbit, f.orbit * 0.68, Math.cos(f.angle) * f.orbit);
    const orbitQ = new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().lookAt(orbit, new THREE.Vector3(0, 0, -3), new THREE.Vector3(0, 1, 0)),
    );
    if (this.mode === 'overview') {
      this.camera.position.copy(orbit);
      this.camera.quaternion.copy(orbitQ);
      return;
    }
    // Flying between the two.
    f.t = this.reducedMotion ? 1 : Math.min(1, f.t + dt / 2.4);
    const k = smoothstep(0, 1, f.dir === 1 ? f.t : 1 - f.t);
    this.controls.apply(this.camera);
    // Up from wherever the camera was, down to the player.
    const walkPos = f.dir === 1 ? f.from : this.camera.position.clone();
    const walkQ = f.dir === 1 ? f.fromQ : this.camera.quaternion.clone();
    const lift = Math.sin(k * Math.PI) * 12;
    this.camera.position.lerpVectors(walkPos, orbit, k);
    this.camera.position.y += lift;
    this.camera.quaternion.slerpQuaternions(walkQ, orbitQ, k);
    if (f.t >= 1) this.setMode(f.dir === 1 ? 'overview' : 'walk');
  }
}
