import {
  BOARDS,
  CHARACTERS,
  RUN_MODES,
  WORLD_TOUR_CITIES,
  generateDailyEvents,
  generateMissionSet,
  generateWeeklyMissions,
  getTodayDateKey,
  getWeekStartKey,
} from '../catalog.js';
import {
  normalizeCityId,
  VALID_TIME_MODES,
  VALID_WEATHER_MODES,
} from '../env/environmentConfigs.js';
import {
  MAX_REWARD_HISTORY,
  ensureProgressionState,
} from '../progression/progressionEngine.js';

export const STORAGE_KEY = 'metro-dash-3d-save-v2';
export const LEGACY_KEY = 'metro-dash-3d-save-v1';

/**
 * Escapes arbitrary strings before HTML interpolation to prevent DOM XSS.
 * @param {unknown} value
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function createDefaultSave() {
  const todayKey = getTodayDateKey();
  const weekKey = getWeekStartKey();
  return {
    highScore: 0,
    totalCoins: 1200,
    keys: 12,
    hoverboards: 4,
    headstarts: 1,
    scoreBoosters: 1,
    baseMultiplier: 1,
    missionTier: 1,
    missions: generateMissionSet(1),
    weeklyWeekKey: weekKey,
    weeklyMissions: generateWeeklyMissions(weekKey),
    upgrades: {
      magnet: 1,
      jetpack: 1,
      sneakers: 1,
      multiplier: 1,
    },
    ownedBoards: ['starboard'],
    equippedBoard: 'starboard',
    unlockedBoardPowers: {},
    ownedCharacters: ['jake'],
    equippedCharacter: 'jake',
    characterTokens: {},
    unlockedOutfits: { jake: ['default'] },
    equippedOutfits: { jake: 'default' },
    unlockedStickers: [],
    unlockedAchievements: [],
    claimedLevelRewards: [],
    appliedXpKeys: [],
    claimedAlbums: [],
    claimedSeasonTiers: [],
    claimedCommunity: [],
    playerXp: 0,
    seasonXp: 0,
    profile: {
      username: 'Metro Runner',
      avatarCharId: 'jake',
    },
    visitedCities: ['mumbai'],
    charUsage: {},
    rewardHistory: [],
    dailyChallenges: null,
    syncMeta: {
      pendingOps: 0,
      lastSyncedAt: 0,
      revision: 0,
      status: 'offline-saved',
    },
    activeCity: 'mumbai',
    weatherMode: 'auto',
    timeMode: 'auto',
    activeRunMode: 'classic',
    modeBestScores: {},
    stats: {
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
    },
    claimedEvents: [],
    daily: generateDailyEvents(todayKey),
    lastDailyClaimAt: 0,
    welcomeBonusClaimed: false,
    ghostEnabled: false,
    ghostOptIn: false,
    reducedScreenFx: false,
    leftHandedHud: false,
    graphicsQuality: 'auto',
    showFpsCounter: false,
    swipeSensitivity: 'normal',
    language: 'en',
    muted: false,
    musicMuted: false,
    sfxMuted: false,
    musicVolume: 0.65,
    sfxVolume: 0.85,
  };
}

function sanitizeIdArray(arr, validSet, fallback = []) {
  if (!Array.isArray(arr)) return [...fallback];
  const filtered = arr.filter((v) => typeof v === 'string' && validSet.has(v));
  return filtered.length ? [...new Set(filtered)] : [...fallback];
}

function sanitizeMissions(rawMissions, tier) {
  const fresh = generateMissionSet(tier);
  if (!Array.isArray(rawMissions) || rawMissions.length !== 3) return fresh;
  return rawMissions.map((m, idx) => {
    const def = fresh[idx];
    if (!m || typeof m !== 'object') return def;
    const target = Math.max(1, Number(m.target) || def.target);
    const progress = Math.min(target, Math.max(0, Number(m.progress) || 0));
    return {
      id: typeof m.id === 'string' ? m.id.slice(0, 32) : def.id,
      label: typeof m.label === 'string' ? m.label.slice(0, 80) : def.label,
      target,
      progress,
      completed: Boolean(m.completed || progress >= target),
    };
  });
}

function sanitizeWeeklyMissions(rawWeekly, rawWeekKey, currentWeekKey) {
  const fresh = generateWeeklyMissions(currentWeekKey);
  if (rawWeekKey !== currentWeekKey || !Array.isArray(rawWeekly) || rawWeekly.length !== 3) {
    return fresh;
  }
  return rawWeekly.map((m, idx) => {
    const def = fresh[idx];
    if (!m || typeof m !== 'object') return def;
    const progress = Math.min(def.target, Math.max(0, Number(m.progress) || 0));
    const completed = Boolean(m.completed || progress >= def.target);
    return {
      ...def,
      progress,
      completed,
      claimed: Boolean(completed && m.claimed),
    };
  });
}

function sanitizeDailyState(rawDaily, todayKey) {
  const baseDaily = generateDailyEvents(todayKey);
  if (!rawDaily || typeof rawDaily !== 'object' || rawDaily.dateKey !== todayKey) {
    return baseDaily;
  }
  const safeWord =
    typeof rawDaily.wordHunt?.word === 'string' && /^[A-Z]{3,8}$/.test(rawDaily.wordHunt.word)
      ? rawDaily.wordHunt.word
      : baseDaily.wordHunt.word;
  const wordLen = safeWord.length;
  const collected = Array.isArray(rawDaily.wordHunt?.collected)
    ? Array.from({ length: wordLen }, (_, i) => Boolean(rawDaily.wordHunt.collected[i]))
    : Array.from({ length: wordLen }, () => false);

  return {
    dateKey: todayKey,
    wordHunt: {
      word: safeWord,
      collected,
      claimed: Boolean(rawDaily.wordHunt?.claimed),
      streak: Math.max(0, Number(rawDaily.wordHunt?.streak) || 0),
      rewardCoins: Math.max(0, Number(rawDaily.wordHunt?.rewardCoins) || baseDaily.wordHunt.rewardCoins),
      rewardKeys: Math.max(0, Number(rawDaily.wordHunt?.rewardKeys) || baseDaily.wordHunt.rewardKeys),
    },
    dailyDistance: {
      ...baseDaily.dailyDistance,
      progress: Math.min(
        baseDaily.dailyDistance.goal,
        Math.max(0, Number(rawDaily.dailyDistance?.progress) || 0)
      ),
      claimed: Boolean(rawDaily.dailyDistance?.claimed),
    },
    boardChallenge: {
      ...baseDaily.boardChallenge,
      progress: Math.min(
        baseDaily.boardChallenge.goal,
        Math.max(0, Number(rawDaily.boardChallenge?.progress) || 0)
      ),
      claimed: Boolean(rawDaily.boardChallenge?.claimed),
    },
  };
}

/**
 * Validates and normalizes parsed save JSON from localStorage or Save Backup import.
 * Eliminates prototype pollution and unsafe strings prior to rendering.
 * @param {unknown} rawObj
 */
