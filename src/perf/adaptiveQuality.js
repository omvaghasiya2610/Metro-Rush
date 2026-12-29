/**
 * Hardware profiling, adaptive FPS quality scaling, and responsive camera framing
 * shared across Desktop, Tablet, and Mobile viewports without duplicating game engines.
 */

export const VALID_QUALITY_PRESETS = ['auto', 'high', 'balanced', 'performance'];

export const QUALITY_PROFILES = {
  high: {
    id: 'high',
    dprCap: 2.0,
    shadows: true,
    particleScale: 1.0,
    textureScale: 1.0,
    weatherDensity: 1.0,
  },
  balanced: {
    id: 'balanced',
    dprCap: 1.5,
    shadows: true,
    particleScale: 0.65,
    textureScale: 0.75,
    weatherDensity: 0.58,
  },
  performance: {
    id: 'performance',
    dprCap: 1.0,
    shadows: false,
    particleScale: 0.35,
    textureScale: 0.5,
    weatherDensity: 0.25,
  },
};

/**
 * Classifies viewport dimensions cleanly into desktop, tablet, mobile-portrait, or mobile-landscape.
 */
export function classifyViewport(width = 1280, height = 800, isCoarse = false) {
  const w = Math.max(1, Number(width) || 1280);
  const h = Math.max(1, Number(height) || 800);
  const aspect = w / h;
  const minDim = Math.min(w, h);
  const maxDim = Math.max(w, h);

  if (w < 640 || (isCoarse && minDim < 560 && aspect < 1.0)) {
    return 'mobile-portrait';
  }
  if (h <= 540 && aspect >= 1.25) {
    return 'mobile-landscape';
  }
  if ((w <= 1024 && (isCoarse || maxDim <= 1366)) || (w >= 640 && w <= 1024)) {
    return 'tablet';
  }
  return 'desktop';
}

/**
 * Inspects device capability hints safely across browsers and Node environments.
 */
