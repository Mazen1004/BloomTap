// Stands in for ez-tree's own texture module (see vite.config.ts). ez-tree
// asks for textures while it builds its default materials; BloomTap makes
// its own materials, so those calls get nothing and only the images below
// are bundled and loaded. Bark textures are CC0 (Poly Haven, TextureCan).
import * as THREE from 'three';
import oakColor from '../../node_modules/@dgreenheck/ez-tree/src/lib/assets/bark/oak_color_1k.jpg';
import oakNormal from '../../node_modules/@dgreenheck/ez-tree/src/lib/assets/bark/oak_normal_1k.jpg';
import birchColor from '../../node_modules/@dgreenheck/ez-tree/src/lib/assets/bark/birch_color_1k.jpg';
import birchNormal from '../../node_modules/@dgreenheck/ez-tree/src/lib/assets/bark/birch_normal_1k.jpg';
import oakLeaves from '../../node_modules/@dgreenheck/ez-tree/src/lib/assets/leaves/oak_color.png';
import ashLeaves from '../../node_modules/@dgreenheck/ez-tree/src/lib/assets/leaves/ash_color.png';
import aspenLeaves from '../../node_modules/@dgreenheck/ez-tree/src/lib/assets/leaves/aspen_color.png';

// ez-tree's own API: return nothing so it builds plain materials.
export function getBarkTexture(): null {
  return null;
}
export function getLeafTexture(): null {
  return null;
}

export type BarkKind = 'oak' | 'birch';
export type LeafKind = 'oak' | 'ash' | 'aspen';

const BARK: Record<BarkKind, { color: string; normal: string }> = {
  oak: { color: oakColor, normal: oakNormal },
  birch: { color: birchColor, normal: birchNormal },
};
const LEAVES: Record<LeafKind, string> = { oak: oakLeaves, ash: ashLeaves, aspen: aspenLeaves };

const loader = new THREE.TextureLoader();
const cache = new Map<string, Promise<THREE.Texture>>();

function load(url: string, srgb: boolean, repeat: boolean): Promise<THREE.Texture> {
  const key = url + srgb;
  let p = cache.get(key);
  if (!p) {
    p = loader.loadAsync(url).then((t) => {
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 4;
      return t;
    });
    cache.set(key, p);
  }
  return p;
}

export function barkTextures(kind: BarkKind): Promise<{ color: THREE.Texture; normal: THREE.Texture }> {
  return Promise.all([load(BARK[kind].color, true, true), load(BARK[kind].normal, false, true)]).then(([color, normal]) => ({ color, normal }));
}

export function leafTexture(kind: LeafKind): Promise<THREE.Texture> {
  return load(LEAVES[kind], true, false).then((t) => {
    // The leaf images sit on white; premultiplying keeps white out of the
    // mipmaps (the leaf shader divides it back out).
    t.premultiplyAlpha = true;
    t.needsUpdate = true;
    return t;
  });
}
