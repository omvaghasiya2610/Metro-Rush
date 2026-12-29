import { CHARACTERS, getTodayDateKey } from '../catalog.js';

export const XP_LEVEL_BASE = 120;
export const XP_LEVEL_STEP = 45;
export const MAX_REWARD_HISTORY = 50;

export const ACHIEVEMENT_CATEGORIES = [
  { id: 'distance', label: 'Distance', icon: '🏁' },
  { id: 'coins', label: 'Coins', icon: '🪙' },
  { id: 'skill', label: 'Skill', icon: '⚡' },
  { id: 'missions', label: 'Missions', icon: '🎯' },
  { id: 'exploration', label: 'Exploration', icon: '🗺️' },
];

export const LEVEL_MILESTONE_COSMETICS = {
  3: { charId: 'tricky', outfitId: 'camo_mint', label: 'Heart Mint Tricky Outfit' },
  5: { charId: 'fresh', outfitId: 'sport_gold', label: 'Funk Retro Fresh Outfit' },
};

export const ACHIEVEMENTS_CATALOG = [
  // 1. Distance
  {
    id: 'ach_dist_1',
    category: 'distance',
    icon: '👟',
    name: 'First Milepost',
    desc: 'Run 500m total distance across runs.',
    goal: 500,
    metric: (s) => Math.floor(s?.stats?.totalDistance || 0),
    rewardCoins: 150,
    rewardKeys: 0,
    rewardXp: 40,
  },
  {
    id: 'ach_dist_2',
    category: 'distance',
    icon: '🚄',
    name: 'Track Marathon',
    desc: 'Run 5,000m total cumulative distance.',
    goal: 5000,
    metric: (s) => Math.floor(s?.stats?.totalDistance || 0),
    rewardCoins: 400,
    rewardKeys: 2,
    rewardXp: 90,
  },
  {
    id: 'ach_dist_3',
    category: 'distance',
    icon: '🌎',
    name: 'Continental Sprinter',
    desc: 'Reach 20,000m total distance & unlock Dark Rush Jake.',
    goal: 20000,
    metric: (s) => Math.floor(s?.stats?.totalDistance || 0),
    rewardCoins: 1000,
    rewardKeys: 5,
    rewardXp: 180,
    rewardCosmetic: { charId: 'jake', outfitId: 'dark_street', label: 'Dark Rush (Jake)' },
  },

  // 2. Coin Collection
  {
    id: 'ach_coins_1',
    category: 'coins',
    icon: '🪙',
    name: 'Pocket Jingle',
    desc: 'Collect 250 lifetime coins.',
    goal: 250,
    metric: (s) => Math.floor(s?.stats?.lifetimeCoins || 0),
    rewardCoins: 150,
    rewardKeys: 0,
    rewardXp: 40,
  },
  {
    id: 'ach_coins_2',
    category: 'coins',
    icon: '💰',
    name: 'Gold Rush Magnet',
    desc: 'Collect 2,500 lifetime coins.',
    goal: 2500,
    metric: (s) => Math.floor(s?.stats?.lifetimeCoins || 0),
    rewardCoins: 500,
    rewardKeys: 3,
    rewardXp: 100,
  },
  {
    id: 'ach_coins_3',
    category: 'coins',
    icon: '👑',
    name: 'Metro Vault Tycoon',
    desc: 'Collect 10,000 lifetime coins & unlock Golden Legend Jake.',
    goal: 10000,
    metric: (s) => Math.floor(s?.stats?.lifetimeCoins || 0),
    rewardCoins: 1200,
    rewardKeys: 6,
    rewardXp: 200,
    rewardCosmetic: { charId: 'jake', outfitId: 'star_gold', label: 'Golden Legend (Jake)' },
  },

  // 3. Skill
  {
    id: 'ach_skill_1',
    category: 'skill',
    icon: '⚡',
    name: 'Razor Reflex',
    desc: 'Perform 5 Near Misses dodging trains or barriers.',
    goal: 5,
    metric: (s) => Math.floor(s?.stats?.nearMisses || 0),
    rewardCoins: 200,
    rewardKeys: 1,
    rewardXp: 60,
  },
  {
    id: 'ach_skill_2',
    category: 'skill',
    icon: '🔥',
    name: 'Flow Master',
    desc: 'Reach a x3 Near-Miss Combo in a run & unlock Gadget Rouge.',
    goal: 3,
    metric: (s) => Math.floor(s?.stats?.maxNearMissCombo || 0),
    rewardCoins: 450,
    rewardKeys: 3,
    rewardXp: 110,
    rewardCosmetic: { charId: 'yutani', outfitId: 'gadget_red', label: 'Gadget Rouge (Yutani)' },
  },
  {
    id: 'ach_skill_3',
    category: 'skill',
    icon: '🤸',
    name: 'Stunt Acrobat',
    desc: 'Execute 40 combined Jumps & Barrier Slides.',
    goal: 40,
    metric: (s) => Math.floor((s?.stats?.jumps || 0) + (s?.stats?.rolls || 0)),
    rewardCoins: 300,
    rewardKeys: 2,
    rewardXp: 80,
  },

  // 4. Missions
  {
    id: 'ach_mission_1',
    category: 'missions',
    icon: '🎯',
    name: 'Duty Calls',
    desc: 'Complete 3 individual track Missions.',
    goal: 3,
    metric: (s) => Math.floor(s?.stats?.missionsCompleted || 0),
    rewardCoins: 200,
    rewardKeys: 2,
    rewardXp: 70,
  },
  {
    id: 'ach_mission_2',
    category: 'missions',
    icon: '🏅',
    name: 'Multiplier Climber',
    desc: 'Complete 10 Missions & unlock Volt Punk (Spike).',
    goal: 10,
    metric: (s) => Math.floor(s?.stats?.missionsCompleted || 0),
    rewardCoins: 600,
    rewardKeys: 4,
    rewardXp: 140,
    rewardCosmetic: { charId: 'spike', outfitId: 'neon_punk', label: 'Volt Punk (Spike)' },
  },
  {
    id: 'ach_mission_3',
    category: 'missions',
    icon: '📅',
    name: 'Daily Grinder',
    desc: 'Claim 3 Daily Challenges.',
    goal: 3,
    metric: (s) => Math.floor(s?.stats?.dailyChallengesCompleted || 0),
    rewardCoins: 500,
    rewardKeys: 4,
    rewardXp: 130,
  },

  // 5. Exploration
  {
    id: 'ach_explore_1',
    category: 'exploration',
    icon: '🧳',
    name: 'City Hopper',
    desc: 'Run or tour in 3 distinct World Tour cities.',
    goal: 3,
    metric: (s) => (Array.isArray(s?.visitedCities) ? s.visitedCities.length : 1),
    rewardCoins: 300,
    rewardKeys: 2,
    rewardXp: 80,
  },
  {
    id: 'ach_explore_2',
    category: 'exploration',
    icon: '🗺️',
    name: 'World Traveler',
    desc: 'Visit all 5 World Tour cities & unlock Frost Emperor.',
    goal: 5,
    metric: (s) => (Array.isArray(s?.visitedCities) ? s.visitedCities.length : 1),
    rewardCoins: 800,
    rewardKeys: 5,
    rewardXp: 160,
    rewardCosmetic: { charId: 'king', outfitId: 'royal_cyan', label: 'Frost Emperor (King)' },
  },
  {
    id: 'ach_explore_3',
    category: 'exploration',
    icon: '🌀',
    name: 'Secret Vault Raider',
    desc: 'Enter 2 Secret Tunnel Routes.',
    goal: 2,
    metric: (s) => Math.floor(s?.stats?.secretRoutesEntered || 0),
    rewardCoins: 400,
    rewardKeys: 3,
    rewardXp: 100,
  },
];