export function detectHardwareProfile({
  navigatorObj = typeof navigator !== 'undefined' ? navigator : null,
  windowObj = typeof window !== 'undefined' ? window : null,
} = {}) {
  const cores = Number(navigatorObj?.hardwareConcurrency) || 6;
  const memoryGb = Number(navigatorObj?.deviceMemory) || 8;
  const isCoarse = Boolean(windowObj?.matchMedia?.('(pointer: coarse)')?.matches);
  const reducedMotion = Boolean(windowObj?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  const dpr = Number(windowObj?.devicePixelRatio) || 1;
  const viewport = classifyViewport(windowObj?.innerWidth || 1280, windowObj?.innerHeight || 800, isCoarse);

  const isLowEnd = cores <= 2 || memoryGb <= 2;
  const isConstrainedMobile = isCoarse && (cores <= 4 || memoryGb <= 4);

  let recommendedTier = 'high';
  if (isLowEnd) {
    recommendedTier = 'performance';
  } else if (isConstrainedMobile) {
    recommendedTier = 'balanced';
  }

  return {
    cores,
    memoryGb,
    isCoarse,
    reducedMotion,
    dpr,
    viewport,
    isLowEnd,
    recommendedTier,
  };
}

/**
 * Computes responsive camera FOV & chase pull-back offsets so narrow portrait mobile
 * screens keep all 3 track lanes cleanly inside view while desktop/landscape stay cinematic.
 */
export function computeResponsiveCameraParams({
  width = 1280,
  height = 800,
  mode = 'CHASE',
  isCoarse = false,
} = {}) {
  const w = Math.max(1, Number(width) || 1280);
  const h = Math.max(1, Number(height) || 800);
  const aspect = w / h;
  const viewportClass = classifyViewport(w, h, isCoarse);

  if (mode === 'FIRST_PERSON') {
    const narrowBoost = aspect < 0.75 ? (0.75 - aspect) * 14 : 0;
    return {
      viewportClass,
      aspect,
      fovOffset: Math.min(10, narrowBoost),
      camZOffset: 0,
      camYOffset: 0,
    };
  }

  // On tall narrow screens (portrait phone ~0.45-0.65), pull camera gently back + widen vertical FOV
  let fovOffset = 0;
  let camZOffset = 0;
  let camYOffset = 0;

  if (aspect < 0.92) {
    const t = Math.min(1, (0.92 - aspect) / 0.45);
    fovOffset = t * 7.5;
    camZOffset = t * 2.15;
    camYOffset = t * 0.55;
  } else if (viewportClass === 'mobile-landscape') {
    fovOffset = -2.0;
    camZOffset = -0.35;
    camYOffset = 0.12;
  }

  return {
    viewportClass,
    aspect,
    fovOffset,
    camZOffset,
    camYOffset,
  };
}

/**
 * Hysteresis-guarded rolling FPS controller for automatic quality adjustments.
 */
export class AdaptiveQualityController {
  constructor(options = {}) {
    this.hardware = options.hardware || detectHardwareProfile(options);
    this.mode = VALID_QUALITY_PRESETS.includes(options.initialMode) ? options.initialMode : 'auto';
    this.activeTier = this.mode === 'auto' ? this.hardware.recommendedTier : this.mode;
    this._lowStreak = 0;
    this._highStreak = 0;
    this._cooldown = 0;
    this.onChange = options.onChange || null;
  }

  setMode(mode) {
    this.mode = VALID_QUALITY_PRESETS.includes(mode) ? mode : 'auto';
    const nextTier = this.mode === 'auto' ? this.hardware.recommendedTier : this.mode;
    this._lowStreak = 0;
    this._highStreak = 0;
    this._cooldown = 0;
    if (nextTier !== this.activeTier) {
      this.activeTier = nextTier;
      this.onChange?.(this.getEffectiveProfile());
    }
    return this.getEffectiveProfile();
  }

  getEffectiveProfile() {
    const base = QUALITY_PROFILES[this.activeTier] || QUALITY_PROFILES.high;
    const coarseFactor = this.hardware.isCoarse ? 0.78 : 1.0;
    const motionFactor = this.hardware.reducedMotion ? 0.5 : 1.0;
    return {
      mode: this.mode,
      tier: this.activeTier,
      dprCap: base.dprCap,
      shadows: base.shadows,
      textureScale: base.textureScale,
      weatherDensity: base.weatherDensity * coarseFactor * motionFactor,
      particleScale: base.particleScale * coarseFactor * motionFactor,
    };
  }

  /**
   * Feeds a measured FPS window (called ~every 0.5s - 1.0s).
   * Steps down after sustained drops (<46 FPS) and upgrades smoothly after sustained headroom (>=57 FPS).
   */
  recordFpsSample(fps, dtSec = 0.5) {
    if (this.mode !== 'auto' || !Number.isFinite(fps) || fps <= 0) return false;
    if (this._cooldown > 0) {
      this._cooldown = Math.max(0, this._cooldown - dtSec);
      return false;
    }

    if (fps < 46) {
      this._lowStreak += 1;
      this._highStreak = 0;
      if (this._lowStreak >= 3) {
        this._lowStreak = 0;
        if (this.activeTier === 'high') {
          this.activeTier = 'balanced';
          this._cooldown = 4.0;
          this.onChange?.(this.getEffectiveProfile());
          return true;
        }
        if (this.activeTier === 'balanced') {
          this.activeTier = 'performance';
          this._cooldown = 6.0;
          this.onChange?.(this.getEffectiveProfile());
          return true;
        }
      }
    } else if (fps >= 57 && !this.hardware.isLowEnd) {
      this._highStreak += 1;
      this._lowStreak = 0;
      if (this._highStreak >= 10) {
        this._highStreak = 0;
        if (this.activeTier === 'performance') {
          this.activeTier = 'balanced';
          this._cooldown = 6.0;
          this.onChange?.(this.getEffectiveProfile());
          return true;
        }
        if (this.activeTier === 'balanced' && this.hardware.recommendedTier === 'high') {
          this.activeTier = 'high';
          this._cooldown = 8.0;
          this.onChange?.(this.getEffectiveProfile());
          return true;
        }
      }
    } else {
      this._lowStreak = Math.max(0, this._lowStreak - 1);
      this._highStreak = Math.max(0, this._highStreak - 1);
    }

    return false;
  }
}
