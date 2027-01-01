// The one place colours live. Every stage of the month has a full set of
// colour keys; `setPalette(p)` blends the two nearest and writes them into
// uniforms that every shader in the world reads. Nothing else picks colours
// for the land, the plants, the light, the water or the sky.
import * as THREE from 'three';
import { stageLook } from '../logic';

interface Key {
  // Sky and air
  skyTop: string;
  skyMid: string;
  skyLow: string;
  /** Glow round the sun, in the sky and in the haze toward it. */
  glow: string;
  sunDisc: string;
  cloudLight: string;
  cloudShade: string;
  // Light: what the sun adds, what shade keeps (tinted, never black), and
  // what bounces up from the ground.
  sun: string;
  shade: string;
  bounce: string;
  rim: string;
  // Land
  sandA: string;
  sandB: string;
  path: string;
  grassA: string;
  grassB: string;
  grassTip: string;
  /** Edge of the meadow, where grass meets sand. */
  dry: string;
  rockA: string;
  rockB: string;
  moss: string;
  // Foliage: shade and light ends of each crown's gradient
  leafShade: string;
  leafLight: string;
  leaf2Shade: string;
  leaf2Light: string;
  palmShade: string;
  palmLight: string;
  tallShade: string;
  tallLight: string;
  bloomShade: string;
  bloomLight: string;
  trunkShade: string;
  trunkLight: string;
  // Water
  waterShallow: string;
  waterDeep: string;
  foam: string;
  // Distance: layered silhouettes
  farA: string;
  farB: string;
}

interface Stage {
  at: number;
  colors: Key;
  /** Strength of sun and shade light. */
  sunPower: number;
  shadePower: number;
  /** Height of the sun above the horizon, degrees. */
  elevation: number;
  /** Haze: share of the far colour reached at 100 m. */
  haze: number;
}

