// First-person controls. Desktop: click the land for Pointer Lock, WASD or
// arrows to walk, Shift to run, Esc to let go; dragging with the mouse also
// looks. Touch: drag to look, the on-screen stick to walk. Only the canvas
// and the stick take input, so taps on the HUD never turn the view.
import * as THREE from 'three';
import { WORLD_HALF } from '../logic';

export const EYE_HEIGHT = 1.7;
const WALK = 3.2;
const RUN = 7;
/** Deepest water the player can wade through, metres. */
const WADE_DEPTH = 1.15;

export interface Obstacle {
  x: number;
  z: number;
  r: number;
}

export interface GroundQuery {
  /** Height of the land (the bottom, under water). */
  ground(x: number, z: number): number;
  /** Depth of water over the land here, 0 on dry land. */
  waterDepth(x: number, z: number): number;
  /** Trunks and stones near (x, z). */
  obstacles(x: number, z: number): readonly Obstacle[];
}

export class Controls {
  readonly position = new THREE.Vector3(0, EYE_HEIGHT, 12);
  yaw = 0; // radians, 0 = looking toward -z
  pitch = 0;
  enabled = true;
  locked = false;
  onLockChange?: (locked: boolean) => void;
  onFirstMove?: () => void;
  /** The player means it: a key, the stick, a press or more than a nudge of the mouse. */
  onInput?: () => void;
  /** Standing still while the camera is elsewhere. */
  frozen = false;
  /** Time of the last input, for idle detection. */
  lastInput = performance.now();

  private keys = new Set<string>();
  private stick = new THREE.Vector2();
  private stickId: number | null = null;
  private lookId: number | null = null;
  private lastX = 0;
  private lastY = 0;
  private moved = false;
  private nudge = 0;
  private eyeY = EYE_HEIGHT;
  private bob = 0;
  private still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(
    private canvas: HTMLCanvasElement,
    private joystick: HTMLElement,
    private query: GroundQuery,
  ) {
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', this.onLock);
    document.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', () => this.keys.clear());
    joystick.addEventListener('pointerdown', this.onStickDown);
    joystick.addEventListener('pointermove', this.onStickMove);
    joystick.addEventListener('pointerup', this.onStickUp);
    joystick.addEventListener('pointercancel', this.onStickUp);
  }

  private touched() {
    this.lastInput = performance.now();
    if (!this.moved) {
      this.moved = true;
      this.onFirstMove?.();
    }
  }

