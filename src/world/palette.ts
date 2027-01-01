// The one place colours live. Every stage of the month has a full set of
// colour keys; `setPalette(p)` blends the two nearest and writes them into
// uniforms that every shader in the world reads. Nothing else picks colours
// for the land, the plants, the light, the water or the sky.
import * as THREE from 'three';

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
      glow: '#fff0c8',
      sunDisc: '#fffbe6',
      cloudLight: '#fff6ea',
      cloudShade: '#f3b9a8',
      sun: '#ffe2b0',
      shade: '#a996e0',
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
    sunPower: 1.08,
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
      skyLow: '#fff0cf',
      glow: '#fff6d6',
      sunDisc: '#ffffee',
      cloudLight: '#ffffff',
      cloudShade: '#c6c9ec',
      sun: '#fff0c4',
      shade: '#93a2e8',
      bounce: '#d6c07c',
      rim: '#fff4cc',
      sandA: '#ffdb9c',
      sandB: '#f5bd7a',
      path: '#ffe8bc',
      grassA: '#a8db5c',
      grassB: '#7ecb55',
      grassTip: '#e4f78c',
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
      farA: '#d99a84',
      farB: '#c3b4d0',
    },
    sunPower: 1.08,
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
      skyLow: '#e2faf0',
      glow: '#fffbe0',
      sunDisc: '#ffffff',
      cloudLight: '#ffffff',
      cloudShade: '#b3c9f2',
      sun: '#fff3cd',
      shade: '#7f9cec',
      bounce: '#a8c878',
      rim: '#f6ffd2',
      sandA: '#ffe0a2',
      sandB: '#f6c684',
      path: '#ffe9ba',
      grassA: '#8ddb4f',
      grassB: '#55c452',
      grassTip: '#d6f776',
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
      waterDeep: '#0f9fd0',
      foam: '#ffffff',
      farA: '#9fb48e',
      farB: '#a9c3dd',
    },
    sunPower: 1.08,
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
      sunDisc: '#fff8d8',
      cloudLight: '#fff1d2',
      cloudShade: '#e59f9e',
      sun: '#ffd894',
      shade: '#8b86dc',
      bounce: '#d8a25c',
      rim: '#ffe79c',
      sandA: '#ffd795',
      sandB: '#f0b474',
      path: '#ffdca0',
      grassA: '#b7d34a',
      grassB: '#72b84a',
      grassTip: '#f9e871',
      dry: '#dcc65c',
      rockA: '#8f6f78',
      rockB: '#e2b891',
      moss: '#8dbb48',
      leafShade: '#3a8a52',
      leafLight: '#c4dc50',
      leaf2Shade: '#c9673c',
      leaf2Light: '#ffc850',
      palmShade: '#2d8f58',
      palmLight: '#aedb52',
      tallShade: '#2b8360',
      tallLight: '#a8d65c',
      bloomShade: '#e0648c',
      bloomLight: '#ffcfc4',
      trunkShade: '#74485a',
      trunkLight: '#d79a72',
      waterShallow: '#a6efcf',
      waterDeep: '#1b93b8',
      foam: '#fff8e6',
      farA: '#8fa070',
      farB: '#c9a79c',
    },
    sunPower: 1.08,
    shadePower: 1.0,
    elevation: 31,
    haze: 0.2,
  },
  {
    // Jungle: lush, misty teal with clear sunbeams.
    at: 1,
    colors: {
      skyTop: '#2fb6d2',
      skyMid: '#a2f0d6',
      skyLow: '#e6fcd0',
      glow: '#fffcd2',
      sunDisc: '#ffffff',
      cloudLight: '#ffffff',
      cloudShade: '#a4dcd8',
      sun: '#fff2b4',
      shade: '#6aa6d8',
      bounce: '#86c468',
      rim: '#ecffb0',
      sandA: '#f2d79a',
      sandB: '#dcb47a',
      path: '#f3d8a0',
      grassA: '#63cf55',
      grassB: '#2fae5f',
      grassTip: '#c4f566',
      dry: '#a8cc58',
      rockA: '#6f7c84',
      rockB: '#c9c8a4',
      moss: '#57b84e',
      leafShade: '#14805e',
      leafLight: '#86de55',
      leaf2Shade: '#1f9560',
      leaf2Light: '#b4ea58',
      palmShade: '#128a62',
      palmLight: '#86e052',
      tallShade: '#0f7a66',
      tallLight: '#74d85c',
      bloomShade: '#e8569a',
      bloomLight: '#ffc2dc',
      trunkShade: '#5f4a5c',
      trunkLight: '#c4976f',
      waterShallow: '#90f6d6',
      waterDeep: '#0b93ae',
      foam: '#ffffff',
      farA: '#58b48c',
      farB: '#8fd6c0',
    },
    sunPower: 1.08,
    shadePower: 1.0,
    elevation: 48,
    haze: 0.3,
  },
];

const NAMES = Object.keys(STAGES[0].colors) as (keyof Key)[];
const uniformName = (k: string) => 'c' + k[0].toUpperCase() + k.slice(1);

type PaletteUniforms = Record<string, THREE.IUniform<THREE.Color>>;

/** Uniforms cSkyTop, cSandA, ... Mutated in place, shared by every material. */
export const PAL: PaletteUniforms = Object.fromEntries(NAMES.map((n) => [uniformName(n), { value: new THREE.Color() }]));

/** Declarations of every palette uniform, for shaders. */
export const PALETTE_GLSL = NAMES.map((n) => `uniform vec3 ${uniformName(n)};`).join('\n');

/** Light settings that go with the colours. */
export const mood = { elevation: 40, haze: 0.15 };

const a = new THREE.Color();
const b = new THREE.Color();

/** Blend the stage keys for progress `p` into the uniforms. */
export function setPalette(p: number): void {
  let i = 0;
  while (i < STAGES.length - 2 && p > STAGES[i + 1].at) i++;
  const s0 = STAGES[i];
  const s1 = STAGES[i + 1];
  const t = Math.min(1, Math.max(0, (p - s0.at) / (s1.at - s0.at)));
  const mix = (x: number, y: number) => x + (y - x) * t;
  for (const n of NAMES) {
    PAL[uniformName(n)].value.copy(a.set(s0.colors[n])).lerp(b.set(s1.colors[n]), t);
  }
  PAL.cSun.value.multiplyScalar(mix(s0.sunPower, s1.sunPower));
  PAL.cShade.value.multiplyScalar(mix(s0.shadePower, s1.shadePower));
  PAL.cBounce.value.multiplyScalar(mix(s0.shadePower, s1.shadePower) * 0.8);
  mood.elevation = mix(s0.elevation, s1.elevation);
  mood.haze = mix(s0.haze, s1.haze);
}

/** A palette colour as it is now (linear), for things built on the CPU. */
export function paletteColor(name: keyof Key): THREE.Color {
  return PAL[uniformName(name)].value;
}

/** Flower colours, chosen to sit together over every green. */
export const FLOWERS = ['#ffffff', '#ffd94a', '#ff8f6b', '#ff7fb5', '#b893ff', '#6fc6ff'].map((h) => new THREE.Color(h));
/** Butterfly and bird colours. */
export const WINGS = ['#ff9a4d', '#ffd84d', '#6fd0ff', '#ff86b8', '#ffffff', '#b58cff'].map((h) => new THREE.Color(h));
