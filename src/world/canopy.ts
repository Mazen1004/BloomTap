// From the woodland on, an invisible high leaf canopy over lush land. It is
// drawn only into the sun's shadow map (layer 1), which dapples the ground,
// grass, bushes and lower crowns with shade and sunflecks. The pool and the
// stream stay sunlit. Off in the overview.
import * as THREE from 'three';
import { canopyCover, smoothstep } from '../ecology';
import { STREAM_CLEARANCE, nearestOnStream, streamLength, waterRadius } from '../logic';
import type { TierSettings } from '../quality';
import { FIELD_HALF } from './ground';
import { canopyTexture } from './textures';
import type { FrameContext, StateContext, System } from './World';

export const CANOPY_LAYER = 1;
const LAYERS = [
  { height: 16.5, seed: 1 },
  { height: 23, seed: 2 },
];

export class Canopy implements System {
  private meshes: THREE.Mesh[] = [];
  private enabled = true;
  private key = '';

  constructor(
    private scene: THREE.Scene,
    sun: THREE.DirectionalLight,
  ) {
    sun.shadow.camera.layers.enable(CANOPY_LAYER);
  }

  setTier(t: TierSettings) {
    this.enabled = t.canopy;
    for (const m of this.meshes) m.visible = this.enabled;
  }

  setState(ctx: StateContext) {
    const cover = canopyCover(ctx.p);
    const key = `${cover.toFixed(3)}:${ctx.count}`;
    if (key === this.key) return;
    this.key = key;
    for (const m of this.meshes) {
      this.scene.remove(m);
      m.geometry.dispose();
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.dispose();
    }
    this.meshes = [];
    if (cover <= 0) return;
    const wr = waterRadius(ctx.p);
    const len = streamLength(ctx.p);
    const field = ctx.field;
    // Where leaves may close overhead: lush land away from open water.
    const mask = (x: number, z: number) => {
      const life = field.lifeAt(x, z);
      let m = smoothstep(0.5, 0.85, life);
      m *= smoothstep(wr + 2, wr + 9, Math.hypot(x, z));
      if (len > 0 && m > 0) {
        const near = nearestOnStream(x, z);
        if (near.s < len) m *= smoothstep(STREAM_CLEARANCE * 0.4, STREAM_CLEARANCE + 2, near.distance);
      }
      return m;
    };
    const size = 512;
    for (const layer of LAYERS) {
      const tex = canopyTexture(size, FIELD_HALF, mask, layer.seed);
      // Pick the alpha cut so the share of covered sky matches `cover`.
      const data = (tex.image as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, size, size).data;
      const hist = new Uint32Array(256);
      let lush = 0;
      for (let i = 3; i < data.length; i += 4) {
        hist[data[i]]++;
        if (data[i] > 20) lush++;
      }
      let want = Math.round(lush * cover * (layer.seed === 1 ? 0.8 : 0.6));
      let cut = 255;
      while (cut > 1 && want > 0) want -= hist[cut--];
      const mat = new THREE.MeshBasicMaterial({ map: tex, alphaTest: Math.max(0.05, cut / 255), side: THREE.DoubleSide });
      const geo = new THREE.PlaneGeometry(FIELD_HALF * 2, FIELD_HALF * 2);
      geo.rotateX(Math.PI / 2);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.y = layer.height;
      mesh.layers.set(CANOPY_LAYER);
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      mesh.visible = this.enabled;
      this.scene.add(mesh);
      this.meshes.push(mesh);
    }
  }

  update(ctx: FrameContext) {
    const show = this.enabled && ctx.mode === 'walk';
    for (const m of this.meshes) m.visible = show;
  }
}