  private look(dx: number, dy: number, k: number) {
    if (!this.enabled) return;
    this.yaw -= dx * k;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * k, -1.35, 1.35);
    this.touched();
    this.nudge += Math.abs(dx) + Math.abs(dy);
    if (this.nudge < 24) return;
    this.nudge = 0;
    this.onInput?.();
  }

  private onPointerDown = (e: PointerEvent) => {
    if (!this.enabled) return;
    this.nudge = 0;
    if (e.pointerType === 'mouse' && !this.locked && e.button === 0) {
      // A click asks for Pointer Lock; dragging before it is granted still looks.
      this.canvas.requestPointerLock?.()?.catch?.(() => {});
    }
    if (this.lookId !== null) return;
    this.lookId = e.pointerId;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.canvas.setPointerCapture?.(e.pointerId);
  };

  private onPointerMove = (e: PointerEvent) => {
    if (e.pointerId !== this.lookId || this.locked) return;
    const dx = e.clientX - this.lastX;
    const dy = e.clientY - this.lastY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.look(dx, dy, e.pointerType === 'touch' ? 0.0055 : 0.0042);
  };

  private onPointerUp = (e: PointerEvent) => {
    if (e.pointerId === this.lookId) this.lookId = null;
  };

  private onMouseMove = (e: MouseEvent) => {
    if (!this.locked) return;
    this.look(e.movementX, e.movementY, 0.0022);
  };

  private onLock = () => {
    this.locked = document.pointerLockElement === this.canvas;
    this.lookId = null;
    this.onLockChange?.(this.locked);
  };

  private typing(e: KeyboardEvent): boolean {
    const t = e.target as HTMLElement | null;
    return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || !!t.closest?.('dialog'));
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (this.typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.code;
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'].includes(k)) {
      if (!e.repeat) this.onInput?.();
      this.keys.add(k);
      if (k.startsWith('Arrow')) e.preventDefault();
      this.touched();
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private onStickDown = (e: PointerEvent) => {
    e.preventDefault();
    this.stickId = e.pointerId;
    this.onInput?.();
    this.joystick.setPointerCapture?.(e.pointerId);
    this.onStickMove(e);
  };

  private onStickMove = (e: PointerEvent) => {
    if (e.pointerId !== this.stickId) return;
    const r = this.joystick.getBoundingClientRect();
    const max = r.width / 2;
    let dx = e.clientX - (r.left + max);
    let dy = e.clientY - (r.top + max);
    const len = Math.hypot(dx, dy);
    if (len > max) {
      dx *= max / len;
      dy *= max / len;
    }
    this.stick.set(dx / max, dy / max);
    const knob = this.joystick.firstElementChild as HTMLElement | null;
    if (knob) knob.style.transform = `translate(${dx * 0.6}px, ${dy * 0.6}px)`;
    this.touched();
  };

  private onStickUp = (e: PointerEvent) => {
    if (e.pointerId !== this.stickId) return;
    this.stickId = null;
    this.stick.set(0, 0);
    const knob = this.joystick.firstElementChild as HTMLElement | null;
    if (knob) knob.style.transform = '';
  };

  get moving(): boolean {
    return this.keys.size > 0 || this.stick.lengthSq() > 0.01;
  }

  /** Place the player (on the ground) looking along yaw/pitch, in degrees. */
  set(x: number, z: number, yawDeg: number, pitchDeg: number) {
    this.position.x = x;
    this.position.z = z;
    this.yaw = THREE.MathUtils.degToRad(yawDeg);
    this.pitch = THREE.MathUtils.degToRad(pitchDeg);
    this.eyeY = this.query.ground(x, z) + EYE_HEIGHT;
    this.position.y = Math.max(this.eyeY, this.waterLine(x, z));
  }

  private waterLine(x: number, z: number): number {
    const d = this.query.waterDepth(x, z);
    return d > 0 ? this.query.ground(x, z) + d + 0.5 : -Infinity;
  }

  update(dt: number) {
    if (!this.enabled || this.frozen) return;
    let fx = 0;
    let fz = 0;
    const k = this.keys;
    if (k.has('KeyW') || k.has('ArrowUp')) fz += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) fz -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) fx += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) fx -= 1;
    fx += this.stick.x;
    fz -= this.stick.y;
    const len = Math.hypot(fx, fz);
    if (len > 1) {
      fx /= len;
      fz /= len;
    }
    const p = this.position;
    if (len > 0.01) {
      const run = k.has('ShiftLeft') || k.has('ShiftRight') || this.stick.length() > 0.95;
      let speed = run ? RUN : WALK;
      const depth = this.query.waterDepth(p.x, p.z);
      if (depth > 0) speed *= THREE.MathUtils.lerp(0.75, 0.4, Math.min(1, depth / WADE_DEPTH));
      const sin = Math.sin(this.yaw);
      const cos = Math.cos(this.yaw);
      // Forward is -z rotated by yaw.
      const dx = (-sin * fz + cos * fx) * speed * dt;
      const dz = (-cos * fz - sin * fx) * speed * dt;
      this.tryMove(dx, dz);
      this.bob += dt * speed * 2.2;
    }
    const ground = this.query.ground(p.x, p.z);
    const target = ground + EYE_HEIGHT + (this.still ? 0 : Math.sin(this.bob) * 0.025);
    // Ease the eye over bumps; never sink below the land.
    this.eyeY += (target - this.eyeY) * Math.min(1, dt * 10);
    this.eyeY = Math.max(this.eyeY, ground + 1.2);
    p.y = this.eyeY;
  }

  private tryMove(dx: number, dz: number) {
    const p = this.position;
    let nx = p.x + dx;
    let nz = p.z + dz;
    // Too deep: stay out (try sliding along each axis).
    if (this.query.waterDepth(nx, nz) > WADE_DEPTH) {
      if (this.query.waterDepth(nx, p.z) <= WADE_DEPTH) nz = p.z;
      else if (this.query.waterDepth(p.x, nz) <= WADE_DEPTH) nx = p.x;
      else return;
    }
    // Slide around trunks and stones.
    for (let pass = 0; pass < 2; pass++) {
      for (const o of this.query.obstacles(nx, nz)) {
        const ox = nx - o.x;
        const oz = nz - o.z;
        const d = Math.hypot(ox, oz);
        const min = o.r + 0.3;
        if (d < min && d > 1e-5) {
          nx = o.x + (ox / d) * min;
          nz = o.z + (oz / d) * min;
        }
      }
    }
    const lim = WORLD_HALF - 0.5;
    p.x = THREE.MathUtils.clamp(nx, -lim, lim);
    p.z = THREE.MathUtils.clamp(nz, -lim, lim);
  }

  /** Point the camera from the player's eyes. */
  apply(camera: THREE.PerspectiveCamera) {
    camera.position.copy(this.position);
    camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }
}
