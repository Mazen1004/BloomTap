// GPU-instanced ground cover: grass, wildflowers and weeds. Each layer is a
// square tile of instances that wraps around the camera, so it never needs
// CPU updates. Instances read height and life from the baked field, sway in
// wind gusts and bend away from the player's legs.
import * as THREE from 'three';
import { grassHeight, layerAmount, type Layer } from '../ecology';
import { mulberry32 } from '../logic';
import type { TierSettings } from '../quality';
import { flower, grassTuft, merge, weed } from './plants';
import { FIELD_GLSL, TRANSLUCENCY_GLSL, patchMaterial, translucencyHead } from './shaders';
import type { FrameContext, StateContext, System } from './World';

type Kind = 'grass' | 'flower' | 'weed';

interface LayerSpec {
  kind: Kind;
  layer: Layer;
  spacing: number;
  size: number;
  /** Hide inside this radius (the dense near tile covers it). */
  innerFade: number;
  geometry: THREE.BufferGeometry;
  seed: number;
}

// Six wildflower colours (sRGB).
const PALETTE = ['#f4f1e6', '#f2c230', '#e46a3a', '#c43d6a', '#8a63c9', '#4f86d6'];

const VERT_HEAD = /* glsl */ `
attribute vec4 aOffset;
attribute float aPart;
uniform float uTile;
uniform float uInnerFade;
uniform float uAmount;
uniform float uHeight;
uniform float uKind; // 0 grass, 1 flower, 2 weed
uniform vec3 uPalette[6];
${FIELD_GLSL}
`;

const VERT_PLACE = /* glsl */ `
// Nearest copy of this instance to the camera.
vec2 bt_base = aOffset.xy + uTile * floor((cameraPosition.xz - aOffset.xy) / uTile + 0.5);
float bt_r1 = aOffset.z;
float bt_r2 = aOffset.w;
vec4 bt_F = sampleField(bt_base);
float bt_life = bt_F.y;
float bt_dist = distance(bt_base, cameraPosition.xz);
float bt_clump = bt_noise(bt_base * 0.21 + uKind * 13.0);
float bt_scale = 0.0;
float bt_dry = 0.0;
if (uKind < 0.5) {
  // Grass: patchy tufts with bare soil between while young, a meadow when lush.
  float cover = smoothstep(0.12, 0.75, bt_life + (bt_clump - 0.5) * 0.55) * uAmount * meadowPatch(bt_base, bt_life);
  bt_scale = step(bt_r1, cover * 1.05) * uHeight * (0.4 + 0.6 * fract(bt_r2 * 7.31)) * (0.6 + 0.4 * smoothstep(0.2, 0.9, bt_life + bt_clump * 0.2));
  bt_dry = 1.0 - smoothstep(0.15, 0.6, bt_life);
} else if (uKind < 1.5) {
  float cover = smoothstep(0.3, 0.8, bt_life) * smoothstep(0.35, 0.75, bt_clump) * uAmount;
  bt_scale = step(bt_r1, cover) * (0.3 + 0.35 * fract(bt_r2 * 5.7)) * (0.7 + 0.5 * uAmount);
} else {
  float cover = smoothstep(0.15, 0.55, bt_life) * (1.0 - smoothstep(0.6, 0.95, bt_clump)) * uAmount;
  bt_scale = step(bt_r1, cover * 0.7) * (0.35 + 0.5 * fract(bt_r2 * 3.3)) * (0.6 + 0.5 * uAmount);
}
bt_scale *= step(0.5, bt_F.z);
// Fade at the tile's edge and inside the near tile.
bt_scale *= 1.0 - smoothstep(uTile * 0.36, uTile * 0.49, bt_dist);
bt_scale *= smoothstep(uInnerFade * 0.85, uInnerFade, bt_dist);
float bt_angle = bt_r2 * 6.2831;
float bt_c = cos(bt_angle);
float bt_s = sin(bt_angle);
`;

const VERT_BEGIN = /* glsl */ `
vec3 transformed = vec3(position.x * bt_c - position.z * bt_s, position.y, position.x * bt_s + position.z * bt_c);
float bt_h = position.y; // 0 at the root, ~1 at the tip
transformed *= bt_scale;
// Wind: steady sway plus gusts rolling across.
float bt_gust = windGust(bt_base);
float bt_sway = sin(uTime * 1.7 + bt_r1 * 6.28 + bt_base.x * 0.3) * 0.06 + bt_gust * 0.32;
vec2 bt_bend = uWindDir * bt_sway * uWindStrength;
// Push away from the player's legs.
vec2 bt_away = bt_base - uPlayer.xz;
float bt_ad = length(bt_away);
bt_bend += (bt_ad > 1e-3 ? bt_away / bt_ad : vec2(0.0)) * (1.0 - smoothstep(0.15, 1.0, bt_ad)) * (uKind > 0.5 ? 0.4 : 0.8);
float bt_k = bt_h * bt_h * bt_scale;
transformed.xz += bt_bend * bt_k;
transformed.y -= length(bt_bend) * bt_k * 0.35;
transformed += vec3(bt_base.x, bt_F.x - 0.02, bt_base.y);
`;

const VERT_NORMAL = /* glsl */ `
vec3 objectNormal = vec3(normal.x * bt_c - normal.z * bt_s, normal.y, normal.x * bt_s + normal.z * bt_c);
objectNormal = normalize(mix(objectNormal, vec3(0.0, 1.0, 0.0), 0.55));
`;