const STAGES: Stage[] = [
  {
    // Desert: a warm peach morning.
    at: 0,
    colors: {
      skyTop: '#6fb7e6',
      skyMid: '#ffd9b8',
      skyLow: '#ffc9a0',
      glow: '#ffeec0',
      sunDisc: '#fff6d0',
      cloudLight: '#fff6ea',
      cloudShade: '#f3b9a8',
      sun: '#ffe9c6',
      shade: '#b096dc',
      bounce: '#f0a070',
      rim: '#ffe9c4',
      sandA: '#ffd596',
      sandB: '#f4b06c',
      path: '#ffe6b8',
      grassA: '#c9cf6a',
      grassB: '#b2bd58',
      grassTip: '#eee59a',
      dry: '#e6cf7c',
      rockA: '#b9694f',
      rockB: '#f0a877',
      moss: '#b6b95e',
      leafShade: '#6f8f4a',
      leafLight: '#c8d873',
      leaf2Shade: '#8f8a45',
      leaf2Light: '#e3cf74',
      palmShade: '#5c9a4e',
      palmLight: '#bcdc6a',
      tallShade: '#3e8a5c',
      tallLight: '#a6d870',
      bloomShade: '#e07a9a',
      bloomLight: '#ffd0d8',
      trunkShade: '#8a5a4a',
      trunkLight: '#d8a07a',
      waterShallow: '#8fe6d4',
      waterDeep: '#1f9fb8',
      foam: '#ffffff',
      farA: '#e08d74',
      farB: '#d9a0a8',
    },
    sunPower: 1.02,
    shadePower: 1.0,
    elevation: 34,
    haze: 0.16,
  },
  {
    // Spring: a fresh, clear morning.
    at: 0.1,
    colors: {
      skyTop: '#4fb4ee',
      skyMid: '#bfe9f4',
      skyLow: '#fdeacb',
      glow: '#fff6d6',
      sunDisc: '#fffbe0',
      cloudLight: '#ffffff',
      cloudShade: '#c6c9ec',
      sun: '#fff6dc',
      shade: '#98a4e4',
      bounce: '#d6c07c',
      rim: '#fff4cc',
      sandA: '#ffdb9c',
      sandB: '#f5bd7a',
      path: '#ffe8bc',
      grassA: '#9ad457',
      grassB: '#6cc253',
      grassTip: '#d9ef84',
      dry: '#dfd777',
      rockA: '#b3745e',
      rockB: '#f0b78a',
      moss: '#9ecb58',
      leafShade: '#3f9a54',
      leafLight: '#bdea66',
      leaf2Shade: '#57a44a',
      leaf2Light: '#dcee72',
      palmShade: '#2f9a58',
      palmLight: '#a8e25c',
      tallShade: '#2f8f62',
      tallLight: '#a2e070',
      bloomShade: '#ee7fa8',
      bloomLight: '#ffdbe4',
      trunkShade: '#86574d',
      trunkLight: '#dda67c',
      waterShallow: '#97f0dc',
      waterDeep: '#1ea8cc',
      foam: '#ffffff',
      farA: '#cf9a8c',
      farB: '#b9b4d6',
    },
    sunPower: 1.02,
    shadePower: 1.0,
    elevation: 42,
    haze: 0.14,
  },
  {
    // Oasis: a bright turquoise midday.
    at: 0.3,
    colors: {
      skyTop: '#2b9df0',
      skyMid: '#86dcf7',
      skyLow: '#cdeff2',
      glow: '#fff8d8',
      sunDisc: '#fffde8',
      cloudLight: '#ffffff',
      cloudShade: '#b3c9f2',
      sun: '#fffae6',
      shade: '#839ce2',
      bounce: '#a8c878',
      rim: '#f6ffd2',
      sandA: '#ffe0a2',
      sandB: '#f6c684',
      path: '#ffe9ba',
      grassA: '#79d04a',
      grassB: '#45b652',
      grassTip: '#c3ee6b',
      dry: '#cfdd68',
      rockA: '#a8796a',
      rockB: '#ecc49a',
      moss: '#7cc94e',
      leafShade: '#25955a',
      leafLight: '#a6ea58',
      leaf2Shade: '#3aa550',
      leaf2Light: '#ccef64',
      palmShade: '#1f9a5e',
      palmLight: '#9be650',
      tallShade: '#1f8f66',
      tallLight: '#98e268',
      bloomShade: '#f0709f',
      bloomLight: '#ffd3df',
      trunkShade: '#7f5450',
      trunkLight: '#dfa97e',
      waterShallow: '#8ff5e0',
      waterDeep: '#0a95cc',
      foam: '#ffffff',
      farA: '#8fb59a',
      farB: '#9dbfe0',
    },
    sunPower: 1.02,
    shadePower: 1.0,
    elevation: 50,
    haze: 0.13,
  },
  {
    // Woodland: a golden late afternoon.
    at: 0.6,
    colors: {
      skyTop: '#5f9fe0',
      skyMid: '#ffdba0',
      skyLow: '#ffc27c',
      glow: '#ffe9a6',
      sunDisc: '#fff3c4',
      cloudLight: '#fff1d2',
      cloudShade: '#e59f9e',
      sun: '#ffe2ae',
      shade: '#9488d4',
      bounce: '#d8a25c',
      rim: '#ffe79c',
      sandA: '#ffd795',
      sandB: '#f0b474',
      path: '#ffdca0',
      grassA: '#a2cc4c',
      grassB: '#5fac4c',
      grassTip: '#f0e070',
      dry: '#dcc65c',
      rockA: '#8f6f78',
      rockB: '#e2b891',
      moss: '#8dbb48',
      leafShade: '#3a8a52',
      leafLight: '#c4dc50',
      leaf2Shade: '#d0683a',
      leaf2Light: '#ffcb58',
      palmShade: '#2d8f58',
      palmLight: '#aedb52',
      tallShade: '#2b8360',
      tallLight: '#a8d65c',
      bloomShade: '#e0648c',
      bloomLight: '#ffcfc4',
      trunkShade: '#74485a',
      trunkLight: '#d79a72',
      waterShallow: '#a6efcf',
      waterDeep: '#158fb4',
      foam: '#fff8e6',
      farA: '#8fa070',
      farB: '#c9a79c',
    },
    sunPower: 1.02,
    shadePower: 1.0,
    elevation: 31,
    haze: 0.2,
  },
  {
    // Jungle: lush, misty teal with clear sunbeams.
    at: 1,
    colors: {
      skyTop: '#22acd0',
      skyMid: '#8be6d2',
      skyLow: '#d3f5d2',
      glow: '#fff9cc',
      sunDisc: '#fffde0',
      cloudLight: '#ffffff',
      cloudShade: '#a4dcd8',
      sun: '#fff7d2',
      shade: '#6f9fc8',
      bounce: '#86c468',
      rim: '#ecffb0',
      sandA: '#f2d79a',
      sandB: '#dcb47a',
      path: '#f3d8a0',
      grassA: '#58c452',
      grassB: '#1f9656',
      grassTip: '#b6ec62',
      dry: '#a8cc58',
      rockA: '#75786e',
      rockB: '#dccda0',
      moss: '#57b84e',
      leafShade: '#14805e',
      leafLight: '#84d94f',
      leaf2Shade: '#1f9560',
      leaf2Light: '#b4ea58',
      palmShade: '#128a62',
      palmLight: '#86e052',
      tallShade: '#0c7064',
      tallLight: '#54c265',
      bloomShade: '#e8569a',
      bloomLight: '#ffc2dc',
      trunkShade: '#74505a',
      trunkLight: '#d09c6c',
      waterShallow: '#90f6d6',
      waterDeep: '#0790b0',
      foam: '#ffffff',
      farA: '#58b48c',
      farB: '#8fd6c0',
    },
    sunPower: 1.02,
    shadePower: 1.0,
    elevation: 48,
    haze: 0.2,
  },
];

