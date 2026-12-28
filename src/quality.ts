// Rendering quality tiers. Pure so the choice can be tested.

export type Tier = 'low' | 'medium' | 'high';

export interface TierSettings {
  tier: Tier;
  /** Cap on devicePixelRatio. */
  pixelRatio: number;
  antialias: boolean;
  shadows: boolean;
  shadowMapSize: number;
  /** Ground grid cells per side over the 180 m field. */
  groundSegments: number;
  /** Grass tufts: spacing (m) and size (m) of the dense tile around the player. */
  grassNear: { spacing: number; size: number };
  /** Sparse grass further out. */
  grassFar: { spacing: number; size: number };
  flowerSpacing: number;
  weedSpacing: number;
  /** Share of ferns and shrubs kept (the understory is the heaviest layer). */
  understoryKeep: number;
  /** Trees closer than this use the detailed model and cast shadows. */
  treeNear: number;
  /** Share of wild trees kept (jungle roof, horizon forest). */
  forestKeep: number;
  bloom: boolean;
  /** Invisible leaf canopy that dapples the sunlight. */
  canopy: boolean;
  butterflies: number;
  pollen: number;
}

const TIERS: Record<Tier, TierSettings> = {
  low: {
    tier: 'low',
    pixelRatio: 1,
    antialias: false,
    shadows: true,
    shadowMapSize: 1024,
    groundSegments: 160,
    grassNear: { spacing: 0.5, size: 36 },
    grassFar: { spacing: 1.6, size: 110 },
    flowerSpacing: 1.6,
    weedSpacing: 2.0,
    understoryKeep: 0.4,
    treeNear: 26,
    forestKeep: 0.45,
    bloom: false,
    canopy: false,
    butterflies: 6,
    pollen: 250,
  },
  medium: {
    tier: 'medium',
    pixelRatio: 1.5,
    antialias: true,
    shadows: true,
    shadowMapSize: 2048,
    groundSegments: 200,
    grassNear: { spacing: 0.36, size: 44 },
    grassFar: { spacing: 1.2, size: 120 },
    flowerSpacing: 1.15,
    weedSpacing: 1.5,
    understoryKeep: 0.7,
    treeNear: 40,
    forestKeep: 0.75,
    bloom: false,
    canopy: true,
    butterflies: 12,
    pollen: 500,
  },
  high: {
    tier: 'high',
    pixelRatio: 2,
    antialias: true,
    shadows: true,
    shadowMapSize: 4096,
    groundSegments: 240,
    grassNear: { spacing: 0.28, size: 50 },
    grassFar: { spacing: 0.9, size: 130 },
    flowerSpacing: 0.85,
    weedSpacing: 1.1,
    understoryKeep: 1,
    treeNear: 55,
    forestKeep: 1,
    bloom: true,
    canopy: true,
    butterflies: 20,
    pollen: 900,
  },
};

export function tierSettings(tier: Tier): TierSettings {
  return TIERS[tier];
}

export function isTier(v: unknown): v is Tier {
  return v === 'low' || v === 'medium' || v === 'high';
}

export interface DeviceInfo {
  userAgent: string;
  /** Unmasked WebGL renderer string, if the browser shares it. */
  gpu?: string;
  touch: boolean;
  cores?: number;
  /** Device memory in GB, if known. */
  memory?: number;
  /** Short side of the screen in CSS pixels. */
  screenShort: number;
}

/** Pick a tier for this device. `?quality=` wins over everything. */
export function pickTier(device: DeviceInfo, override?: string | null): Tier {
  if (isTier(override)) return override;
  const ua = device.userAgent;
  const gpu = (device.gpu ?? '').toLowerCase();
  if (/swiftshader|llvmpipe|software/.test(gpu)) return 'low';
  const phone = /iphone|android.+mobile|mobile/i.test(ua) || (device.touch && device.screenShort < 600);
  const tablet = !phone && (device.touch && /ipad|android|macintosh/i.test(ua));
  if (phone) {
    const strong = /apple gpu|adreno \(tm\) (7[3-9]\d|8\d\d)|mali-g7[1-9]|immortalis/.test(gpu);
    return strong && (device.memory ?? 4) >= 4 ? 'medium' : 'low';
  }
  if (tablet) return 'medium';
  if (/intel/.test(gpu) && !/arc/.test(gpu)) return 'medium';
  if ((device.cores ?? 8) <= 2 || (device.memory ?? 8) <= 2) return 'low';
  return 'high';
}

export function stepDown(tier: Tier): Tier | null {
  if (tier === 'high') return 'medium';
  if (tier === 'medium') return 'low';
  return null;
}

/**
 * Watches frame times. After a warm-up, if the average frame over a window
 * is slower than `budgetMs`, it asks once per window to step down a tier.
 */
export class FrameMonitor {
  private sum = 0;
  private n = 0;
  private warm = 0;

  constructor(
    private budgetMs = 42,
    private windowFrames = 90,
    private warmupFrames = 60,
  ) {}

  /** Feed one frame's duration; returns true when the tier should drop. */
  push(dtMs: number): boolean {
    if (this.warm < this.warmupFrames) {
      this.warm++;
      return false;
    }
    // Ignore huge gaps (tab switches, breakpoints).
    if (dtMs > 500) return false;
    this.sum += dtMs;
    this.n++;
    if (this.n < this.windowFrames) return false;
    const avg = this.sum / this.n;
    this.sum = 0;
    this.n = 0;
    if (avg > this.budgetMs) {
      this.warm = 0;
      return true;
    }
    return false;
  }

  /** Average of the current window so far (ms), for stats. */
  get average(): number {
    return this.n ? this.sum / this.n : 0;
  }
}
