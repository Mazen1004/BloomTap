import { describe, expect, it } from 'vitest';
import {
  STREAM_CLEARANCE,
  WORLD_HALF,
  nearestOnStream,
  streamLength,
  streamPath,
  waterRadius,
  formatClock,
  greenRadius,
  progress,
  remainingMs,
  stageFor,
  stageLook,
  STAGE_STARTS,
  springTide,
  treePlacement,
  treesThisMonth,
  type Session,
} from './logic';
import { keepClear } from './layout';

describe('looks', () => {
  it('leaves the composed looks where they are', () => {
    for (const p of [0, 0.1, 0.3, 0.6, 1]) expect(stageLook(p)).toBeCloseTo(p, 5);
  });
  it('tips over on the first day of a stage, and never runs back', () => {
    for (const at of STAGE_STARTS) expect(stageLook(at) - stageLook(at - 1 / 60)).toBeGreaterThan(0.09);
    for (let n = 1; n <= 300; n++) {
      expect(stageLook(n / 300)).toBeGreaterThanOrEqual(stageLook((n - 1) / 300));
      expect(springTide(n / 300)).toBeGreaterThan(springTide((n - 1) / 300));
    }
  });
});

describe('progress and stages', () => {
  it('clamps progress to 0..1', () => {
    expect(progress(0, 60)).toBe(0);
    expect(progress(30, 60)).toBe(0.5);
    expect(progress(90, 60)).toBe(1);
  });

  it('maps progress to the five stages', () => {
    expect(stageFor(0)).toBe('Desert');
    expect(stageFor(0.05)).toBe('Spring');
    expect(stageFor(0.2)).toBe('Oasis');
    expect(stageFor(0.5)).toBe('Woodland');
    expect(stageFor(0.8)).toBe('Jungle');
    expect(stageFor(1)).toBe('Jungle');
  });

  it('turns the whole map green at 100%', () => {
    expect(greenRadius(0)).toBe(0);
    expect(greenRadius(1)).toBeGreaterThan(Math.hypot(WORLD_HALF, WORLD_HALF));
  });
});

describe('tree placement', () => {
  it('is the same every time for the same tree', () => {
    expect(treePlacement(7, 60)).toEqual(treePlacement(7, 60));
  });

  it('keeps every tree on the map and inside the green when planted', () => {
    const goal = 60;
    for (let i = 0; i < 200; i++) {
      const t = treePlacement(i, goal);
      expect(Math.abs(t.x)).toBeLessThan(WORLD_HALF);
      expect(Math.abs(t.z)).toBeLessThan(WORLD_HALF);
      if (i < goal) {
        expect(Math.hypot(t.x, t.z)).toBeLessThanOrEqual(greenRadius(progress(i + 1, goal)) + 0.01);
      }
    }
  });

  it('plants mostly palms early, broadleaf in the woodland and tall canopy trees in the jungle', () => {
    const kinds = Array.from({ length: 60 }, (_, i) => treePlacement(i, 60).kind);
    const early = kinds.slice(0, 23);
    expect(early.filter((k) => k === 'palm').length).toBeGreaterThan(early.length * 0.6);
    expect(early).not.toContain('tall');
    expect(kinds[0]).toBe('palm');
    expect(kinds.slice(25, 44)).toContain('broadleaf');
    expect(kinds.slice(46)).toContain('tall');
    expect(kinds.slice(46)).not.toContain('palm');
  });

  it('keeps trees out of the pool and off the stream bed', () => {
    for (let i = 0; i < 300; i++) {
      const t = treePlacement(i, 60);
      expect(Math.hypot(t.x, t.z)).toBeGreaterThan(waterRadius(1) + 1);
      expect(nearestOnStream(t.x, t.z).distance).toBeGreaterThan(STREAM_CLEARANCE - 0.6);
    }
  });

  it('keeps trees off the path, the landmarks and the start view', () => {
    for (let i = 0; i < 60; i++) {
      const t = treePlacement(i, 60);
      expect(keepClear(t.x, t.z)).toBe(false);
    }
  });

  it('leaves room between trees', () => {
    const trees = Array.from({ length: 60 }, (_, i) => treePlacement(i, 60));
    for (let i = 0; i < 60; i++) {
      for (let j = 0; j < i; j++) expect(Math.hypot(trees[i].x - trees[j].x, trees[i].z - trees[j].z)).toBeGreaterThan(2);
    }
  });

  it('does not move earlier trees when later ones are asked for first', () => {
    const late = treePlacement(50, 61);
    expect(treePlacement(3, 61)).toEqual(treePlacement(3, 61));
    expect(treePlacement(50, 61)).toEqual(late);
  });

  it('spreads trees out instead of piling them on the map edge', () => {
    const goal = 60;
    let onEdge = 0;
    for (let i = 0; i < goal; i++) {
      const t = treePlacement(i, goal);
      if (Math.max(Math.abs(t.x), Math.abs(t.z)) > WORLD_HALF - 2.1) onEdge++;
    }
    expect(onEdge).toBeLessThan(4);
  });
});

describe('stream', () => {
  it('has no water before the Woodland stage and grows after', () => {
    expect(streamLength(0)).toBe(0);
    expect(streamLength(0.39)).toBe(0);
    expect(streamLength(0.5)).toBeGreaterThan(0);
    expect(streamLength(1)).toBeGreaterThan(streamLength(0.5));
  });

  it('is a continuous path from the spring outward', () => {
    const pts = streamPath();
    expect(pts[0]).toEqual({ x: 0, z: 0, s: 0 });
    for (let k = 1; k < pts.length; k++) {
      expect(Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z)).toBeCloseTo(1.5, 5);
    }
    const last = pts[pts.length - 1];
    expect(Math.hypot(last.x, last.z)).toBeGreaterThan(WORLD_HALF);
  });
});

describe('timer helpers', () => {
  it('computes time left from timestamps, never negative', () => {
    expect(remainingMs({ endsAt: 10_000 }, 4_000)).toBe(6_000);
    expect(remainingMs({ endsAt: 10_000 }, 20_000)).toBe(0);
  });

  it('formats clocks', () => {
    expect(formatClock(25 * 60_000)).toBe('25:00');
    expect(formatClock(4_500)).toBe('0:05');
    expect(formatClock(62 * 60_000)).toBe('1:02:00');
  });
});

describe('treesThisMonth', () => {
  const at = (iso: string) => new Date(iso).getTime();
  const s = (endsAt: number, status: Session['status'] = 'done'): Session => ({
    id: String(endsAt),
    startedAt: endsAt - 1,
    endsAt,
    durationMin: 25,
    status,
  });

  it('counts only finished trees from the current month', () => {
    const sessions = [
      s(at('2026-10-31T12:00:00')),
      s(at('2026-11-02T12:00:00')),
      s(at('2026-11-03T12:00:00'), 'withered'),
      s(at('2026-11-20T12:00:00')),
    ];
    expect(treesThisMonth(sessions, at('2026-11-25T12:00:00'))).toHaveLength(2);
    expect(treesThisMonth(sessions, at('2026-12-01T12:00:00'))).toHaveLength(0);
  });
});
