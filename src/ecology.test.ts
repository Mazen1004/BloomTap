import { describe, expect, it } from 'vitest';
import { WORLD_HALF, greenRadius } from './logic';
import {
  TREE_PATCH,
  birdCount,
  gridPlacement,
  grassHeight,
  landRadius,
  layerAmount,
  lifeAt,
  valueNoise,
} from './ecology';

describe('landRadius', () => {
  it('follows the spring until the jungle closes, then runs over every edge', () => {
    for (const p of [0, 0.1, 0.3, 0.6]) expect(landRadius(p)).toBeCloseTo(greenRadius(p), 5);
    for (let p = 0.01; p < 1; p += 0.01) expect(landRadius(p + 0.01)).toBeGreaterThan(landRadius(p));
  });
  it('leaves no sand on the map at the end of the month, trees or not', () => {
    for (let x = -WORLD_HALF; x <= WORLD_HALF; x += 4) for (let z = -WORLD_HALF; z <= WORLD_HALF; z += 4) expect(lifeAt(x, z, 1, [])).toBeGreaterThan(0.95);
  });
});

describe('layerAmount', () => {
  it('has no living layers in the desert', () => {
    for (const l of ['grass', 'flowers', 'weeds', 'ferns', 'bushes', 'butterflies', 'pollen'] as const) {
      expect(layerAmount(l, 0)).toBe(0);
    }
  });
  it('has full scrub and rocks in the desert, fading later', () => {
    expect(layerAmount('scrub', 0)).toBe(1);
    expect(layerAmount('rocks', 0)).toBe(1);
    expect(layerAmount('scrub', 1)).toBeLessThan(0.2);
    expect(layerAmount('rocks', 1)).toBeLessThan(0.5);
  });
  it('fills every living layer by the end of the month', () => {
    for (const l of ['grass', 'flowers', 'weeds', 'ferns', 'bushes'] as const) {
      expect(layerAmount(l, 1)).toBeCloseTo(1, 5);
    }
  });
  it('never shrinks living layers as the month goes on', () => {
    let prev = 0;
    for (let p = 0; p <= 1; p += 0.01) {
      const v = layerAmount('ferns', p);
      expect(v).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = v;
    }
  });
  it('brings ferns only after the oasis', () => {
    expect(layerAmount('ferns', 0.2)).toBe(0);
    expect(layerAmount('ferns', 0.5)).toBeGreaterThan(0);
  });
});

describe('grass and birds', () => {
  it('grows grass from ankle to past the knee', () => {
    expect(grassHeight(0)).toBe(0);
    expect(grassHeight(0.05)).toBeLessThan(0.35);
    expect(grassHeight(1)).toBeGreaterThan(0.8);
  });
  it('adds birds as the land greens', () => {
    expect(birdCount(0)).toBe(0);
    expect(birdCount(1)).toBeGreaterThan(birdCount(0.2));
  });
});

describe('lifeAt', () => {
  it('is dead everywhere in an empty desert', () => {
    expect(lifeAt(10, 10, 0, [])).toBe(0);
  });
  it('is alive near the spring and dead far away early in the month', () => {
    expect(lifeAt(0, 10, 0.1, [])).toBeGreaterThan(0.4);
    expect(lifeAt(55, 55, 0.1, [])).toBe(0);
  });
  it('makes a patch of life around a planted tree', () => {
    const t = { x: 45, z: -40 };
    expect(lifeAt(45, -40, 0.05, [t])).toBeGreaterThan(0.5);
    expect(lifeAt(45 + TREE_PATCH + 3, -40, 0.05, [t])).toBe(0);
  });
  it('stays within 0..1', () => {
    const trees = Array.from({ length: 30 }, (_, i) => ({ x: i, z: -i }));
    for (let x = -60; x <= 60; x += 7) {
      for (let z = -60; z <= 60; z += 7) {
        const v = lifeAt(x, z, 1, trees);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });
  it('covers the whole map at the end of the month', () => {
    expect(lifeAt(58, 58, 1, [])).toBeGreaterThan(0.6);
  });
});

describe('gridPlacement', () => {
  it('is deterministic for a seed', () => {
    expect(gridPlacement(3, 2, 10)).toEqual(gridPlacement(3, 2, 10));
    expect(gridPlacement(3, 2, 10)[0]).not.toEqual(gridPlacement(4, 2, 10)[0]);
  });
  it('gives one point per cell inside the square', () => {
    const pts = gridPlacement(1, 2, 20);
    expect(pts.length).toBe(400);
    for (const p of pts) {
      expect(Math.abs(p.x)).toBeLessThanOrEqual(20);
      expect(Math.abs(p.z)).toBeLessThanOrEqual(20);
    }
  });
});

describe('valueNoise', () => {
  it('is smooth and within 0..1', () => {
    for (let i = 0; i < 200; i++) {
      const v = valueNoise(i * 0.37, i * 0.11);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(Math.abs(valueNoise(i * 0.37 + 0.001, i * 0.11) - v)).toBeLessThan(0.01);
    }
  });
});