export const DAILY_CHALLENGE_TEMPLATES = [
  {
    id: 'coins',
    type: 'coins',
    icon: '🪙',
    title: 'Daily Coin Surge',
    descTemplate: 'Collect {goal} coins in runs today.',
    targetPool: [120, 180, 260],
    rewardCoins: 450,
    rewardKeys: 2,
    rewardXp: 65,
  },
  {
    id: 'distance',
    type: 'distance',
    icon: '⚡',
    title: 'Daily Track Distance',
    descTemplate: 'Cover {goal}m across runs today.',
    targetPool: [700, 1100, 1500],
    rewardCoins: 500,
    rewardKeys: 2,
    rewardXp: 75,
  },
  {
    id: 'missions',
    type: 'missions',
    icon: '🎯',
    title: 'Daily Mission Clear',
    descTemplate: 'Complete {goal} mission(s) today.',
    targetPool: [2, 3, 4],
    rewardCoins: 550,
    rewardKeys: 3,
    rewardXp: 85,
  },
  {
    id: 'nearmiss',
    type: 'nearmiss',
    icon: '🔥',
    title: 'Daily Near-Miss Stunts',
    descTemplate: 'Pull off {goal} Near Misses dodging hazards.',
    targetPool: [4, 6, 8],
    rewardCoins: 500,
    rewardKeys: 3,
    rewardXp: 90,
  },
];

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * XP required to advance from `level` to `level + 1`.
 */
