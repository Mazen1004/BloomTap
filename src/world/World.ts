// The first-person world: scene, render loop, overview flight, growth.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { greenRadius, nearestOnStream, POOL_LEVEL, treePlacement, type TreePlacement } from '../logic';
import { FrameMonitor, pickTier, stepDown, tierSettings, type Tier, type TierSettings } from '../quality';
import { smoothstep } from '../ecology';
import { START } from '../layout';
import { poolEdge, streamWaterAt } from '../terrain';
import { Controls, EYE_HEIGHT, type Obstacle } from './controls';
import { Field } from './field';
import { Bursts } from './fx';
import { Grass } from './grass';
import { Ground } from './ground';
import { Horizon } from './horizon';
import { Life } from './life';
import { setPalette } from './palette';
import { Props, deckAt } from './props';
import { Scatter } from './scatter';
import { SkySystem } from './sky';
import { shared } from './toon';
import { Trees } from './trees';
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
  player: THREE.Vector3;
  mode: Mode;
}

export class World {
  readonly ready: Promise<void>;
  readonly controls: Controls;
  onModeChange?: (mode: Mode) => void;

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
      this.systems.push(this.sky, new Horizon(this.scene), new Grass(this.scene), new Water(this.scene), this.props, this.scatter, this.trees, new Life(this.scene), this.bursts);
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
    setPalette(progress);
    shared.uProgress.value = progress;
    shared.uGreenR.value = greenRadius(progress);
    shared.uPoolLevel.value = POOL_LEVEL;
    const occluders = [...(this.trees?.occluders(this.planted) ?? []), ...(this.props?.occluders(progress) ?? [])];
    this.field.bake(progress, this.planted, Math.min(prevP, progress), prevTrees, occluders);
    this.ground.update(progress);
    const ctx: StateContext = { p: progress, count, goal, trees: this.planted, field: this.field, prevP: Math.min(prevP, progress), growing: grew };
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
      if (document.pointerLockElement) document.exitPointerLock();
    }
    this.setMode('flying');
  }

  setCam(x: number, z: number, yawDeg: number, pitchDeg: number) {
    if (this.mode !== 'walk') this.setMode('walk');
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
      growing: this.growAnim ? +this.growAnim.t.toFixed(2) : null,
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

  private growAnim: { t: number; tree: TreePlacement; wait: number } | null = null;

  /** The newest tree springs up and life spreads out from its foot. */
  private startGrow(tree: TreePlacement) {
    shared.uGrow.value.set(tree.x, tree.z, 0, 1);
    let wait = 0.25;
    // Turn toward it if it's out of view.
    if (this.mode === 'walk') {
      const p = this.controls.position;
      const want = Math.atan2(-(tree.x - p.x), -(tree.z - p.z));
      let d = want - this.controls.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      const halfFov = Math.atan(Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.camera.aspect) * 0.8;
      if (Math.abs(d) > halfFov) {
        const to = this.controls.yaw + d;
        // A sweeping turn, or a cut when the system asks for less motion.
        if (this.reducedMotion) this.controls.yaw = to;
        else {
          this.turn = { from: this.controls.yaw, to, t: 0 };
          wait = 1.1;
        }
      }
    }
    this.growAnim = { t: 0, tree, wait };
  }

  private reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** The beat where it pops out of the ground. */
  private popTree(tree: TreePlacement) {
    const c = this.trees?.startPop();
    if (c) this.bursts?.fire(c.at, new THREE.Vector3(tree.x, this.field.heightAt(tree.x, tree.z), tree.z), c.spread);
    if (this.props) this.props.popping = true;
  }

  private turn: { from: number; to: number; t: number } | null = null;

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
    const idle = now - this.controls.lastInput > 20_000 && !this.growAnim && this.mode !== 'flying' && !this.controls.moving;
    // Idle: about 30 fps is plenty.
    if (idle && now - this.lastRender < 30) return;
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.lastRender = now;
    this.fps = this.fps * 0.95 + (dt > 0 ? 1 / dt : 0) * 0.05;
    if (!this.tierLocked && !idle && this.monitor.push(dt * 1000)) {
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
    shared.uPlayer.value.set(player.x, player.y - EYE_HEIGHT, player.z);
    const ctx: FrameContext = { time: this.time, dt, camera: this.camera, player, mode: this.mode };
    for (const sys of this.systems) sys.update?.(ctx);
    this.renderer.info.reset();
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  private updateCamera(dt: number) {
    if (this.growAnim) {
      const g = this.growAnim;
      const before = g.t;
      g.t += dt;
      if (before < g.wait && g.t >= g.wait) this.popTree(g.tree);
      const u = Math.max(0, g.t - g.wait - 0.3);
      shared.uGrow.value.z = u * 2.6 + u * u * 0.9;
      if (u > 5.5) {
        shared.uGrow.value.w = 0;
        this.growAnim = null;
      }
    }
    if (this.turn) {
      const t = this.turn;
      t.t += dt / 1.3;
      const k = smoothstep(0, 1, Math.min(1, t.t));
      this.controls.yaw = t.from + (t.to - t.from) * k;
      if (t.t >= 1) this.turn = null;
    }
    if (this.mode === 'walk') {
      this.controls.update(dt);
      this.controls.apply(this.camera);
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
    const walkPos = this.camera.position.clone();
    const walkQ = this.camera.quaternion.clone();
    const lift = Math.sin(k * Math.PI) * 12;
    this.camera.position.lerpVectors(walkPos, orbit, k);
    this.camera.position.y += lift;
    this.camera.quaternion.slerpQuaternions(walkQ, orbitQ, k);
    if (f.t >= 1) this.setMode(f.dir === 1 ? 'overview' : 'walk');
  }
}