const VERT_COLOR = /* glsl */ `
$&
{
  // Dry straw when young, rich green when lush; flowers take a palette colour.
  vec3 straw = vec3(0.62, 0.52, 0.30);
  vColor.rgb = mix(vColor.rgb, vColor.rgb * straw * 2.2, bt_dry * 0.75 * position.y);
  vColor.rgb *= 0.82 + 0.3 * fract(bt_r1 * 13.7);
  if (uKind > 0.5 && uKind < 1.5 && aPart > 0.5 && aPart < 1.5) {
    int i = int(floor(fract(bt_r2 * 3.17) * 5.999));
    vColor.rgb = uPalette[i];
  }
  // Shade the base of each tuft (self-occlusion).
  vColor.rgb *= mix(0.55, 1.0, smoothstep(0.0, 0.6, position.y));
}
`;

// worldpos/project chunks use `transformed`; there is no instanceMatrix.
export class FieldLayer {
  readonly mesh: THREE.Mesh;
  private material: THREE.MeshLambertMaterial;
  private uniforms: Record<string, THREE.IUniform>;

  constructor(readonly spec: LayerSpec) {
    const base = spec.geometry;
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    for (const name of Object.keys(base.attributes)) geo.setAttribute(name, base.attributes[name]);
    if (!base.attributes.aPart) {
      geo.setAttribute('aPart', new THREE.Float32BufferAttribute(new Float32Array(base.attributes.position.count), 1));
    }
    const n = Math.floor(spec.size / spec.spacing);
    const rnd = mulberry32(spec.seed);
    const data = new Float32Array(n * n * 4);
    let k = 0;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        data[k++] = -spec.size / 2 + (i + rnd()) * spec.spacing;
        data[k++] = -spec.size / 2 + (j + rnd()) * spec.spacing;
        data[k++] = rnd();
        data[k++] = rnd();
      }
    }
    geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(data, 4));
    geo.instanceCount = n * n;
    this.uniforms = {
      uTile: { value: spec.size },
      uInnerFade: { value: spec.innerFade },
      uAmount: { value: 0 },
      uHeight: { value: 1 },
      uKind: { value: spec.kind === 'grass' ? 0 : spec.kind === 'flower' ? 1 : 2 },
      uPalette: { value: PALETTE.map((c) => new THREE.Color(c)) },
    };
    this.material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    patchMaterial(
      this.material,
      {
        vertexHead: VERT_HEAD,
        vertex: [
          ['uv_vertex', '$&\n' + VERT_PLACE],
          ['beginnormal_vertex', VERT_NORMAL],
          ['begin_vertex', VERT_BEGIN],
          ['color_vertex', VERT_COLOR],
        ],
        fragmentHead: translucencyHead(spec.kind === 'flower' ? 0.5 : 0.7),
        fragment: [['lights_fragment_begin', '$&\n' + TRANSLUCENCY_GLSL]],
        uniforms: this.uniforms,
      },
      `bt-field-${spec.kind}`,
    );
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
  }

  setState(p: number) {
    const amount = layerAmount(this.spec.layer, p);
    this.uniforms.uAmount.value = amount;
    this.uniforms.uHeight.value = this.spec.kind === 'grass' ? grassHeight(p) : 1;
    // Don't draw layers that haven't grown yet.
    this.mesh.visible = amount > 0;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

/** All ground-cover layers; rebuilt when the quality tier changes. */
export class FieldLayers implements System {
  private layers: FieldLayer[] = [];
  private group = new THREE.Group();
  private p = 0;
  private geos: Record<string, THREE.BufferGeometry>;

  constructor(scene: THREE.Scene, tier: TierSettings) {
    scene.add(this.group);
    this.geos = {
      grassNear: merge([grassTuft(6, 3, 11)]),
      grassFar: grassTuft(4, 2, 12, 1.8),
      flower: merge([flower(1), flower(2)].map((g, i) => (i ? g.translate(0.18, 0, 0.1) : g))),
      weed: weed(5),
    };
    this.setTier(tier);
  }

  setTier(t: TierSettings) {
    for (const l of this.layers) {
      this.group.remove(l.mesh);
      l.dispose();
    }
    const nearR = t.grassNear.size * 0.49;
    this.layers = [
      new FieldLayer({ kind: 'grass', layer: 'grass', spacing: t.grassNear.spacing, size: t.grassNear.size, innerFade: 0, geometry: this.geos.grassNear, seed: 101 }),
      new FieldLayer({ kind: 'grass', layer: 'grass', spacing: t.grassFar.spacing, size: t.grassFar.size, innerFade: nearR * 0.8, geometry: this.geos.grassFar, seed: 202 }),
      new FieldLayer({ kind: 'flower', layer: 'flowers', spacing: t.flowerSpacing, size: Math.min(56, t.grassFar.size), innerFade: 0, geometry: this.geos.flower, seed: 303 }),
      new FieldLayer({ kind: 'weed', layer: 'weeds', spacing: t.weedSpacing, size: Math.min(70, t.grassFar.size), innerFade: 0, geometry: this.geos.weed, seed: 404 }),
    ];
    for (const l of this.layers) {
      this.group.add(l.mesh);
      l.setState(this.p);
    }
  }

  setState(ctx: StateContext) {
    this.p = ctx.p;
    for (const l of this.layers) l.setState(ctx.p);
  }

  update(ctx: FrameContext) {
    // Up in the overview the dense tile is pointless; keep the far grass only.
    const high = ctx.camera.position.y > 30;
    this.layers[0].mesh.visible = !high && layerAmount('grass', this.p) > 0;
  }
}
