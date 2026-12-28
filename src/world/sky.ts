// Sky, sun, ambient light and fog. The fog colour is read back from the sky
// just above the horizon so distant land melts into the sky with no seam.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { fogDensity, lerp, smoothstep } from '../ecology';

/** Direction toward the sun: low and warm, ahead-left of the start view. */
export const SUN_DIR = new THREE.Vector3(0.6, 0.4, -0.78).normalize();

interface Look {
  turbidity: number;
  rayleigh: number;
  mie: number;
  mieG: number;
  clouds: number;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  /** Haze colour pulled toward this tint (linear), and by how much. */
  hazeTint: THREE.Color;
  hazeMix: number;
  hazeDim: number;
  skyCap: number;
}

// Three moods, blended by progress.
const DESERT: Look = {
  turbidity: 9,
  rayleigh: 1.1,
  mie: 0.007,
  mieG: 0.78,
  clouds: 0.12,
  sunColor: new THREE.Color(1.0, 0.86, 0.68),
  sunIntensity: 3.1,
  hemiSky: new THREE.Color(0.75, 0.7, 0.62),
  hemiGround: new THREE.Color(0.62, 0.48, 0.32),
  hemiIntensity: 1.05,
  hazeTint: new THREE.Color(0.95, 0.78, 0.6),
  hazeMix: 0.35,
  hazeDim: 1,
  skyCap: 0.9,
};
const OASIS: Look = {
  turbidity: 2.6,
  rayleigh: 1.6,
  mie: 0.005,
  mieG: 0.82,
  clouds: 0.32,
  sunColor: new THREE.Color(1.0, 0.9, 0.76),
  sunIntensity: 3.0,
  hemiSky: new THREE.Color(0.62, 0.72, 0.85),
  hemiGround: new THREE.Color(0.38, 0.4, 0.26),
  hemiIntensity: 0.85,
  hazeTint: new THREE.Color(0.72, 0.82, 0.92),
  hazeMix: 0.2,
  hazeDim: 1,
  skyCap: 0.75,
};
const JUNGLE: Look = {
  turbidity: 5.5,
  rayleigh: 1.9,
  mie: 0.0045,
  mieG: 0.9,
  clouds: 0.42,
  sunColor: new THREE.Color(1.0, 0.8, 0.55),
  sunIntensity: 3.4,
  hemiSky: new THREE.Color(0.5, 0.66, 0.66),
  hemiGround: new THREE.Color(0.18, 0.24, 0.12),
  hemiIntensity: 0.62,
  hazeTint: new THREE.Color(0.36, 0.6, 0.58),
  hazeMix: 0.75,
  hazeDim: 0.62,
  skyCap: 0.55,
};

function mixLook(a: Look, b: Look, t: number): Look {
  const c = (x: THREE.Color, y: THREE.Color) => x.clone().lerp(y, t);
  return {
    turbidity: lerp(a.turbidity, b.turbidity, t),
    rayleigh: lerp(a.rayleigh, b.rayleigh, t),
    mie: lerp(a.mie, b.mie, t),
    mieG: lerp(a.mieG, b.mieG, t),
    clouds: lerp(a.clouds, b.clouds, t),
    sunColor: c(a.sunColor, b.sunColor),
    sunIntensity: lerp(a.sunIntensity, b.sunIntensity, t),
    hemiSky: c(a.hemiSky, b.hemiSky),
    hemiGround: c(a.hemiGround, b.hemiGround),
    hemiIntensity: lerp(a.hemiIntensity, b.hemiIntensity, t),
    hazeTint: c(a.hazeTint, b.hazeTint),
    hazeMix: lerp(a.hazeMix, b.hazeMix, t),
    hazeDim: lerp(a.hazeDim, b.hazeDim, t),
    skyCap: lerp(a.skyCap, b.skyCap, t),
  };
}

export function lookFor(p: number): Look {
  if (p < 0.3) return mixLook(DESERT, OASIS, smoothstep(0, 0.3, p));
  return mixLook(OASIS, JUNGLE, smoothstep(0.35, 1, p));
}

