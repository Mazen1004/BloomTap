// Shared GLSL and uniforms: the baked field (height + life), wind, the
// "grow" ripple after a session, leaf translucency, and a helper to patch
// Three's built-in materials so they keep lighting, shadows and fog.
import * as THREE from 'three';

/** Uniforms shared by every patched material. Mutate `.value`, never replace. */
export const shared = {
  uTime: { value: 0 },
  uField: { value: null as THREE.Texture | null },
  uField2: { value: null as THREE.Texture | null },
  uFieldHalf: { value: 90 },
  uFieldRes: { value: 241 },
  /** x, z, radius, active (1 while a new tree's life is spreading). */
  uGrow: { value: new THREE.Vector4(0, 0, 0, 0) },
  uWindDir: { value: new THREE.Vector2(0.8, 0.6).normalize() },
  uWindStrength: { value: 1 },
  /** Player's feet: grass bends away from them. */
  uPlayer: { value: new THREE.Vector3(0, 0, 12) },
  /** Progress through the month, 0..1. */
  uProgress: { value: 0 },
  uGreenR: { value: 0 },
  uWaterR: { value: 0 },
  uPoolLevel: { value: -0.45 },
  uTranslTint: { value: new THREE.Color(0.75, 0.95, 0.3) },
};

export type SharedUniforms = typeof shared;

export const NOISE_GLSL = /* glsl */ `
float bt_hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float bt_noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(bt_hash(i), bt_hash(i + vec2(1.0, 0.0)), u.x),
             mix(bt_hash(i + vec2(0.0, 1.0)), bt_hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float bt_fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * bt_noise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return v;
}
`;

export const FIELD_GLSL = /* glsl */ `
uniform sampler2D uField;
uniform sampler2D uField2;
uniform float uFieldHalf;
uniform float uFieldRes;
uniform vec4 uGrow;
uniform float uTime;
uniform vec2 uWindDir;
uniform float uWindStrength;
uniform vec3 uPlayer;
uniform float uProgress;
uniform float uGreenR;
uniform float uWaterR;
uniform float uPoolLevel;
${NOISE_GLSL}
vec2 fieldUV(vec2 xz) {
  vec2 t = (xz + uFieldHalf) / (2.0 * uFieldHalf);
  return t * ((uFieldRes - 1.0) / uFieldRes) + 0.5 / uFieldRes;
}
bool inField(vec2 xz) { return abs(xz.x) < uFieldHalf && abs(xz.y) < uFieldHalf; }
// How far the newest tree's life has spread: 1 = show the new state here.
float growMix(vec2 xz) {
  if (uGrow.w < 0.5) return 1.0;
  float d = distance(xz, uGrow.xy);
  return smoothstep(uGrow.z, uGrow.z - 2.5, d);
}
// Life outside the baked field: a soft estimate from the spring's reach.
float farLife(vec2 xz) {
  float r = length(xz);
  float wob = (bt_noise(xz * 0.05) - 0.5) * 18.0;
  return uGreenR > 0.0 ? smoothstep(uGreenR + 6.0, uGreenR - 18.0, r + wob) * (0.55 + 0.45 * uProgress) : 0.0;
}
// x = height, y = life (0..1), z = plantable (0 in water), w = wetness
vec4 sampleField(vec2 xz) {
  if (!inField(xz)) return vec4(0.0, farLife(xz), 1.0, 0.0);
  vec2 uv = fieldUV(xz);
  vec4 f = texture2D(uField, uv);
  vec4 g = texture2D(uField2, uv);
  float life = mix(f.b, f.g, growMix(xz));
  // z: plantable (not in or at the edge of water)
  return vec4(f.r, life, min(f.a, 1.0 - g.g), g.r);
}
// Young meadow: grass grows in clumps with bare soil between, filling in as the month goes on.
float meadowPatch(vec2 xz, float life) {
  float young = 1.0 - smoothstep(0.12, 0.65, uProgress);
  float clump = bt_noise(xz * 0.21);
  float patchK = smoothstep(0.42, 0.6, clump * 0.8 + life * 0.35 - 0.05 + bt_noise(xz * 0.9) * 0.12);
  return mix(1.0, patchK, young);
}
// Gusts of wind rolling over the land, 0..1.
float windGust(vec2 xz) {
  vec2 q = xz * 0.035 - uWindDir * uTime * 0.55;
  return smoothstep(0.25, 0.85, bt_noise(q) * 0.7 + bt_noise(q * 2.7 + 3.1) * 0.3);
}
`;

/** Adds yellow-green light shining through thin leaves when the sun is behind them. */
export const TRANSLUCENCY_GLSL = /* glsl */ `
#if NUM_DIR_LIGHTS > 0
{
  float bt_back = saturate(dot(-geometryNormal, directLight.direction));
  float bt_glow = pow(saturate(dot(-geometryViewDir, directLight.direction)), 3.0);
  reflectedLight.directDiffuse += diffuseColor.rgb * uTranslTint * directLight.color * (0.3 * bt_back + 0.8 * bt_glow) * bt_translucency;
}
#endif
`;

export interface Patch {
  vertexHead?: string;
  /** Replacements: [chunk include name, code] — code replaces `#include <name>`; use $& to keep it. */
  vertex?: [string, string][];
  fragmentHead?: string;
  fragment?: [string, string][];
  uniforms?: Record<string, THREE.IUniform>;
}

/** Patch a built-in material's shaders, keeping lights, shadows and fog. */
export function patchMaterial<T extends THREE.Material>(mat: T, patch: Patch, key: string): T {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, patch.uniforms ?? {});
    shader.vertexShader = (patch.vertexHead ?? '') + '\n' + shader.vertexShader;
    shader.fragmentShader = (patch.fragmentHead ?? '') + '\n' + shader.fragmentShader;
    for (const [name, code] of patch.vertex ?? []) {
      const inc = `#include <${name}>`;
      if (!shader.vertexShader.includes(inc)) throw new Error(`${key}: no ${inc}`);
      shader.vertexShader = shader.vertexShader.replace(inc, code.replace('$&', inc));
    }
    for (const [name, code] of patch.fragment ?? []) {
      const inc = `#include <${name}>`;
      if (!shader.fragmentShader.includes(inc)) throw new Error(`${key}: no ${inc}`);
      shader.fragmentShader = shader.fragmentShader.replace(inc, code.replace('$&', inc));
    }
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

/** Fragment head for materials that use translucency. */
export function translucencyHead(amount: number): string {
  return `uniform vec3 uTranslTint;\nconst float bt_translucency = ${amount.toFixed(3)};\n`;
}
