// One shading model for the whole world. Soft two-step light with a tinted
// shade colour (never black), light bounced up from the ground, a warm rim
// toward the sun, and haze that melts into the same gradient the sky uses.
import * as THREE from 'three';
import { PAL, PALETTE_GLSL } from './palette';

/** Uniforms shared by every material. Mutate `.value`, never replace. */
export const shared = {
  uTime: { value: 0 },
  uField: { value: null as THREE.Texture | null },
  uField2: { value: null as THREE.Texture | null },
  uFieldHalf: { value: 90 },
  uFieldRes: { value: 241 },
  /** x, z, radius, active (1 while a new tree's life is spreading). */
  uGrow: { value: new THREE.Vector4(0, 0, 0, 0) },
  /** x, z, radius, active: a new stage's colours sweeping over the land. */
  uWave: { value: new THREE.Vector4(0, 0, 0, 0) },
  uWindDir: { value: new THREE.Vector2(0.86, 0.5).normalize() },
  uWindStrength: { value: 1 },
  /** Player's feet: grass bends away from them. */
  uPlayer: { value: new THREE.Vector3(0, 0, 12) },
  /** Progress through the month, 0..1. */
  uProgress: { value: 0 },
  uGreenR: { value: 0 },
  /** How far the meadow has run, beyond the baked field too. */
  uLandR: { value: 0 },
  uPoolLevel: { value: -0.45 },
  /** Toward the light. */
  uSunDir: { value: new THREE.Vector3(0.6, 0.6, 0.2).normalize() },
  /** Where the sun is drawn in the sky (a little lower and further ahead than the light). */
  uSunDisc: { value: new THREE.Vector3(0.6, 0.4, -0.7).normalize() },
  uHaze: { value: 0.15 },
  /** Shadows fade out past this distance from the player. */
  uShadowReach: { value: 40 },
};

const SHARED_GLSL = /* glsl */ `
uniform float uTime;
uniform sampler2D uField;
uniform sampler2D uField2;
uniform float uFieldHalf;
uniform float uFieldRes;
uniform vec4 uGrow;
uniform vec4 uWave;
uniform vec2 uWindDir;
uniform float uWindStrength;
uniform vec3 uPlayer;
uniform float uProgress;
uniform float uGreenR;
uniform float uLandR;
uniform float uPoolLevel;
uniform vec3 uSunDir;
uniform vec3 uSunDisc;
uniform float uHaze;
uniform float uShadowReach;
${PALETTE_GLSL}
`;

export const NOISE_GLSL = /* glsl */ `
// Opposite normals can cancel out between vertices; fall back to straight up.
vec3 btUnit(vec3 v) { float l = dot(v, v); return l > 1e-10 ? v * inversesqrt(l) : vec3(0.0, 1.0, 0.0); }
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
// Two octaves, roughly 0..1.
float bt_soft(vec2 p) { return bt_noise(p) * 0.68 + bt_noise(p * 2.1 + 17.1) * 0.32; }
`;

