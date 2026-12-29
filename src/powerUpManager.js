export const POWERUP_CONFIG = {
  magnet: {
    id: 'magnet',
    name: 'Coin Magnet',
    shortName: '🧲 Magnet',
    icon: '🧲',
    color: '#ff4d6d',
    baseDuration: 8,
    stepDuration: 2,
    maxLevel: 5,
    upgradeCosts: [200, 500, 1000, 2000],
  },
  jetpack: {
    id: 'jetpack',
    name: 'Jetpack',
    shortName: '🚀 Jetpack',
    icon: '🚀',
    color: '#ff9f1c',
    baseDuration: 7,
    stepDuration: 1.5,
    maxLevel: 5,
    upgradeCosts: [300, 700, 1400, 2600],
  },
  sneakers: {
    id: 'sneakers',
    name: 'Super Sneakers',
    shortName: '👟 Sneakers',
    icon: '👟',
    color: '#38ef7d',
    baseDuration: 9,
    stepDuration: 2,
    maxLevel: 5,
    upgradeCosts: [200, 500, 1000, 2000],
  },
  multiplier: {
    id: 'multiplier',
    name: '2x Multiplier',
    shortName: '⭐ 2x Score',
    icon: '⭐',
    color: '#4cc9f0',
    baseDuration: 10,
    stepDuration: 2,
    maxLevel: 5,
    upgradeCosts: [250, 600, 1200, 2200],
  },
};

export const HOVERBOARD_DURATION = 24;

/**
 * Tracks active timed power-ups, upgrade duration scaling, run boosters,
 * and Hoverboard shield + equipped board special abilities.
 */
export class PowerUpManager {
  constructor() {
    this.levels = {
      magnet: 1,
      jetpack: 1,
      sneakers: 1,
      multiplier: 1,
    };
    this.active = {
      magnet: { remaining: 0, max: 8 },
      jetpack: { remaining: 0, max: 7 },
      sneakers: { remaining: 0, max: 9 },
      multiplier: { remaining: 0, max: 10 },
    };
    this.hoverboardRemaining = 0;
    this.hoverboardMax = HOVERBOARD_DURATION;
    this.invincibilityTimer = 0;

    this.baseMultiplier = 1;
    this.extraCrewBonus = 0;
    this.modeMultiplier = 1;
    this.scoreBoosterCount = 0;
    this.jackpotTimer = 0;
    this.boardAllowed = true;
    /** @type {Set<string>} */
    this.boardPowers = new Set();
  }

  /** @param {Record<string, number>} levels */
  setUpgradeLevels(levels) {
    for (const key of Object.keys(this.levels)) {
      const lvl = Number(levels?.[key] ?? 1);
      this.levels[key] = Math.max(1, Math.min(POWERUP_CONFIG[key].maxLevel, lvl));
    }
  }

  /**
   * Sets mission multiplier, crew/album bonus, run-mode multiplier, and active board abilities.
   * @param {number} baseMultiplier
   * @param {string[]} unlockedBoardPowers
   * @param {{ extraCrewBonus?: number, modeMultiplier?: number, boardAllowed?: boolean }} [opts]
   */
  configureRun(baseMultiplier, unlockedBoardPowers = [], opts = {}) {
    this.baseMultiplier = Math.max(1, baseMultiplier);
    this.boardPowers = new Set(unlockedBoardPowers);
    this.extraCrewBonus = Math.max(0, Number(opts.extraCrewBonus) || 0);
    this.modeMultiplier = Math.max(1, Number(opts.modeMultiplier) || 1);
    this.boardAllowed = opts.boardAllowed !== false;
  }

  /** @param {'magnet'|'jetpack'|'sneakers'|'multiplier'} type */
  getDuration(type) {
    const cfg = POWERUP_CONFIG[type];
    const lvl = this.levels[type] ?? 1;
    return cfg.baseDuration + (lvl - 1) * cfg.stepDuration;
  }

  /** @param {'magnet'|'jetpack'|'sneakers'|'multiplier'} type */
  getPowerUpStats(type) {
    const cfg = POWERUP_CONFIG[type];
    const lvl = this.levels[type] ?? 1;
    const currentDuration = cfg.baseDuration + (lvl - 1) * cfg.stepDuration;
    const isMax = lvl >= cfg.maxLevel;
    const nextDuration = isMax ? currentDuration : currentDuration + cfg.stepDuration;
    const upgradeCost = isMax ? 0 : cfg.upgradeCosts[lvl - 1];
    return { level: lvl, maxLevel: cfg.maxLevel, currentDuration, nextDuration, upgradeCost, isMax };
  }

