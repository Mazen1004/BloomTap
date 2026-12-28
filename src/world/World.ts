// The first-person world: scene, render loop, overview flight, growth.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { greenRadius, nearestOnStream, POOL_LEVEL, treePlacement, waterRadius, type TreePlacement } from '../logic';
import { FrameMonitor, pickTier, stepDown, tierSettings, type Tier, type TierSettings } from '../quality';
import { smoothstep } from '../ecology';
import { Controls, EYE_HEIGHT, type Obstacle } from './controls';
import { Field, Ground } from './ground';
import { shared } from './shaders';
import { SkySystem } from './sky';
import { FieldLayers } from './fieldLayer';
import { Scatter } from './scatter';
import { WELL, streamWaterAt } from '../terrain';
import { Trees } from './trees';
import { Water } from './water';
import { Well } from './well';
import { Canopy } from './canopy';
import { Life } from './life';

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

const START = { x: 0, z: 13.5, yaw: 0, pitch: -3 };

export class World {
  readonly ready: Promise<void>;
  readonly controls: Controls;
  onModeChange?: (mode: Mode) => void;

  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(70, 1, 0.1, 5000);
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
  private flight = { t: 0, from: new THREE.Vector3(), fromQ: new THREE.Quaternion(), dir: 1 as 1 | -1, angle: 0.9 };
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
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.62;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // Count every pass of a frame (bloom renders several).
    this.renderer.info.autoReset = false;

    this.sky = new SkySystem(this.scene, this.renderer);
    this.field = new Field(this.settings.groundSegments);
    this.ground = new Ground(this.scene, this.field);