/** The baked field (height, life, path, water), growth and wind. */
export const FIELD_GLSL = /* glsl */ `
vec2 fieldUV(vec2 xz) {
  // The grid is packed towards the middle: see PACK in field.ts.
  vec2 t = 0.5 + asinh(xz * (sinh(2.0) / uFieldHalf)) / 4.0;
  return t * ((uFieldRes - 1.0) / uFieldRes) + 0.5 / uFieldRes;
}
bool inField(vec2 xz) { return abs(xz.x) < uFieldHalf && abs(xz.y) < uFieldHalf; }
// How far the newest tree's life has spread: 1 = show the new state here.
float growMix(vec2 xz) {
  if (uGrow.w < 0.5) return 1.0;
  return smoothstep(uGrow.z, uGrow.z - 2.0, distance(xz, uGrow.xy));
}
// 1 on the crest of the ring of new life as it ripples outward.
float growRing(vec2 xz) {
  if (uGrow.w < 0.5) return 0.0;
  float d = distance(xz, uGrow.xy) - uGrow.z + 1.2;
  return exp(-d * d * 0.9) * smoothstep(13.0, 6.0, uGrow.z);
}
// A new stage's colours: 1 where they have arrived, 0 where the old ones still stand.
float waveMix(vec2 xz) {
  if (uWave.w < 0.001) return 1.0;
  return smoothstep(uWave.z, uWave.z - 7.0, distance(xz, uWave.xy) + (bt_noise(xz * 0.3) - 0.5) * 3.0);
}
// The bright crest of that wave.
float waveCrest(vec2 xz) {
  if (uWave.w < 0.001) return 0.0;
  float d = (distance(xz, uWave.xy) + (bt_noise(xz * 0.3) - 0.5) * 3.0 - uWave.z + 2.0) * 0.42;
  return exp(-d * d) * uWave.w;
}
// Plants that came with the newest tree rise as its ring of life reaches them.
vec3 btPop(vec3 W, vec3 root, float fresh) {
  if (fresh < 0.5 || uGrow.w < 0.5) return W;
  float k = clamp((uGrow.z - distance(root.xz, uGrow.xy)) * 0.2, 0.0, 1.0);
  float s = k * k * (3.0 - 2.0 * k) * (1.0 + 0.22 * sin(k * 3.1416));
  return root + (W - root) * vec3(mix(s, sqrt(s), 0.4), s, mix(s, sqrt(s), 0.4));
}
// Life outside the baked field: a soft estimate from the meadow's reach.
float farLife(vec2 xz) {
  float wob = (bt_noise(xz * 0.04) - 0.5) * 22.0;
  return uLandR > 0.0 ? smoothstep(uLandR + 6.0, uLandR - 14.0, length(xz) + wob) : 0.0;
}
// x = height, y = life 0..1, z = plantable (0 in water, on the path, under props), w = wetness
vec4 sampleField(vec2 xz) {
  if (!inField(xz)) return vec4(0.0, farLife(xz), 1.0, 0.0);
  vec2 uv = fieldUV(xz);
  vec4 f = texture2D(uField, uv);
  vec4 g = texture2D(uField2, uv);
  return vec4(f.r, mix(f.b, f.g, growMix(xz)), f.a, g.r);
}
// Gusts of wind rolling over the land, 0..1.
float windGust(vec2 xz) {
  vec2 q = xz * 0.055 - uWindDir * uTime * 0.42;
  return smoothstep(0.3, 0.8, bt_noise(q) * 0.75 + bt_noise(q * 2.3 + 3.1) * 0.25);
}
// Where the meadow has closed: a soft-edged, wobbly outline, not a gradient.
float meadow(vec2 xz, float life) {
  float n = bt_noise(xz * 0.34) * 0.6 + bt_noise(xz * 0.95 + 4.7) * 0.4;
  return smoothstep(0.34, 0.46, life + (n - 0.5) * 0.42);
}
// Base colour of living ground. Grass blades use the same value at their
// roots, so the carpet and the land under it are one surface.
vec3 grassBase(vec2 xz) {
  float n = bt_soft(xz * 0.085);
  float m = bt_noise(xz * 0.3 + 31.0);
  vec3 c = mix(cGrassB, cGrassA, smoothstep(0.34, 0.66, n + (m - 0.5) * 0.25));
  return c;
}
`;