export class SkySystem {
  readonly sky = new Sky();
  readonly sun = new THREE.DirectionalLight(0xffffff, 3);
  readonly hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  readonly fog = new THREE.FogExp2(0xcccccc, 0.006);
  /** Fog density before the overview thins it. */
  baseDensity = 0.006;
  private uniforms: Record<string, THREE.IUniform>;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  /** Sky reflection map for water. */
  env: THREE.Texture | null = null;
  private shadowHalf = 40;

  constructor(
    scene: THREE.Scene,
    private renderer: THREE.WebGLRenderer,
  ) {
    this.sky.scale.setScalar(4000);
    this.sky.frustumCulled = false;
    const mat = this.sky.material as THREE.ShaderMaterial;
    this.uniforms = mat.uniforms;
    this.uniforms.sunPosition.value.copy(SUN_DIR);
    this.uniforms.uFogColor = { value: new THREE.Color() };
    this.uniforms.uFogMix = { value: 1 };
    this.uniforms.uSkyCap = { value: 0.8 };
    this.uniforms.uSunGlow = { value: new THREE.Color(1, 0.85, 0.6) };
    this.uniforms.uGlowTight = { value: 40 };
    this.uniforms.cloudScale.value = 0.00022;
    this.uniforms.cloudElevation.value = 0.55;
    mat.fragmentShader = mat.fragmentShader
      .replace('uniform float time;', 'uniform float time;\nuniform vec3 uFogColor;\nuniform float uFogMix;\nuniform float uSkyCap;\nuniform vec3 uSunGlow;\nuniform float uGlowTight;')
      .replace(
        'vec3 texColor = ( Lin + L0 ) * 0.04 + sundiscColor',
        // Cap the sky's brightness (not the sun disc) so the low sun doesn't white it out.
        'vec3 bt_sky = ( Lin + L0 ) * 0.04; float bt_m = max( 1e-4, max( bt_sky.r, max( bt_sky.g, bt_sky.b ) ) );\n\t\t\tif ( bt_m > uSkyCap ) { float bt_x = bt_m - uSkyCap; bt_sky *= ( uSkyCap + bt_x / ( 1.0 + bt_x / 0.5 ) ) / bt_m; }\n\t\t\tfloat bt_c = max( dot( direction, vSunDirection ), 0.0 );\n\t\t\tbt_sky += uSunGlow * ( pow( bt_c, 1500.0 ) * 1.5 + pow( bt_c, uGlowTight ) * 0.22 + pow( bt_c, 6.0 ) * 0.05 );\n\t\t\tvec3 texColor = bt_sky + sundiscColor',
      )
      .replace(
        'gl_FragColor = vec4( texColor, 1.0 );',
        // Blend into the fog colour near (and below) the horizon: no seam with the land.
        'float bt_h = 1.0 - smoothstep( -0.02, 0.22, direction.y );\n\t\t\ttexColor = mix( texColor, uFogColor, bt_h * bt_h * uFogMix );\n\t\t\t// The sun disc is very bright; keep it inside half-float range (bloom).\n\t\t\ttexColor = clamp( texColor, 0.0, 9.0 );\n\t\t\tgl_FragColor = vec4( texColor, 1.0 );',
      );
    mat.needsUpdate = true;
    scene.add(this.sky);

    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    scene.add(this.sun, this.sun.target, this.hemi);
    scene.fog = this.fog;
  }

  configureShadows(enabled: boolean, size: number, half: number) {
    this.sun.castShadow = enabled;
    this.shadowHalf = half;
    const cam = this.sun.shadow.camera;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.near = 1;
    cam.far = 260;
    cam.updateProjectionMatrix();
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
  }

