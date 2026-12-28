import { describe, expect, it } from 'vitest';
import { POOL_LEVEL, streamLength, streamPath, waterRadius } from './logic';
import { WELL, baseHeight, heightAt, sampleGround, streamProfile, streamWaterAt } from './terrain';

function roughness(p: number): number {
  // Mean absolute height in a ring of land well away from the spring.
  let sum = 0;
  let n = 0;
  for (let a = 0; a < Math.PI * 2; a += 0.2) {
    for (const r of [35, 45, 55]) {
      sum += Math.abs(baseHeight(Math.cos(a) * r, Math.sin(a) * r, p));
      n++;
    }
  }
  return sum / n;
}

describe('terrain', () => {
  it('is deterministic', () => {
    expect(heightAt(12.3, -40.1, 0.5)).toBe(heightAt(12.3, -40.1, 0.5));
  });
  it('flattens desert dunes into gentler hills as green spreads', () => {
    expect(roughness(1)).toBeLessThan(roughness(0) * 0.8);
  });
  it('has a dry hollow at the centre before there is water', () => {
    expect(heightAt(0, 0, 0)).toBeLessThan(-0.3);
    expect(sampleGround(0, 0, 0).water).toBe(0);
  });
  it('holds the pool: bottom below the surface, banks above it', () => {
    for (const p of [0.05, 0.5, 1]) {
      const wr = waterRadius(p);
      expect(heightAt(0, 0, p)).toBeLessThan(POOL_LEVEL - 0.6);
      expect(sampleGround(0, wr * 0.5, p).water).toBe(1);
      // South bank (toward the start position) is dry land.
      expect(heightAt(0, wr + 2, p)).toBeGreaterThan(POOL_LEVEL);
    }
  });
  it('keeps the stream flowing downhill all the way', () => {
    for (const p of [0.4, 0.7, 1]) {
      const { water } = streamProfile(p);
      expect(water[0]).toBe(POOL_LEVEL);
      for (let k = 1; k < water.length; k++) expect(water[k]).toBeLessThanOrEqual(water[k - 1]);
    }
  });
  it('carves the stream bed below its surface', () => {
    const p = 0.9;
    const len = streamLength(p);
    for (const pt of streamPath()) {
      if (pt.s < 12 || pt.s > len - 10) continue;
      const g = sampleGround(pt.x, pt.z, p);
      expect(g.height).toBeLessThan(streamWaterAt(pt.s, p));
      expect(g.water).toBe(1);
    }
  });
  it('has no stream before the woodland', () => {
    const pt = streamPath()[20];
    expect(sampleGround(pt.x, pt.z, 0.3).water).toBe(0);
  });
  it('stands the well on dry ground beside the full pool', () => {
    const g = sampleGround(WELL.x, WELL.z, 1);
    expect(g.water).toBe(0);
    expect(g.height).toBeGreaterThan(POOL_LEVEL);
    expect(Math.hypot(WELL.x, WELL.z) - WELL.radius).toBeGreaterThan(waterRadius(1));
  });
  it('stays finite out to the horizon', () => {
    for (const r of [100, 400, 1500]) expect(Number.isFinite(heightAt(r, r * 0.3, 0.5))).toBe(true);
  });
});