export const SHADE_GLSL = /* glsl */ `
// Light on a surface. lit: how much sun reaches it; ao: how open it is.
vec3 btShade(vec3 albedo, vec3 N, vec3 V, float shadow, float ao, float wrap) {
  float h = (dot(N, uSunDir) + wrap) / (1.0 + wrap);
  float lit = smoothstep(0.0, 0.34, h) * 0.8 + smoothstep(0.42, 0.9, h) * 0.2;
  lit *= shadow;
  vec3 shade = cShade * (0.86 + 0.24 * N.y) * mix(0.62, 1.0, ao);
  vec3 L = mix(shade, cSun * mix(0.85, 1.0, ao), lit);
  L += cBounce * 0.2 * (0.5 - 0.5 * N.y) * ao;
  vec3 c = albedo * L;
  // A touch of extra saturation where light turns to shade.
  float edge = lit * (1.0 - lit) * 4.0;
  c *= mix(vec3(1.0), vec3(1.06, 0.98, 0.94), edge * 0.6);
  // Rim of warm light on upper edges.
  float f = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.2);
  c += cRim * (albedo * 0.7 + 0.1) * f * (0.12 + 0.5 * lit) * smoothstep(-0.25, 0.55, N.y) * ao;
  return c;
}
// Sky colour in a direction; haze uses it too, so there is never a seam.
vec3 btSky(vec3 d) {
  float y = d.y;
  vec3 c = mix(cSkyLow, cSkyMid, smoothstep(0.0, 0.2, y));
  c = mix(c, cSkyTop, smoothstep(0.1, 0.62, y));
  float s = max(dot(d, uSunDisc), 0.0);
  c = mix(c, cGlow, pow(s, 9.0) * 0.38 + pow(s, 70.0) * 0.35);
  return c;
}
vec3 btHaze(vec3 c, vec3 W) {
  vec3 v = W - cameraPosition;
  float d = length(v);
  float k = 1.0 - exp(-pow(d * 0.01, 1.35) * uHaze * 1.9);
  vec3 dir = v / max(d, 1e-3);
  dir.y = max(dir.y, 0.0) * 0.35;
  return mix(c, btSky(normalize(dir)), clamp(k, 0.0, 0.94));
}
// Soft shoulder: brights roll off together, so colours stay vivid instead of clipping.
vec3 btGrade(vec3 c) {
  c = clamp(c, 0.0, 8.0);
  float m = max(c.r, max(c.g, c.b));
  float k = m > 0.82 ? (0.82 + 0.18 * (1.0 - exp(-(m - 0.82) / 0.18))) / m : 1.0;
  return c * k;
}
`;

/** Plants swaying: `w` is how much a vertex moves, `ph` its own phase. */
export const SWAY_GLSL = /* glsl */ `
vec3 btSway(vec3 W, vec3 root, float w, float ph) {
  float g = windGust(root.xz);
  float t = uTime;
  float a = sin(t * 1.3 + root.x * 0.35 + root.z * 0.2) * 0.5 + 0.5;
  vec2 main = uWindDir * (0.35 * a + 0.9 * g);
  vec2 flutter = vec2(sin(t * 2.6 + ph * 6.28 + W.y), cos(t * 2.1 + ph * 9.1 + W.x)) * (0.16 + 0.2 * g);
  vec3 o = vec3(0.0);
  o.xz = (main + flutter) * w * uWindStrength;
  o.y = (sin(t * 2.2 + ph * 12.0) * 0.1 - 0.12 * g) * w * uWindStrength;
  return W + o;
}
`;

export interface ToonOptions {
  /** Code run on the world position: may change `W` (world), `N` (world normal), `col`, `dat`. */
  vertex?: string;
  vertexHead?: string;
  /** GLSL: share of the usual haze. */
  haze?: string;
  /** Code that may change `albedo`, `N`, `ao`, `alpha`, `glow` (added light). */
  fragment?: string;
  fragmentHead?: string;
  uniforms?: Record<string, THREE.IUniform>;
  /** How strongly cast shadows darken it, 0..1. */
  receive?: number;
  /** Softer light wrap for foliage. */
  wrap?: number;
  side?: THREE.Side;
  transparent?: boolean;
  depthWrite?: boolean;
  /** Instances with aTint.w = 1 pop up as the newest tree's ring of life reaches them. */
  pops?: boolean;
  /** Soft plants that duck out of the way right in front of the camera. */
  shy?: boolean;
}

/**
 * The shared material. Geometry carries `aCol` (colour) and `aDat`
 * (ao, sway, kind, random); instances may carry `aTint`.
 * kind: 0 own colour; 1 leaf, 2 second leaf, 3 palm, 4 tall, 5 blossom,
 * 6 trunk, 7 rock (aCol.r = position along that palette gradient), 8 glows,
 * 9 petal (the instance's own colour), 10 stalk (stems, reeds, tall grass).
 */