  /** @param {'magnet'|'jetpack'|'sneakers'|'multiplier'} type */
  activate(type, customDuration = null) {
    const duration = customDuration ?? this.getDuration(type);
    const curRemaining = this.active[type].remaining;
    const nextRemaining =
      curRemaining > 0
        ? Math.min(duration * 1.35, curRemaining + duration * 0.5)
        : duration;
    this.active[type].remaining = nextRemaining;
    this.active[type].max = Math.max(this.active[type].max || duration, nextRemaining);
  }

  activateScoreBooster() {
    if (this.scoreBoosterCount >= 3) return false;
    this.scoreBoosterCount += 1;
    return true;
  }

  activateHoverboard() {
    if (!this.boardAllowed) return false;
    if (this.hoverboardRemaining > 0) return false;
    this.hoverboardRemaining = HOVERBOARD_DURATION;
    this.hoverboardMax = HOVERBOARD_DURATION;
    return true;
  }

  activateJackpot(duration = 6.0) {
    this.jackpotTimer = Math.max(this.jackpotTimer, duration);
  }

  consumeHoverboardOnHit() {
    if (this.hoverboardRemaining <= 0) return false;
    this.hoverboardRemaining = 0;
    this.invincibilityTimer = 2.0;
    return true;
  }

  grantInvincibility(duration) {
    this.invincibilityTimer = Math.max(this.invincibilityTimer, duration);
  }

  resetRun() {
    for (const key of Object.keys(this.active)) {
      this.active[key].remaining = 0;
      this.active[key].max = this.getDuration(key);
    }
    this.hoverboardRemaining = 0;
    this.invincibilityTimer = 0;
    this.jackpotTimer = 0;
    this.scoreBoosterCount = 0;
  }

  update(dt) {
    for (const key of Object.keys(this.active)) {
      if (this.active[key].remaining > 0) {
        this.active[key].remaining = Math.max(0, this.active[key].remaining - dt);
      }
    }
    if (this.hoverboardRemaining > 0) {
      this.hoverboardRemaining = Math.max(0, this.hoverboardRemaining - dt);
    }
    if (this.invincibilityTimer > 0) {
      this.invincibilityTimer = Math.max(0, this.invincibilityTimer - dt);
    }
    if (this.jackpotTimer > 0) {
      this.jackpotTimer = Math.max(0, this.jackpotTimer - dt);
    }
  }

  hasBoardPower(powerId) {
    return this.hasHoverboard() && this.boardPowers.has(powerId);
  }

  isMagnetActive() {
    return this.active.magnet.remaining > 0 || this.hasBoardPower('coinMagnet');
  }

  isJetpackActive() {
    return this.active.jetpack.remaining > 0;
  }

  isSneakersActive() {
    return this.active.sneakers.remaining > 0 || this.hasBoardPower('superJump');
  }

  isMultiplierActive() {
    return this.active.multiplier.remaining > 0;
  }

  isJackpotActive() {
    return this.jackpotTimer > 0;
  }

  hasHoverboard() {
    return this.hoverboardRemaining > 0;
  }

  isInvincible() {
    return this.invincibilityTimer > 0;
  }

  getScoreMultiplier() {
    const base = this.baseMultiplier + this.extraCrewBonus + this.scoreBoosterCount * 5;
    const multFactor = (this.isMultiplierActive() ? 2 : 1) * (this.isJackpotActive() ? 2 : 1);
    return base * this.modeMultiplier * multFactor;
  }

  getActiveHudItems() {
    const items = [];
    if (this.hoverboardRemaining > 0) {
      items.push({
        id: 'hoverboard',
        label: '🛹 Hoverboard',
        color: '#00f5d4',
        remaining: this.hoverboardRemaining,
        max: this.hoverboardMax,
        expiring: this.hoverboardRemaining <= 2.2,
      });
    }
    if (this.jackpotTimer > 0) {
      items.push({
        id: 'jackpot',
        label: '💎 Jackpot 2x',
        color: '#a855f7',
        remaining: this.jackpotTimer,
        max: 6.0,
        expiring: this.jackpotTimer <= 2.0,
      });
    }
    for (const key of ['jetpack', 'magnet', 'sneakers', 'multiplier']) {
      const state = this.active[key];
      if (state.remaining > 0) {
        items.push({
          id: key,
          label: POWERUP_CONFIG[key].shortName,
          color: POWERUP_CONFIG[key].color,
          remaining: state.remaining,
          max: state.max,
          expiring: state.remaining <= 2.2,
        });
      }
    }
    return items;
  }
}
