// Rendering quality tiers. Pure so the choice can be tested.

export type Tier = 'low' | 'medium' | 'high';

/** One wrapping tile of grass tufts. */
export interface GrassTile {
  /** Side of the tile, metres. */
  size: number;
  /** Distance between tufts, metres. */
  spacing: number;
  /** Blades per tuft and segments per blade. */
  blades: number;
  segments: number;
  /** Width factor: far tufts are broader and fewer. */
  wide: number;
}

export interface TierSettings {
  tier: Tier;
  /** Cap on devicePixelRatio. */
  pixelRatio: number;
  antialias: boolean;
  shadows: boolean;
  shadowMapSize: number;
  /** Half the side of the square that gets cast shadows, metres. */
  shadowReach: number;
  /** Ground grid cells per side over the 180 m field. */
  groundSegments: number;
  /** Grass tiles, nearest first. */
  grass: GrassTile[];
  /** Share of scattered plants and flowers kept. */
  plantKeep: number;
  /** How far scattered plants are drawn, as a factor. */
  plantReach: number;
  /** Trees closer than this get the leafy model. */
  treeNear: number;
  /** Share of wild trees kept. */
  forestKeep: number;
  bloom: boolean;
  butterflies: number;
  motes: number;
}

const TIERS: Record<Tier, TierSettings> = {
  low: {
    tier: 'low',
    pixelRatio: 1,
    antialias: true,
    shadows: true,
    shadowMapSize: 1024,
    shadowReach: 30,
    groundSegments: 120,
    grass: [
      { size: 19, spacing: 0.42, blades: 6, segments: 2, wide: 1.35 },
      { size: 62, spacing: 0.95, blades: 5, segments: 1, wide: 2.9 },
    ],
    plantKeep: 0.5,
    plantReach: 0.7,
    treeNear: 12,
    forestKeep: 0.42,
    bloom: false,
    butterflies: 8,
    motes: 60,
  },
  medium: {
    tier: 'medium',
    pixelRatio: 1.5,
    antialias: true,
    shadows: true,
    shadowMapSize: 2048,
    shadowReach: 38,
    groundSegments: 150,
    grass: [
      { size: 22, spacing: 0.31, blades: 6, segments: 2, wide: 1.15 },
      { size: 78, spacing: 0.8, blades: 6, segments: 1, wide: 2.6 },
    ],
    plantKeep: 0.75,
    plantReach: 0.85,
    treeNear: 24,
    forestKeep: 0.75,
    bloom: false,
    butterflies: 12,
    motes: 110,
  },
  high: {
    tier: 'high',
    pixelRatio: 2,
    antialias: true,
    shadows: true,
    shadowMapSize: 4096,
    shadowReach: 46,
    groundSegments: 200,
    grass: [
      { size: 22, spacing: 0.235, blades: 7, segments: 3, wide: 1 },
      { size: 46, spacing: 0.44, blades: 6, segments: 2, wide: 1.7 },
      { size: 108, spacing: 0.85, blades: 6, segments: 1, wide: 3.1 },
    ],
    plantKeep: 1,
    plantReach: 1,
    treeNear: 34,
    forestKeep: 1,
    bloom: true,
    butterflies: 18,
    motes: 180,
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