export function toonMaterial(o: ToonOptions = {}): THREE.ShaderMaterial {
  const receive = (o.receive ?? 1).toFixed(3);
  const wrap = (o.wrap ?? 0.25).toFixed(3);
  const mat = new THREE.ShaderMaterial({
    lights: true,
    side: o.side ?? THREE.FrontSide,
    transparent: o.transparent ?? false,
    depthWrite: o.depthWrite ?? true,
    uniforms: {},
    defines: { ...(o.pops ? { POPS: 1 } : {}), ...(o.shy ? { SHY: 1 } : {}) },
    vertexShader: /* glsl */ `
#include <common>
#include <shadowmap_pars_vertex>
${SHARED_GLSL}
${NOISE_GLSL}
${FIELD_GLSL}
${SWAY_GLSL}
attribute vec3 aCol;
attribute vec4 aDat;
#ifdef USE_INSTANCING
attribute vec4 aTint;
#endif
// Centroid: on slivers the pixel centre can lie outside the triangle, which throws colours far out of range.
centroid varying vec3 vCol;
centroid varying vec3 vN;
varying vec3 vW;
centroid varying vec4 vDat;
${o.vertexHead ?? ''}
void main() {
  #ifdef USE_INSTANCING
  mat4 M = modelMatrix * instanceMatrix;
  vec4 tint = aTint;
  #else
  mat4 M = modelMatrix;
  vec4 tint = vec4(0.5, 0.5, 0.0, 0.0);
  #endif
  vec3 W = (M * vec4(position, 1.0)).xyz;
  vec3 root = M[3].xyz;
  vec3 N = btUnit(mat3(M) * normal);
  #ifdef USE_INSTANCING
  btK = waveMix(root.xz);
  #else
  btK = waveMix(W.xz);
  #endif
  vec3 col = aCol;
  vec4 dat = aDat;
  float kind = dat.z;
  if (kind > 0.5 && kind < 7.5) {
    float t = clamp(aCol.r + (tint.y - 0.5) * 0.22, 0.0, 1.0);
    if (kind < 1.5) {
      // Broadleaf crowns: two families of green (or autumn gold) and blossom trees.
      vec3 k1 = mix(cLeafShade, cLeafLight, t);
      vec3 k2 = mix(cLeaf2Shade, cLeaf2Light, t);
      vec3 k3 = mix(cBloomShade, cBloomLight, t);
      col = mix(k1, k2, smoothstep(0.55, 0.75, tint.x));
      col = mix(col, k3, step(0.5, tint.z));
    }
    else if (kind < 2.5) col = mix(cLeaf2Shade, cLeaf2Light, t);
    else if (kind < 3.5) col = mix(cPalmShade, cPalmLight, t);
    else if (kind < 4.5) {
      // Giants: mostly deep green, here and there one in flower.
      col = mix(mix(cTallShade, cTallLight, t), mix(cLeafShade, cLeafLight, t), tint.x * 0.5);
      col = mix(col, mix(cBloomShade, cBloomLight, t * 0.9), step(0.5, tint.z));
    }
    else if (kind < 5.5) col = mix(cBloomShade, cBloomLight, t);
    else if (kind < 6.5) col = mix(cTrunkShade, cTrunkLight, t);
    else col = mix(cRockA, cRockB, t);
  }
  // No two crowns quite alike: cooler and deeper to warmer and brighter.
  if (kind > 0.5 && kind < 4.5) col *= mix(vec3(0.72, 0.9, 1.06), vec3(1.2, 1.07, 0.8), fract(tint.x * 3.7 + 0.15));
  // Stems, reeds and tall grass belong to the meadow, not to the trees.
  if (kind > 9.5) col = mix(cGrassB * 0.72, cGrassTip, clamp(aCol.r, 0.0, 1.0) * 0.85);
  #ifdef USE_INSTANCING
  // Petals take the instance's own colour.
  if (kind > 8.5 && kind < 9.5) col = tint.rgb * mix(vec3(0.72, 0.66, 0.78), vec3(1.0), aCol.r);
  #endif
  float kindOut = kind;
  W = btSway(W, root, dat.y, dat.w + tint.x);
  // Plants that arrive with the newest tree pop up as its ring of life reaches them.
  #ifdef USE_INSTANCING
  #ifdef POPS
  W = btPop(W, root, tint.w);
  #endif
  #ifdef SHY
  // Lie down before the lens instead of filling it.
  float shy = smoothstep(0.5, 2.3, distance(root.xz, cameraPosition.xz)) + smoothstep(2.0, 4.0, cameraPosition.y - root.y);
  shy = min(shy, 1.0);
  W = root + (W - root) * vec3(mix(0.55, 1.0, shy), mix(0.24, 1.0, shy), mix(0.55, 1.0, shy));
  #endif
  #endif
  // Where the surface looks up cast shadows; grass uses its root, so blades shade as one carpet.
  vec3 shadowAt = W;
  ${o.vertex ?? ''}
  vec4 worldPosition = vec4(shadowAt, 1.0);
  vec4 mvPosition = viewMatrix * vec4(W, 1.0);
  vec3 transformedNormal = normalize((viewMatrix * vec4(N, 0.0)).xyz);
  #include <shadowmap_vertex>
  vCol = col;
  vN = N;
  vW = W;
  vDat = vec4(dat.xy, kindOut, dat.w);
  gl_Position = projectionMatrix * mvPosition;
}`,
    fragmentShader: /* glsl */ `
#include <common>
#include <packing>
uniform bool receiveShadow;
#include <shadowmap_pars_fragment>
// A fixed, smooth kernel: three's own rotates its samples per pixel, which
// shows as grain on broad flat shading.
float btShadow() {
  #if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && NUM_DIR_LIGHT_SHADOWS > 0
  if (!receiveShadow) return 1.0;
  vec3 c = vDirectionalShadowCoord[0].xyz / vDirectionalShadowCoord[0].w;
  c.z += directionalLightShadows[0].shadowBias;
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
  vec2 r = directionalLightShadows[0].shadowRadius / directionalLightShadows[0].shadowMapSize;
  float s = texture(directionalShadowMap[0], c) * 4.0;
  s += texture(directionalShadowMap[0], vec3(c.xy + vec2(r.x, 0.0), c.z)) * 2.0;
  s += texture(directionalShadowMap[0], vec3(c.xy - vec2(r.x, 0.0), c.z)) * 2.0;
  s += texture(directionalShadowMap[0], vec3(c.xy + vec2(0.0, r.y), c.z)) * 2.0;
  s += texture(directionalShadowMap[0], vec3(c.xy - vec2(0.0, r.y), c.z)) * 2.0;
  s += texture(directionalShadowMap[0], vec3(c.xy + r, c.z));
  s += texture(directionalShadowMap[0], vec3(c.xy - r, c.z));
  s += texture(directionalShadowMap[0], vec3(c.xy + vec2(r.x, -r.y), c.z));
  s += texture(directionalShadowMap[0], vec3(c.xy + vec2(-r.x, r.y), c.z));
  return s / 16.0;
  #else
  return 1.0;
  #endif
}
${SHARED_GLSL}
${NOISE_GLSL}
${FIELD_GLSL}
${SHADE_GLSL}
// Centroid: on slivers the pixel centre can lie outside the triangle, which throws colours far out of range.
centroid varying vec3 vCol;
centroid varying vec3 vN;
varying vec3 vW;
centroid varying vec4 vDat;
${o.fragmentHead ?? ''}
void main() {
  btK = waveMix(vW.xz);
  vec3 albedo = vCol;
  vec3 N = btUnit(vN);
  float ao = clamp(vDat.x, 0.0, 1.0);
  float alpha = 1.0;
  float receive = ${receive};
  vec3 glow = vec3(0.0);
  if (vDat.z > 7.5 && vDat.z < 8.5) glow = vCol * 0.9;
  // Moss and grass creep over the tops of rocks as the land wakes up.
  if (vDat.z > 6.5 && vDat.z < 7.5) {
    // Broad dry-brush strokes and a few soft strata, so big stones don't read as clay.
    vec3 q = inField(vW.xz) ? vW : vW * 0.085;
    float br = bt_noise(vec2(dot(q.xz, vec2(0.8, 0.6)) * 1.1, q.y * 2.6 + bt_noise(q.xz * 0.7) * 2.0));
    albedo = mix(albedo, cRockB, smoothstep(0.58, 0.66, br) * 0.34);
    albedo = mix(albedo, cRockA * 0.9, smoothstep(0.36, 0.28, br) * 0.38);
    float k = smoothstep(0.5, 0.78, N.y + (bt_noise(vW.xz * 1.3 + vW.y) - 0.5) * 0.35);
    float life = inField(vW.xz) ? sampleField(vW.xz).y : smoothstep(0.4, 0.75, uProgress);
    albedo = mix(albedo, mix(cMoss, grassBase(vW.xz), 0.4), k * smoothstep(0.05, 0.5, max(life, uGreenR > 0.0 ? smoothstep(uGreenR + 4.0, uGreenR - 8.0, length(vW.xz)) * 0.9 : 0.0)));
  }
  ${o.fragment ?? ''}
  glow += (albedo * 0.5 + 0.14) * cGlow * waveCrest(vW.xz);
  vec3 V = normalize(cameraPosition - vW);
  float sh = receive > 0.0 ? btShadow() : 1.0;
  float sd = distance(vW.xz, uPlayer.xz);
  sh = mix(1.0, sh, receive * (1.0 - smoothstep(uShadowReach * 0.8, uShadowReach, sd)));
  vec3 c = btShade(albedo, N, V, sh, ao, ${wrap}) + glow;
  c = btGrade(mix(c, btHaze(c, vW), ${o.haze ?? '1.0'}));
  gl_FragColor = vec4(c, alpha);
  #include <colorspace_fragment>
}`,
  });
  Object.assign(mat.uniforms, THREE.UniformsUtils.clone(THREE.UniformsLib.lights), shared, PAL, o.uniforms ?? {});
  return mat;
}

