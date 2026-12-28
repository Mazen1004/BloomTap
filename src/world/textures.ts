// Procedural canvas textures (no image downloads).
import * as THREE from 'three';
import { fbm2, valueNoise } from '../ecology';
import { mulberry32 } from '../logic';

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/** Palm trunk: grey-brown with leaf-scar rings and long fibres. Repeats vertically. */
export function palmBarkTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(128, 256);
  const img = g.createImageData(128, 256);
  for (let y = 0; y < 256; y++) {
    const ring = (y % 32) / 32;
    const scar = Math.exp(-((ring - 0.15) ** 2) / 0.002) * 0.45 + (ring < 0.15 ? 0.12 : 0);
    for (let x = 0; x < 128; x++) {
      const fib = valueNoise(x * 0.35, y * 0.03) * 0.25 + valueNoise(x * 1.3, y * 0.08) * 0.1;
      const blot = fbm2(x * 0.05, y * 0.02) * 0.3;
      const v = 0.62 - scar + fib + blot - 0.25;
      const k = (y * 128 + x) * 4;
      img.data[k] = Math.max(0, Math.min(255, 150 * v + 40));
      img.data[k + 1] = Math.max(0, Math.min(255, 128 * v + 32));
      img.data[k + 2] = Math.max(0, Math.min(255, 100 * v + 24));
      img.data[k + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

/** Soft round glow for pollen and motes. */
export function glowTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(64, 64);
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,245,200,0.8)');
  grad.addColorStop(1, 'rgba(255,230,150,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Long soft streak for light shafts: bright in the middle, fading to the ends and sides. */
export function shaftTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(64, 256);
  const img = g.createImageData(64, 256);
  for (let y = 0; y < 256; y++) {
    const v = y / 255;
    const along = Math.sin(Math.PI * v) ** 1.5 * (1 - v * 0.4);
    for (let x = 0; x < 64; x++) {
      const u = (x / 63) * 2 - 1;
      const a = Math.max(0, 1 - u * u) ** 2 * along;
      const k = (y * 64 + x) * 4;
      img.data[k] = 255;
      img.data[k + 1] = 240;
      img.data[k + 2] = 200;
      img.data[k + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Leaf canopy mask for the shadow map: alpha is clumpy leaf cover, holes are
 * sunflecks. `mask(x, z)` (world metres) is 0..1 where canopy may grow.
 */
export function canopyTexture(size: number, half: number, mask: (x: number, z: number) => number, seed: number): THREE.CanvasTexture {
  const [c, g] = canvas(size, size);
  const img = g.createImageData(size, size);
  const rnd = mulberry32(seed);
  const ox = rnd() * 100;
  const oz = rnd() * 100;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = -half + ((i + 0.5) / size) * half * 2;
      const z = -half + ((j + 0.5) / size) * half * 2;
      // Big crowns, smaller clumps, and fine leaf gaps.
      const crowns = fbm2(x * 0.09 + ox, z * 0.09 + oz);
      const clumps = valueNoise(x * 0.45 + oz, z * 0.45 + ox);
      const fine = valueNoise(x * 1.6, z * 1.6);
      const v = (crowns * 0.55 + clumps * 0.3 + fine * 0.15) * mask(x, z);
      const k = (j * size + i) * 4;
      img.data[k] = img.data[k + 1] = img.data[k + 2] = 255;
      img.data[k + 3] = Math.round(Math.min(1, Math.max(0, v)) * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  return t;
}