export function getXpRequiredForNextLevel(level = 1) {
  const lv = Math.max(1, Math.floor(Number(level) || 1));
  return XP_LEVEL_BASE + (lv - 1) * XP_LEVEL_STEP;
}

/**
 * Computes current player level, intra-level XP, and next-level threshold from total XP.
 */
export function getLevelProgress(totalXp = 0) {
  const safeTotal = Math.max(0, Math.floor(Number(totalXp) || 0));
  let level = 1;
  let remaining = safeTotal;
  let req = getXpRequiredForNextLevel(level);

  while (remaining >= req && level < 99) {
    remaining -= req;
    level += 1;
    req = getXpRequiredForNextLevel(level);
  }

  return {
    level,
    totalXp: safeTotal,
    currentLevelXp: remaining,
    requiredForNext: req,
    xpToNext: Math.max(0, req - remaining),
    progressRatio: req > 0 ? Math.min(1, remaining / req) : 1,
  };
}

/**
 * Computes verified XP from end-of-run telemetry with anti-tamper plausibility caps.
 */
export function calculateVerifiedRunXp(runResult = {}) {
  if (!runResult || typeof runResult !== 'object') {
    return { totalXp: 0, verified: false, breakdown: null };
  }
  const rawDist = Number(runResult.distance);
  const rawCoins = Number(runResult.coins);
  const rawNearMisses = Number(runResult.nearMisses || 0);
  const rawMissions = Number(runResult.missionsCompletedThisRun || 0);
  const rawDuration = Number(runResult.durationSec ?? -1);
  const timedComplete = Boolean(runResult.timedComplete);

  if (!Number.isFinite(rawDist) || !Number.isFinite(rawCoins) || rawDist < 0 || rawCoins < 0) {
    return { totalXp: 0, verified: false, breakdown: null };
  }

  if (rawDist === 0 && rawCoins === 0 && rawNearMisses <= 0 && !timedComplete) {
    return { totalXp: 0, verified: true, breakdown: { distanceXp: 0, coinXp: 0, nearMissXp: 0, missionXp: 0, modeBonus: 0 } };
  }

  // Enforce velocity & coin-rate plausibility bounds when run duration is present
  const hasDuration = Number.isFinite(rawDuration) && rawDuration >= 0;
  const safeDuration = hasDuration ? Math.min(3600, rawDuration) : 600;
  const maxPlausibleDist = hasDuration ? Math.max(150, safeDuration * 65 + 250) : 50000;
  const maxPlausibleCoins = hasDuration ? Math.max(60, safeDuration * 35 + 120) : 25000;

  const validDist = Math.min(maxPlausibleDist, Math.max(0, Math.floor(rawDist)));
  const validCoins = Math.min(maxPlausibleCoins, Math.max(0, Math.floor(rawCoins)));
  const validNearMisses = Math.min(120, Math.max(0, Math.floor(Number.isFinite(rawNearMisses) ? rawNearMisses : 0)));
  const validMissions = Math.min(12, Math.max(0, Math.floor(Number.isFinite(rawMissions) ? rawMissions : 0)));

  const distanceXp = Math.round(validDist * 0.08);
  const coinXp = Math.round(validCoins * 0.35);
  const nearMissXp = Math.min(80, validNearMisses * 8);
  const missionXp = Math.min(100, validMissions * 20);
  const modeBonus = timedComplete ? 35 : 0;

  const rawTotal = distanceXp + coinXp + nearMissXp + missionXp + modeBonus;
  const floorXp = validDist >= 20 || validCoins >= 3 || validNearMisses > 0 ? 15 : 0;
  const totalXp = Math.max(floorXp, Math.min(420, rawTotal));

  return {
    totalXp,
    verified: true,
    breakdown: { distanceXp, coinXp, nearMissXp, missionXp, modeBonus },
  };
}