export function sanitizeSaveData(rawObj) {
  const base = createDefaultSave();
  if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) return base;
  const p = /** @type {Record<string, any>} */ (rawObj);

  const validBoardIds = new Set(BOARDS.map((b) => b.id));
  const validCharIds = new Set(CHARACTERS.map((c) => c.id));
  const validCityIds = new Set(WORLD_TOUR_CITIES.map((c) => c.id));
  const validModeIds = new Set(RUN_MODES.map((m) => m.id));

  const ownedBoards = sanitizeIdArray(p.ownedBoards, validBoardIds, ['starboard']);
  const ownedCharacters = sanitizeIdArray(p.ownedCharacters, validCharIds, ['jake']);
  const missionTier = Math.max(1, Math.floor(Number(p.missionTier) || 1));

  const unlockedBoardPowers = {};
  if (p.unlockedBoardPowers && typeof p.unlockedBoardPowers === 'object') {
    for (const [bId, arr] of Object.entries(p.unlockedBoardPowers)) {
      if (validBoardIds.has(bId) && Array.isArray(arr)) {
        unlockedBoardPowers[bId] = arr.filter((x) => typeof x === 'string').slice(0, 8);
      }
    }
  }

  const characterTokens = {};
  if (p.characterTokens && typeof p.characterTokens === 'object') {
    for (const [cId, n] of Object.entries(p.characterTokens)) {
      if (validCharIds.has(cId)) characterTokens[cId] = Math.max(0, Math.floor(Number(n) || 0));
    }
  }

  const unlockedOutfits = { jake: ['default'] };
  if (p.unlockedOutfits && typeof p.unlockedOutfits === 'object') {
    for (const [cId, arr] of Object.entries(p.unlockedOutfits)) {
      if (validCharIds.has(cId) && Array.isArray(arr)) {
        unlockedOutfits[cId] = [...new Set(arr.filter((x) => typeof x === 'string'))];
      }
    }
  }

  const equippedOutfits = { jake: 'default' };
  if (p.equippedOutfits && typeof p.equippedOutfits === 'object') {
    for (const [cId, oId] of Object.entries(p.equippedOutfits)) {
      if (validCharIds.has(cId) && typeof oId === 'string') {
        equippedOutfits[cId] = oId.slice(0, 40);
      }
    }
  }

  const modeBestScores = {};
  if (p.modeBestScores && typeof p.modeBestScores === 'object') {
    for (const [mId, val] of Object.entries(p.modeBestScores)) {
      if (validModeIds.has(mId)) modeBestScores[mId] = Math.max(0, Math.floor(Number(val) || 0));
    }
  }

  const quality = ['auto', 'high', 'balanced', 'performance'].includes(p.graphicsQuality)
    ? p.graphicsQuality
    : 'auto';
  const lang = ['en', 'hi', 'es'].includes(p.language) ? p.language : 'en';
  const swipeSensitivity = ['fast', 'normal', 'relaxed'].includes(p.swipeSensitivity)
    ? p.swipeSensitivity
    : 'normal';
  const currentWeekKey = getWeekStartKey();

  const rawResult = {
    ...base,
    highScore: Math.max(0, Math.floor(Number(p.highScore) || 0)),
    totalCoins: Math.max(0, Math.floor(Number(p.totalCoins ?? base.totalCoins) || 0)),
    keys: Math.max(0, Math.floor(Number(p.keys ?? base.keys) || 0)),
    hoverboards: Math.max(0, Math.floor(Number(p.hoverboards ?? base.hoverboards) || 0)),
    headstarts: Math.max(0, Math.floor(Number(p.headstarts ?? base.headstarts) || 0)),
    scoreBoosters: Math.max(0, Math.floor(Number(p.scoreBoosters ?? base.scoreBoosters) || 0)),
    baseMultiplier: Math.min(30, Math.max(1, Math.floor(Number(p.baseMultiplier) || 1))),
    missionTier,
    missions: sanitizeMissions(p.missions, missionTier),
    weeklyWeekKey: currentWeekKey,
    weeklyMissions: sanitizeWeeklyMissions(p.weeklyMissions, p.weeklyWeekKey, currentWeekKey),
    upgrades: {
      magnet: Math.min(5, Math.max(1, Math.floor(Number(p.upgrades?.magnet) || 1))),
      jetpack: Math.min(5, Math.max(1, Math.floor(Number(p.upgrades?.jetpack) || 1))),
      sneakers: Math.min(5, Math.max(1, Math.floor(Number(p.upgrades?.sneakers) || 1))),
      multiplier: Math.min(5, Math.max(1, Math.floor(Number(p.upgrades?.multiplier) || 1))),
    },
    ownedBoards,
    equippedBoard: ownedBoards.includes(p.equippedBoard) ? p.equippedBoard : ownedBoards[0],
    unlockedBoardPowers,
    ownedCharacters,
    equippedCharacter: ownedCharacters.includes(p.equippedCharacter)
      ? p.equippedCharacter
      : ownedCharacters[0],
    characterTokens,
    unlockedOutfits,
    equippedOutfits,
    unlockedStickers: Array.isArray(p.unlockedStickers)
      ? [...new Set(p.unlockedStickers.filter((x) => typeof x === 'string'))]
      : [],
    unlockedAchievements: Array.isArray(p.unlockedAchievements)
      ? [...new Set(p.unlockedAchievements.filter((x) => typeof x === 'string'))]
      : [],
    claimedLevelRewards: Array.isArray(p.claimedLevelRewards)
      ? [...new Set(p.claimedLevelRewards.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n >= 2))]
      : [],
    appliedXpKeys: Array.isArray(p.appliedXpKeys)
      ? [...new Set(p.appliedXpKeys.filter((x) => typeof x === 'string'))].slice(-200)
      : [],
    claimedAlbums: Array.isArray(p.claimedAlbums)
      ? [...new Set(p.claimedAlbums.filter((x) => typeof x === 'string'))]
      : [],
    claimedSeasonTiers: Array.isArray(p.claimedSeasonTiers)
      ? [...new Set(p.claimedSeasonTiers.map((n) => Number(n)).filter(Number.isFinite))]
      : [],
    claimedCommunity: Array.isArray(p.claimedCommunity)
      ? [...new Set(p.claimedCommunity.filter((x) => typeof x === 'string'))]
      : [],
    playerXp: Math.max(0, Math.floor(Number(p.playerXp ?? p.seasonXp) || 0)),
    seasonXp: Math.max(0, Math.floor(Number(p.playerXp ?? p.seasonXp) || 0)),
    profile: {
      username: String(p.profile?.username || base.profile.username).trim().slice(0, 22) || 'Metro Runner',
      avatarCharId: validCharIds.has(p.profile?.avatarCharId)
        ? p.profile.avatarCharId
        : ownedCharacters.includes(p.equippedCharacter)
          ? p.equippedCharacter
          : ownedCharacters[0],
    },
    visitedCities: Array.isArray(p.visitedCities)
      ? [...new Set(p.visitedCities.map((c) => normalizeCityId(c)))]
      : [normalizeCityId(p.activeCity)],
    charUsage:
      p.charUsage && typeof p.charUsage === 'object'
        ? Object.fromEntries(
            Object.entries(p.charUsage)
              .filter(([cId]) => validCharIds.has(cId))
              .map(([cId, count]) => [cId, Math.max(0, Math.floor(Number(count) || 0))])
          )
        : {},
    rewardHistory: Array.isArray(p.rewardHistory)
      ? p.rewardHistory
          .filter((r) => r && typeof r === 'object')
          .slice(0, MAX_REWARD_HISTORY)
      : [],
    dailyChallenges: p.dailyChallenges && typeof p.dailyChallenges === 'object' ? p.dailyChallenges : null,
    syncMeta:
      p.syncMeta && typeof p.syncMeta === 'object'
        ? {
            pendingOps: Math.max(0, Math.floor(Number(p.syncMeta.pendingOps) || 0)),
            lastSyncedAt: Math.max(0, Math.floor(Number(p.syncMeta.lastSyncedAt) || 0)),
            revision: Math.max(0, Math.floor(Number(p.syncMeta.revision) || 0)),
            status: typeof p.syncMeta.status === 'string' ? p.syncMeta.status.slice(0, 32) : 'offline-saved',
          }
        : { pendingOps: 0, lastSyncedAt: 0, revision: 0, status: 'offline-saved' },
    activeCity: normalizeCityId(p.activeCity),
    weatherMode: VALID_WEATHER_MODES.includes(p.weatherMode) ? p.weatherMode : 'auto',
    timeMode: VALID_TIME_MODES.includes(p.timeMode) ? p.timeMode : 'auto',
    activeRunMode: validModeIds.has(p.activeRunMode) ? p.activeRunMode : 'classic',
    modeBestScores,
    stats: {
      totalDistance: Math.max(0, Number(p.stats?.totalDistance) || 0),
      bestDistance: Math.max(0, Number(p.stats?.bestDistance) || 0),
      lifetimeCoins: Math.max(0, Math.floor(Number(p.stats?.lifetimeCoins) || 0)),
      boardsUsed: Math.max(0, Math.floor(Number(p.stats?.boardsUsed) || 0)),
      boxesOpened: Math.max(0, Math.floor(Number(p.stats?.boxesOpened) || 0)),
      runsCompleted: Math.max(0, Math.floor(Number(p.stats?.runsCompleted) || 0)),
      nearMisses: Math.max(0, Math.floor(Number(p.stats?.nearMisses) || 0)),
      maxNearMissCombo: Math.max(0, Math.floor(Number(p.stats?.maxNearMissCombo) || 0)),
      jumps: Math.max(0, Math.floor(Number(p.stats?.jumps) || 0)),
      rolls: Math.max(0, Math.floor(Number(p.stats?.rolls) || 0)),
      missionsCompleted: Math.max(0, Math.floor(Number(p.stats?.missionsCompleted) || 0)),
      dailyChallengesCompleted: Math.max(0, Math.floor(Number(p.stats?.dailyChallengesCompleted) || 0)),
      secretRoutesEntered: Math.max(0, Math.floor(Number(p.stats?.secretRoutesEntered) || 0)),
    },
    claimedEvents: Array.isArray(p.claimedEvents)
      ? [...new Set(p.claimedEvents.filter((x) => typeof x === 'string'))]
      : [],
    daily: sanitizeDailyState(p.daily, getTodayDateKey()),
    lastDailyClaimAt: Math.max(0, Number(p.lastDailyClaimAt) || 0),
    welcomeBonusClaimed: Boolean(p.welcomeBonusClaimed),
    ghostOptIn: Boolean(p.ghostOptIn),
    ghostEnabled: Boolean(p.ghostOptIn && p.ghostEnabled),
    reducedScreenFx: Boolean(p.reducedScreenFx),
    leftHandedHud: Boolean(p.leftHandedHud),
    graphicsQuality: quality,
    showFpsCounter: Boolean(p.showFpsCounter),
    swipeSensitivity,
    language: lang,
    muted: Boolean(p.muted),
    musicMuted: Boolean(p.musicMuted),
    sfxMuted: Boolean(p.sfxMuted),
    musicVolume:
      p.musicVolume !== undefined && Number.isFinite(Number(p.musicVolume))
        ? Math.max(0, Math.min(1, Number(p.musicVolume)))
        : 0.65,
    sfxVolume:
      p.sfxVolume !== undefined && Number.isFinite(Number(p.sfxVolume))
        ? Math.max(0, Math.min(1, Number(p.sfxVolume)))
        : 0.85,
  };
  return ensureProgressionState(rawResult, getTodayDateKey());
}

export function loadSaveFromStorage() {
  const base = ensureProgressionState(createDefaultSave(), getTodayDateKey());
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_KEY);
    if (!raw) return base;
    return sanitizeSaveData(JSON.parse(raw));
  } catch {
    return base;
  }
}

export function persistSaveToStorage(save) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(save));
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}