  /** Set the mood for progress `p`; reads the horizon colour back from the sky. */
  setProgress(p: number) {
    const look = lookFor(p);
    const u = this.uniforms;
    u.turbidity.value = look.turbidity;
    u.rayleigh.value = look.rayleigh;
    u.mieCoefficient.value = look.mie;
    u.mieDirectionalG.value = look.mieG;
    u.cloudCoverage.value = look.clouds;
    u.cloudDensity.value = 0.45;
    u.uSkyCap.value = look.skyCap;
    u.uSunGlow.value.copy(look.sunColor).multiplyScalar(look.skyCap);
    // Tighter glow in the clear, damp air of the jungle.
    u.uGlowTight.value = 60 + 120 * smoothstep(0.3, 1, p);
    this.sun.color.copy(look.sunColor);
    this.sun.intensity = look.sunIntensity;
    this.hemi.color.copy(look.hemiSky);
    this.hemi.groundColor.copy(look.hemiGround);
    this.hemi.intensity = look.hemiIntensity;

    const horizon = this.readHorizon() ?? new THREE.Color(0.5, 0.55, 0.6);
    const lum = horizon.r * 0.3 + horizon.g * 0.55 + horizon.b * 0.15;
    const tint = look.hazeTint.clone().multiplyScalar(lum / (look.hazeTint.r * 0.3 + look.hazeTint.g * 0.55 + look.hazeTint.b * 0.15));
    // Haze a little darker than the bright horizon, so distant trunks fade into it.
    const fogColor = horizon.lerp(tint, look.hazeMix).multiplyScalar(look.hazeDim);
    this.fog.color.copy(fogColor);
    u.uFogColor.value.copy(fogColor);
    this.baseDensity = fogDensity(p);
    this.fog.density = this.baseDensity;
    this.makeEnv();
  }

  private makeEnv() {
    const temp = new THREE.Scene();
    const parent = this.sky.parent;
    this.sky.position.set(0, 0, 0);
    temp.add(this.sky);
    try {
      const rt = this.pmrem.fromScene(temp, 0, 0.1, 10000);
      this.envRT?.dispose();
      this.envRT = rt;
      this.env = rt.texture;
    } catch {
      // Keep the previous map.
    } finally {
      parent?.add(this.sky);
    }
  }

  /** Average linear colour of the sky a few degrees above the horizon, away from the sun. */
  private readHorizon(): THREE.Color | null {
    const r = this.renderer;
    if (!r.extensions.has('EXT_color_buffer_float')) return null;
    const rt = new THREE.WebGLRenderTarget(32, 8, { type: THREE.FloatType, depthBuffer: false });
    const cam = new THREE.PerspectiveCamera(60, 4, 0.1, 10000);
    const temp = new THREE.Scene();
    const parent = this.sky.parent;
    this.sky.position.set(0, 0, 0);
    temp.add(this.sky);
    this.uniforms.uFogMix.value = 0;
    const sum = new THREE.Color(0, 0, 0);
    const buf = new Float32Array(32 * 8 * 4);
    const prevTarget = r.getRenderTarget();
    let n = 0;
    try {
      const sunAz = Math.atan2(SUN_DIR.z, SUN_DIR.x);
      // Away from the sun, so its glow doesn't bleach the haze.
      for (const da of [1.6, 2.2, 2.8, 3.4, 4.0, 4.6]) {
        const az = sunAz + da;
        const dir = new THREE.Vector3(Math.cos(az), 0.035, Math.sin(az));
        cam.position.set(0, 0, 0);
        cam.lookAt(dir);
        r.setRenderTarget(rt);
        r.render(temp, cam);
        r.readRenderTargetPixels(rt, 0, 3, 32, 2, buf);
        for (let i = 0; i < 32 * 2; i++) {
          sum.r += buf[i * 4];
          sum.g += buf[i * 4 + 1];
          sum.b += buf[i * 4 + 2];
          n++;
        }
      }
    } catch {
      n = 0;
    } finally {
      r.setRenderTarget(prevTarget);
      this.uniforms.uFogMix.value = 1;
      parent?.add(this.sky);
      rt.dispose();
    }
    if (!n || !Number.isFinite(sum.r)) return null;
    return sum.multiplyScalar(1 / n);
  }

  /** Follow the camera; keep the shadow box around the player, snapped to texels. */
  update(camPos: THREE.Vector3, focus: THREE.Vector3, time: number, overview: boolean) {
    this.sky.position.copy(camPos);
    this.uniforms.time.value = time;
    const thin = overview ? 0.3 : 1 - 0.7 * smoothstep(6, 60, camPos.y);
    this.fog.density = this.baseDensity * thin;
    const texel = (this.shadowHalf * 2) / this.sun.shadow.mapSize.x;
    const fx = Math.round(focus.x / texel) * texel;
    const fz = Math.round(focus.z / texel) * texel;
    this.sun.target.position.set(fx, 0, fz);
    this.sun.position.set(fx + SUN_DIR.x * 120, SUN_DIR.y * 120, fz + SUN_DIR.z * 120);
    this.sun.target.updateMatrixWorld();
  }
}
