import { describe, expect, it } from 'vitest';
import { FrameMonitor, pickTier, stepDown, tierSettings } from './quality';

const desktop = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', touch: false, screenShort: 1080, cores: 12, memory: 16 };

describe('pickTier', () => {
  it('honours ?quality=', () => {
    expect(pickTier(desktop, 'low')).toBe('low');
    expect(pickTier({ ...desktop, gpu: 'SwiftShader' }, 'high')).toBe('high');
  });
  it('ignores a bad override', () => {
    expect(pickTier({ ...desktop, gpu: 'NVIDIA GeForce RTX 3070' }, 'ultra')).toBe('high');
  });
  it('gives integrated Intel GPUs medium', () => {
    expect(pickTier({ ...desktop, gpu: 'ANGLE (Intel, Intel(R) UHD Graphics 620)' })).toBe('medium');
  });
  it('gives phones low or medium, never high', () => {
    const phone = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile', touch: true, screenShort: 390 };
    expect(pickTier({ ...phone, gpu: 'Apple GPU' })).toBe('medium');
    expect(pickTier({ ...phone, userAgent: 'Mozilla/5.0 (Linux; Android 12) Mobile', gpu: 'Mali-G52' })).toBe('low');
  });
  it('treats software renderers as low', () => {
    expect(pickTier({ ...desktop, gpu: 'Google SwiftShader' })).toBe('low');
  });
});

describe('tiers', () => {
  it('steps down high → medium → low → none', () => {
    expect(stepDown('high')).toBe('medium');
    expect(stepDown('medium')).toBe('low');
    expect(stepDown('low')).toBeNull();
  });
  it('keeps fewer plants and no bloom on lower tiers', () => {
    expect(tierSettings('low').plantKeep).toBeLessThan(tierSettings('medium').plantKeep);
    expect(tierSettings('medium').plantKeep).toBeLessThan(tierSettings('high').plantKeep);
    expect(tierSettings('high').bloom).toBe(true);
    expect(tierSettings('medium').bloom).toBe(false);
  });
  it('spends less on grass on lower tiers', () => {
    const cost = (t: 'low' | 'medium' | 'high') =>
      tierSettings(t).grass.reduce((n, g) => n + Math.floor(g.size / g.spacing) ** 2 * g.blades * (g.segments * 2 - 1), 0);
    expect(cost('low')).toBeLessThan(cost('medium'));
    expect(cost('medium')).toBeLessThan(cost('high'));
    expect(cost('high')).toBeLessThan(900_000);
  });
});

describe('FrameMonitor', () => {
  it('asks to step down after a slow window, not during warm-up', () => {
    const m = new FrameMonitor(40, 10, 5);
    const asks: boolean[] = [];
    for (let i = 0; i < 15; i++) asks.push(m.push(60));
    expect(asks.slice(0, 14).some(Boolean)).toBe(false);
    expect(asks[14]).toBe(true);
  });
  it('stays put when frames are fast and ignores tab-switch gaps', () => {
    const m = new FrameMonitor(40, 10, 5);
    let asked = false;
    for (let i = 0; i < 100; i++) asked ||= m.push(i % 20 === 0 ? 5000 : 16);
    expect(asked).toBe(false);
  });
});