    this.controls = new Controls(canvas, opts.joystick, {
      ground: (x, z) => this.field.heightAt(x, z),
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

  /** Build everything that loads asynchronously (trees, textures), then resolve `ready`. */
  private async build() {
    try {
      await this.buildSystems();
    } catch (err) {
      console.error('BloomTap world:', err);
    }
    // Re-apply state now that every system exists.
    const { count, goal, p } = this.state;
    if (count >= 0) {
      this.state.count = -1;
      this.setState(count, goal, p, false);
    }
    this.trees?.setSapling(this.saplingGrowth);
    this.isReady = true;
    // Let the GPU compile shaders with a first frame before saying we're ready.
    this.renderFrame(0);
    this.resolveReady();
    this.pendingGrow?.();
    this.pendingGrow = null;
  }

  private pendingGrow: (() => void) | null = null;

  private async buildSystems() {
    this.fieldLayers = new FieldLayers(this.scene, this.settings);
    this.scatter = new Scatter(this.scene, this.settings);
    this.water = new Water(this.scene);
    this.water.setEnv(this.sky.env);
    this.well = new Well(this.scene);
    this.systems.push(this.fieldLayers, this.scatter, this.water, this.well);
    this.trees = new Trees(this.scene, this.settings.antialias);
    this.trees.setTier(this.settings);
    this.canopy = new Canopy(this.scene, this.sky.sun);
    this.canopy.setTier(this.settings);
    this.life = new Life(this.scene, this.settings);
    this.systems.push(this.canopy, this.life);
    this.onGrowStart = (tree) => this.life?.burstAt(tree, this.field.heightAt(tree.x, tree.z));
    await this.trees.build();
    this.systems.push(this.trees);
  }

  private canopy: Canopy | null = null;
  private life: Life | null = null;

  private water: Water | null = null;
  private well: Well | null = null;
  private trees: Trees | null = null;

  private fieldLayers: FieldLayers | null = null;
  private scatter: Scatter | null = null;

  /** Rebuild the list of things the player can't walk through. */
  private collectObstacles() {
    const list: Obstacle[] = [{ x: WELL.x, z: WELL.z, r: WELL.radius }];
    if (this.trees) list.push(...this.trees.obstacles());
    if (this.scatter) list.push(...this.scatter.obstacles);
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
    this.sky.configureShadows(s.shadows, s.shadowMapSize, s.tier === 'high' ? 42 : 34);
    for (const sys of this.systems) sys.setTier?.(s);
    if (s.bloom && !this.composer) {
      // Multisampled, so leaves stay smooth with bloom on.
      const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
      this.composer = new EffectComposer(this.renderer, rt);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      // High threshold: only the sun and glints bloom, so looking at the sky doesn't white out.
      this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.16, 0.25, 4.0);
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
    this.camera.fov = w < h ? 78 : 68;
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
    // Pool and stream are baked into the field; depth = surface - land.
    const r = Math.hypot(x, z);
    const wr = waterRadius(Math.max(0, this.state.p));
    const h = this.field.heightAt(x, z);
    if (wr > 0 && r < wr + 0.5 && h < POOL_LEVEL) return POOL_LEVEL - h;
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
    this.field.bake(progress, this.planted, Math.min(prevP, progress), prevTrees);
    shared.uProgress.value = progress;
    shared.uGreenR.value = greenRadius(progress);
    shared.uWaterR.value = waterRadius(progress);
    shared.uPoolLevel.value = POOL_LEVEL;
    this.ground.update(progress);
    this.sky.setProgress(progress);
    this.water?.setEnv(this.sky.env);
    const ctx: StateContext = { p: progress, count, goal, trees: this.planted, field: this.field, prevP: Math.min(prevP, progress), growing: grew };
    for (const sys of this.systems) sys.setState?.(ctx);
    this.collectObstacles();
    if (this.pendingCam) {
      const [x, z, yaw, pitch] = this.pendingCam;
      this.pendingCam = null;
      this.controls.set(x, z, yaw, pitch);
    }
    if (grew) {
      const start = () => this.startGrow(this.planted[count - 1]);
      if (this.isReady) start();
      else this.pendingGrow = start;
    } else {
      shared.uGrow.value.w = 0;
    }
    this.kick();
  }

  setSapling(growth: number | null) {
    this.saplingGrowth = growth;
    this.trees?.setSapling(growth);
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
      fog: '#' + this.sky.fog.color.getHexString(),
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

  private growAnim: { t: number; tree: TreePlacement } | null = null;

  /** The newest tree springs up and life spreads out from its foot. */
  private startGrow(tree: TreePlacement) {
    this.growAnim = { t: 0, tree };
    shared.uGrow.value.set(tree.x, tree.z, 0, 1);
    this.onGrowStart?.(tree);
    // Turn toward it if it's out of view.
    if (this.mode === 'walk') {
      const p = this.controls.position;
      const want = Math.atan2(-(tree.x - p.x), -(tree.z - p.z));
      let d = want - this.controls.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      const halfFov = THREE.MathUtils.degToRad(this.camera.fov * this.camera.aspect * 0.4);
      if (Math.abs(d) > halfFov) this.turn = { from: this.controls.yaw, to: this.controls.yaw + d, t: 0 };
    }
  }

  onGrowStart?: (tree: TreePlacement) => void;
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
    // Keep the shadow box a little ahead of the player.
    const focus = new THREE.Vector3();
    if (this.mode === 'walk') {
      this.camera.getWorldDirection(focus);
      focus.y = 0;
      focus.normalize().multiplyScalar(this.settings.tier === 'high' ? 14 : 10).add(player);
    }
    this.sky.update(this.camera.position, focus, this.time, this.mode !== 'walk');
    this.renderer.info.reset();
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  private updateCamera(dt: number) {
    if (this.growAnim) {
      const g = this.growAnim;
      g.t += dt;
      shared.uGrow.value.z = smoothstep(0, 4.5, g.t) * 10 + g.t * 0.6;
      if (g.t > 6) {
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
    f.angle += dt * 0.035;
    const orbit = new THREE.Vector3(Math.sin(f.angle) * 78, 66, Math.cos(f.angle) * 78);
    const orbitQ = new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().lookAt(orbit, new THREE.Vector3(0, -4, 0), new THREE.Vector3(0, 1, 0)),
    );
    if (this.mode === 'overview') {
      this.camera.position.copy(orbit);
      this.camera.quaternion.copy(orbitQ);
      return;
    }
    // Flying between the two.
    f.t = Math.min(1, f.t + dt / 2.4);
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