const NAMES = Object.keys(STAGES[0].colors) as (keyof Key)[];
const uniformName = (k: string) => 'c' + k[0].toUpperCase() + k.slice(1);

/**
 * Colours of everything that grows. They come as a pair, old and new, so a
 * stage's colours can sweep over the land as a wave: `btK` picks between them
 * at each spot (see waveMix in toon.ts). Everywhere else the two are equal.
 */
const LAND = new Set<keyof Key>(['grassA', 'grassB', 'grassTip', 'dry', 'moss', 'leafShade', 'leafLight', 'leaf2Shade', 'leaf2Light', 'palmShade', 'palmLight', 'tallShade', 'tallLight', 'bloomShade', 'bloomLight']);

type PaletteUniforms = Record<string, THREE.IUniform<THREE.Color>>;

/** Uniforms cSkyTop, cSandA, ... Mutated in place, shared by every material. */
export const PAL: PaletteUniforms = Object.fromEntries(
  NAMES.flatMap((n) => (LAND.has(n) ? [`${uniformName(n)}Old`, `${uniformName(n)}New`] : [uniformName(n)]).map((u) => [u, { value: new THREE.Color() }])),
);

/** Declarations of every palette uniform, for shaders. */
export const PALETTE_GLSL = `float btK = 1.0;\n${NAMES.map((n) => {
  const u = uniformName(n);
  return LAND.has(n) ? `uniform vec3 ${u}Old;\nuniform vec3 ${u}New;\n#define ${u} mix(${u}Old, ${u}New, btK)` : `uniform vec3 ${u};`;
}).join('\n')}`;

/** Light settings that go with the colours. */
export const mood = { elevation: 40, haze: 0.15 };

interface Look {
  colors: Record<keyof Key, THREE.Color>;
  elevation: number;
  haze: number;
}

/** The blended look at progress `p`. */
function lookAt(p: number): Look {
  const q = stageLook(p);
  let i = 0;
  while (i < STAGES.length - 2 && q > STAGES[i + 1].at) i++;
  const s0 = STAGES[i];
  const s1 = STAGES[i + 1];
  const t = Math.min(1, Math.max(0, (q - s0.at) / (s1.at - s0.at)));
  const mix = (x: number, y: number) => x + (y - x) * t;
  const colors = Object.fromEntries(NAMES.map((n) => [n, new THREE.Color(s0.colors[n]).lerp(new THREE.Color(s1.colors[n]), t)])) as Look['colors'];
  colors.sun.multiplyScalar(mix(s0.sunPower, s1.sunPower));
  colors.shade.multiplyScalar(mix(s0.shadePower, s1.shadePower));
  colors.bounce.multiplyScalar(mix(s0.shadePower, s1.shadePower) * 0.8);
  return { colors, elevation: mix(s0.elevation, s1.elevation), haze: mix(s0.haze, s1.haze) };
}

/** Write the look at progress `p` into the uniforms. */
export function setPalette(p: number): void {
  blendPalette(p, p, 1, false);
}

/** Part way `t` from the look at progress `a` to the one at `b`. With `wave`, living colours are left as a pair for it to pick from. */
export function blendPalette(a: number, b: number, t: number, wave: boolean): void {
  const from = lookAt(a);
  const to = lookAt(b);
  for (const n of NAMES) {
    const u = uniformName(n);
    if (LAND.has(n)) {
      PAL[`${u}Old`].value.copy(from.colors[n]);
      PAL[`${u}New`].value.copy(to.colors[n]);
      if (!wave) for (const k of ['Old', 'New']) PAL[u + k].value.copy(from.colors[n]).lerp(to.colors[n], t);
    } else PAL[u].value.copy(from.colors[n]).lerp(to.colors[n], t);
  }
  mood.elevation = from.elevation + (to.elevation - from.elevation) * t;
  mood.haze = from.haze + (to.haze - from.haze) * t;
}

/** Flower colours, chosen to sit together over every green. */
export const FLOWERS = ['#ffffff', '#ffd94a', '#ff8f6b', '#ff7fb5', '#b893ff', '#6fc6ff'].map((h) => new THREE.Color(h));
/** Butterfly and bird colours. */
export const WINGS = ['#ff9a4d', '#ffd84d', '#6fd0ff', '#ff86b8', '#ffffff', '#b58cff'].map((h) => new THREE.Color(h));