/** Shadow pass for things that pop: the shadow rises together with its plant. */
export const popDepth = new THREE.MeshDepthMaterial();
popDepth.onBeforeCompile = (s) => {
  Object.assign(s.uniforms, shared, PAL);
  s.vertexShader = s.vertexShader
    .replace('#include <common>', `#include <common>\n${SHARED_GLSL}\n${NOISE_GLSL}\n${FIELD_GLSL}\nattribute vec4 aTint;`)
    .replace(
      '#include <project_vertex>',
      `vec3 W = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
  vec4 mvPosition = viewMatrix * vec4(btPop(W, (modelMatrix * instanceMatrix)[3].xyz, aTint.w), 1.0);
  gl_Position = projectionMatrix * mvPosition;`,
    );
};

/** A plain shader with the shared uniforms and sky/haze functions, for effects. */
export function fxMaterial(o: {
  vertex: string;
  fragment: string;
  uniforms?: Record<string, THREE.IUniform>;
  blending?: THREE.Blending;
  transparent?: boolean;
  depthWrite?: boolean;
  depthTest?: boolean;
  side?: THREE.Side;
}): THREE.ShaderMaterial {
  const head = `#include <common>\n${SHARED_GLSL}\n${NOISE_GLSL}\n${FIELD_GLSL}\n`;
  const mat = new THREE.ShaderMaterial({
    vertexShader: head + SWAY_GLSL + o.vertex,
    fragmentShader: head + SHADE_GLSL + o.fragment,
    blending: o.blending ?? THREE.NormalBlending,
    transparent: o.transparent ?? true,
    depthWrite: o.depthWrite ?? false,
    depthTest: o.depthTest ?? true,
    side: o.side ?? THREE.DoubleSide,
  });
  Object.assign(mat.uniforms, shared, PAL, o.uniforms ?? {});
  return mat;
}