/**
 * Deterministically builds 4 daily challenges (coins, distance, missions, near misses) for dateKey.
 */
export function generateDailyChallenges(dateKey = getTodayDateKey()) {
  const seed = hashString(`metro-rush-daily:${dateKey}`);
  const items = DAILY_CHALLENGE_TEMPLATES.map((tpl, idx) => {
    const pick = (seed >> (idx * 3)) % tpl.targetPool.length;
    const goal = tpl.targetPool[pick];
    return {
      id: tpl.id,
      type: tpl.type,
      icon: tpl.icon,
      title: tpl.title,
      desc: tpl.descTemplate.replace('{goal}', goal.toLocaleString()),
      goal,
      progress: 0,
      completed: false,
      claimed: false,
      rewardCoins: tpl.rewardCoins,
      rewardKeys: tpl.rewardKeys,
      rewardXp: tpl.rewardXp,
    };
  });
  return {
    dateKey,
    items,
  };
}

/**
 * Appends a reward entry cleanly while preventing duplicates by `dedupKey` and capping history size.
 */
export function recordRewardHistory(save, entry) {
  if (!save || !entry) return false;
  if (!Array.isArray(save.rewardHistory)) save.rewardHistory = [];
  if (entry.dedupKey && save.rewardHistory.some((r) => r.dedupKey === entry.dedupKey)) {
    return false;
  }
  const normalized = {
    id: entry.id || `rw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    dedupKey: entry.dedupKey || null,
    timestamp: Number.isFinite(entry.timestamp) ? entry.timestamp : Date.now(),
    source: entry.source || 'reward',
    icon: entry.icon || '🎁',
    title: String(entry.title || 'Reward').slice(0, 64),
    rewardText: String(entry.rewardText || '').slice(0, 96),
    coins: Math.max(0, Math.floor(Number(entry.coins) || 0)),
    keys: Math.max(0, Math.floor(Number(entry.keys) || 0)),
    xp: Math.max(0, Math.floor(Number(entry.xp) || 0)),
  };
  save.rewardHistory.unshift(normalized);
  if (save.rewardHistory.length > MAX_REWARD_HISTORY) {
    save.rewardHistory.length = MAX_REWARD_HISTORY;
  }
  return true;
}

/**
 * Unlocks a character cosmetic outfit idempotently. Returns true only when newly unlocked.
 */
export function unlockCosmeticOutfit(save, charId, outfitId) {
  if (!save || !charId || !outfitId) return false;
  if (!save.unlockedOutfits || typeof save.unlockedOutfits !== 'object') {
    save.unlockedOutfits = { jake: ['default'] };
  }
  if (!Array.isArray(save.unlockedOutfits[charId])) {
    save.unlockedOutfits[charId] = ['default'];
  }
  if (save.unlockedOutfits[charId].includes(outfitId)) return false;
  save.unlockedOutfits[charId].push(outfitId);
  return true;
}

/**
 * Ensures all progression-specific structures exist safely on a save object.
 */
export function ensureProgressionState(save, todayKey = getTodayDateKey()) {
  if (!save || typeof save !== 'object') return save;

  const xp = Math.max(
    Math.floor(Number(save.playerXp) || 0),
    Math.floor(Number(save.seasonXp) || 0)
  );
  save.playerXp = xp;
  save.seasonXp = xp;

  if (!save.profile || typeof save.profile !== 'object') {
    save.profile = { username: 'Metro Runner', avatarCharId: save.equippedCharacter || 'jake' };
  }
  const cleanName = String(save.profile.username || 'Metro Runner').trim().slice(0, 22);
  save.profile.username = cleanName || 'Metro Runner';
  const validChar = CHARACTERS.some((c) => c.id === save.profile.avatarCharId);
  if (!validChar) save.profile.avatarCharId = save.equippedCharacter || 'jake';

  if (!Array.isArray(save.unlockedAchievements)) save.unlockedAchievements = [];
  if (!Array.isArray(save.claimedLevelRewards)) save.claimedLevelRewards = [];
  if (!Array.isArray(save.appliedXpKeys)) save.appliedXpKeys = [];
  if (!Array.isArray(save.rewardHistory)) save.rewardHistory = [];
  if (!Array.isArray(save.visitedCities) || save.visitedCities.length === 0) {
    save.visitedCities = [save.activeCity || 'mumbai'];
  } else if (save.activeCity && !save.visitedCities.includes(save.activeCity)) {
    save.visitedCities.push(save.activeCity);
  }
  if (!save.charUsage || typeof save.charUsage !== 'object') save.charUsage = {};

  if (!save.stats || typeof save.stats !== 'object') save.stats = {};
  const statDefaults = {
    totalDistance: 0,
    bestDistance: 0,
    lifetimeCoins: 0,
    boardsUsed: 0,
    boxesOpened: 0,
    runsCompleted: 0,
    nearMisses: 0,
    maxNearMissCombo: 0,
    jumps: 0,
    rolls: 0,
    missionsCompleted: 0,
    dailyChallengesCompleted: 0,
    secretRoutesEntered: 0,
  };
  for (const [k, v] of Object.entries(statDefaults)) {
    save.stats[k] = Math.max(0, Math.floor(Number(save.stats[k]) || v));
  }

  if (
    !save.dailyChallenges ||
    save.dailyChallenges.dateKey !== todayKey ||
    !Array.isArray(save.dailyChallenges.items) ||
    save.dailyChallenges.items.length < 4
  ) {
    save.dailyChallenges = generateDailyChallenges(todayKey);
  } else {
    for (const item of save.dailyChallenges.items) {
      item.goal = Math.max(1, Math.floor(Number(item.goal) || 1));
      item.progress = Math.min(item.goal, Math.max(0, Math.floor(Number(item.progress) || 0)));
      item.claimed = Boolean(item.claimed);
      item.completed = Boolean(item.completed || item.progress >= item.goal);
    }
  }

  if (!save.syncMeta || typeof save.syncMeta !== 'object') {
    save.syncMeta = { pendingOps: 0, lastSyncedAt: 0, revision: 0, status: 'offline-saved' };
  }
  return save;
}

/**
 * Adds verified XP, checks level-ups, grants non-duplicate level rewards & milestone cosmetics.
 */
export function applyXpGain(save, amount, source = 'run', dedupKey = null) {
  ensureProgressionState(save);
  const add = Math.max(0, Math.floor(Number(amount) || 0));
  if (add <= 0) {
    const cur = getLevelProgress(save.playerXp);
    return {
      addedXp: 0,
      prevLevel: cur.level,
      nextLevel: cur.level,
      leveledUp: false,
      levelRewards: [],
      unlockedCosmetics: [],
    };
  }
  if (dedupKey) {
    if (save.appliedXpKeys.includes(dedupKey)) {
      const cur = getLevelProgress(save.playerXp);
      return {
        addedXp: 0,
        prevLevel: cur.level,
        nextLevel: cur.level,
        leveledUp: false,
        levelRewards: [],
        unlockedCosmetics: [],
        duplicate: true,
      };
    }
    save.appliedXpKeys.push(dedupKey);
    if (save.appliedXpKeys.length > 200) {
      save.appliedXpKeys = save.appliedXpKeys.slice(-200);
    }
  }

  const before = getLevelProgress(save.playerXp);
  save.playerXp += add;
  save.seasonXp = save.playerXp;
  const after = getLevelProgress(save.playerXp);

  const levelRewards = [];
  const unlockedCosmetics = [];

  for (let lv = before.level + 1; lv <= after.level; lv++) {
    if (save.claimedLevelRewards.includes(lv)) continue;
    save.claimedLevelRewards.push(lv);

    const coins = 100 + Math.min(10, lv) * 50;
    const keys = lv % 2 === 0 || lv >= 5 ? 2 : 1;
    save.totalCoins = (save.totalCoins || 0) + coins;
    save.keys = (save.keys || 0) + keys;

    let cosmeticNote = '';
    const cos = LEVEL_MILESTONE_COSMETICS[lv];
    if (cos && unlockCosmeticOutfit(save, cos.charId, cos.outfitId)) {
      unlockedCosmetics.push(cos);
      cosmeticNote = ` + ${cos.label}`;
    }

    const rwText = `+${coins} Coins, +${keys} Key${keys > 1 ? 's' : ''}${cosmeticNote}`;
    recordRewardHistory(save, {
      dedupKey: `level:${lv}`,
      source: 'level',
      icon: '⬆️',
      title: `Reached Level ${lv}!`,
      rewardText: rwText,
      coins,
      keys,
      xp: 0,
    });
    levelRewards.push({ level: lv, coins, keys, cosmetic: cos || null });
  }

  return {
    addedXp: add,
    prevLevel: before.level,
    nextLevel: after.level,
    leveledUp: after.level > before.level,
    levelRewards,
    unlockedCosmetics,
  };
}

/**
 * Validates and evaluates all achievement conditions, strictly guarding against duplicate grants.
 */
export function evaluateAchievements(save) {
  ensureProgressionState(save);
  const newlyUnlocked = [];
  let totalLevelResult = null;

  for (const ach of ACHIEVEMENTS_CATALOG) {
    if (save.unlockedAchievements.includes(ach.id)) continue;
    const val = Math.max(0, Math.floor(Number(ach.metric(save)) || 0));
    if (val < ach.goal) continue;

    // Verified condition met for the first time
    save.unlockedAchievements.push(ach.id);
    save.totalCoins = (save.totalCoins || 0) + (ach.rewardCoins || 0);
    save.keys = (save.keys || 0) + (ach.rewardKeys || 0);

    let cosmeticUnlocked = null;
    if (ach.rewardCosmetic) {
      const { charId, outfitId, label } = ach.rewardCosmetic;
      if (unlockCosmeticOutfit(save, charId, outfitId)) {
        cosmeticUnlocked = ach.rewardCosmetic;
      } else {
        cosmeticUnlocked = { ...ach.rewardCosmetic, alreadyOwned: true, label };
      }
    }

    const parts = [];
    if (ach.rewardCoins) parts.push(`+${ach.rewardCoins} 🪙`);
    if (ach.rewardKeys) parts.push(`+${ach.rewardKeys} 🔑`);
    if (ach.rewardXp) parts.push(`+${ach.rewardXp} XP`);
    if (cosmeticUnlocked && !cosmeticUnlocked.alreadyOwned) parts.push(`+ ${cosmeticUnlocked.label}`);

    recordRewardHistory(save, {
      dedupKey: `ach:${ach.id}`,
      source: 'achievement',
      icon: ach.icon,
      title: `Achievement: ${ach.name}`,
      rewardText: parts.join(' · '),
      coins: ach.rewardCoins || 0,
      keys: ach.rewardKeys || 0,
      xp: ach.rewardXp || 0,
    });

    if (ach.rewardXp > 0) {
      const lvRes = applyXpGain(save, ach.rewardXp, 'achievement', `ach-xp:${ach.id}`);
      if (lvRes.leveledUp) {
        totalLevelResult = lvRes;
      }
    }

    newlyUnlocked.push({
      ...ach,
      rewardText: parts.join(' · '),
      cosmeticUnlocked,
    });
  }

  return { newlyUnlocked, levelResult: totalLevelResult };
}

/**
 * Advances daily challenge progress by `amount` for matching type (`coins`, `distance`, `missions`, `nearmiss`).
 */
export function advanceDailyChallenge(save, type, amount = 1, todayKey = getTodayDateKey()) {
  ensureProgressionState(save, todayKey);
  const delta = Math.max(0, Math.floor(Number(amount) || 0));
  if (delta <= 0) return null;

  const item = save.dailyChallenges.items.find((c) => c.type === type || c.id === type);
  if (!item || item.claimed || item.completed) return null;

  const prevDone = item.completed;
  item.progress = Math.min(item.goal, item.progress + delta);
  if (item.progress >= item.goal) {
    item.completed = true;
  }
  return !prevDone && item.completed ? item : null;
}

/**
 * Idempotently claims a completed daily challenge reward; prevents duplicate claims.
 */
export function claimDailyChallenge(save, challengeId, todayKey = getTodayDateKey()) {
  ensureProgressionState(save, todayKey);
  const item = save.dailyChallenges.items.find((c) => c.id === challengeId || c.type === challengeId);
  if (!item) return { ok: false, reason: 'not_found' };
  if (item.claimed) return { ok: false, reason: 'already_claimed' };
  if (item.progress < item.goal) return { ok: false, reason: 'incomplete' };

  item.completed = true;
  item.claimed = true;
  save.stats.dailyChallengesCompleted = (save.stats.dailyChallengesCompleted || 0) + 1;
  save.totalCoins = (save.totalCoins || 0) + item.rewardCoins;
  save.keys = (save.keys || 0) + item.rewardKeys;

  const dedupKey = `daily:${save.dailyChallenges.dateKey}:${item.id}`;
  recordRewardHistory(save, {
    dedupKey,
    source: 'daily',
    icon: item.icon,
    title: `${item.title} Cleared!`,
    rewardText: `+${item.rewardCoins} 🪙 · +${item.rewardKeys} 🔑 · +${item.rewardXp} XP`,
    coins: item.rewardCoins,
    keys: item.rewardKeys,
    xp: item.rewardXp,
  });

  const levelResult = applyXpGain(save, item.rewardXp, 'daily', `daily-xp:${dedupKey}`);
  const achResult = evaluateAchievements(save);

  return {
    ok: true,
    challenge: item,
    levelResult,
    achievements: achResult.newlyUnlocked,
  };
}

/**
 * Computes comprehensive player profile statistics and favorite runner.
 */
export function getPlayerProfileSummary(save) {
  ensureProgressionState(save);
  const lp = getLevelProgress(save.playerXp);

  let favoriteCharacterId = save.equippedCharacter || 'jake';
  let topUsage = -1;
  for (const [charId, count] of Object.entries(save.charUsage || {})) {
    const n = Number(count) || 0;
    if (n > topUsage) {
      topUsage = n;
      favoriteCharacterId = charId;
    }
  }

  return {
    username: save.profile.username,
    avatarCharId: save.profile.avatarCharId || save.equippedCharacter || 'jake',
    levelProgress: lp,
    totalDistance: save.stats.totalDistance || 0,
    bestDistance: save.stats.bestDistance || 0,
    totalRuns: save.stats.runsCompleted || 0,
    highestScore: save.highScore || 0,
    lifetimeCoins: save.stats.lifetimeCoins || 0,
    nearMisses: save.stats.nearMisses || 0,
    maxNearMissCombo: save.stats.maxNearMissCombo || 0,
    missionsCompleted: save.stats.missionsCompleted || 0,
    dailyChallengesCompleted: save.stats.dailyChallengesCompleted || 0,
    secretRoutesEntered: save.stats.secretRoutesEntered || 0,
    visitedCitiesCount: (save.visitedCities || []).length,
    unlockedAchievementsCount: save.unlockedAchievements.length,
    totalAchievementsCount: ACHIEVEMENTS_CATALOG.length,
    favoriteCharacterId,
  };
}
