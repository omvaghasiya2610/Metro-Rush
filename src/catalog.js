/**
 * Product catalog for Hoverboards, Board Abilities, Characters, Missions, Events, and Shop bundles.
 */

import { CITY_ENVIRONMENTS } from './env/environmentConfigs.js';

export const BOARD_ABILITIES = {
  superJump: {
    id: 'superJump',
    name: 'Super Jump',
    icon: '🦘',
    desc: 'High leap clears trains while boarding.',
  },
  doubleJump: {
    id: 'doubleJump',
    name: 'Double Jump',
    icon: '⏫',
    desc: 'Tap Jump again mid-air while on this board.',
  },
  smoothDrift: {
    id: 'smoothDrift',
    name: 'Smooth Drift',
    icon: '🪽',
    desc: 'Gentle slow glide descent in mid-air.',
  },
  speedUp: {
    id: 'speedUp',
    name: 'Speed Up',
    icon: '⚡',
    desc: '+22% speed & bonus score rate while riding.',
  },
  zapSideways: {
    id: 'zapSideways',
    name: 'Zap Sideways',
    icon: '💨',
    desc: 'Ultra-fast snap lane switching.',
  },
  stayLow: {
    id: 'stayLow',
    name: 'Stay Low',
    icon: '⬇️',
    desc: 'Automatically ducks under high barriers.',
  },
  coinMagnet: {
    id: 'coinMagnet',
    name: 'Board Magnet',
    icon: '🧲',
    desc: 'Pulls nearby coins across adjacent lanes.',
  },
  railGrind: {
    id: 'railGrind',
    name: 'Rail Sparks',
    icon: '✨',
    desc: '+40% bonus score & turbo sparks while grinding.',
  },
};

export const BOARDS = [
  {
    id: 'starboard',
    name: 'Starboard',
    priceCoins: 0,
    priceKeys: 0,
    freeDefault: true,
    shape: 'surf',
    deckColor: '#4cc936',
    trimColor: '#ffd100',
    accentColor: '#1d4ed8',
    trailColor: '#80ed99',
    badge: 'STAR',
    abilities: [
      { id: 'superJump', keyCost: 15 },
      { id: 'coinMagnet', keyCost: 25 },
      { id: 'railGrind', keyCost: 30 },
    ],
  },
  {
    id: 'hoverboard',
    name: 'Hoverboard',
    priceCoins: 500,
    priceKeys: 0,
    shape: 'surf',
    deckColor: '#1e293b',
    trimColor: '#00f5d4',
    accentColor: '#00bbf9',
    trailColor: '#00f5d4',
    badge: 'NEON',
    abilities: [
      { id: 'doubleJump', keyCost: 15 },
      { id: 'smoothDrift', keyCost: 20 },
      { id: 'railGrind', keyCost: 28 },
    ],
  },
  {
    id: 'freestyler',
    name: 'Freestyler',
    priceCoins: 2400,
    priceKeys: 0,
    shape: 'twin',
    deckColor: '#0ea5e9',
    trimColor: '#f472b6',
    accentColor: '#fde047',
    trailColor: '#38bdf8',
    badge: 'PARK',
    abilities: [
      { id: 'doubleJump', keyCost: 18 },
      { id: 'smoothDrift', keyCost: 20 },
      { id: 'railGrind', keyCost: 26 },
    ],
  },
  {
    id: 'bouncer',
    name: 'Bouncer',
    priceCoins: 3200,
    priceKeys: 0,
    shape: 'wing',
    deckColor: '#7c3aed',
    trimColor: '#facc15',
    accentColor: '#ec4899',
    trailColor: '#c084fc',
    badge: 'JUMP',
    abilities: [
      { id: 'superJump', keyCost: 18 },
      { id: 'speedUp', keyCost: 22 },
    ],
  },
  {
    id: 'pinksurf',
    name: 'Pink Surf',
    priceCoins: 2800,
    priceKeys: 0,
    shape: 'cruiser',
    deckColor: '#fb7185',
    trimColor: '#fef08a',
    accentColor: '#38bdf8',
    trailColor: '#fda4af',
    badge: 'CHILL',
    abilities: [
      { id: 'smoothDrift', keyCost: 15 },
      { id: 'stayLow', keyCost: 20 },
    ],
  },
  {
    id: 'hotrod',
    name: 'Hot Rod',
    priceCoins: 4500,
    priceKeys: 0,
    shape: 'rocket',
    deckColor: '#dc2626',
    trimColor: '#fb923c',
    accentColor: '#fef08a',
    trailColor: '#fb923c',
    badge: 'TURBO',
    abilities: [
      { id: 'speedUp', keyCost: 20 },
      { id: 'zapSideways', keyCost: 25 },
    ],
  },
  {
    id: 'tigershark',
    name: 'Tiger Shark',
    priceCoins: 5200,
    priceKeys: 0,
    shape: 'wing',
    deckColor: '#f97316',
    trimColor: '#111827',
    accentColor: '#facc15',
    trailColor: '#fbbf24',
    badge: 'SHARK',
    abilities: [
      { id: 'zapSideways', keyCost: 20 },
      { id: 'speedUp', keyCost: 22 },
    ],
  },
  {
    id: 'monster',
    name: 'Monster',
    priceCoins: 6500,
    priceKeys: 0,
    shape: 'cruiser',
    deckColor: '#15803d',
    trimColor: '#a3e635',
    accentColor: '#111827',
    trailColor: '#a3e635',
    badge: 'BEAST',
    abilities: [
      { id: 'speedUp', keyCost: 22 },
      { id: 'superJump', keyCost: 25 },
    ],
  },
  {
    id: 'skullfire',
    name: 'Skull Fire',
    priceCoins: 0,
    priceKeys: 35,
    shape: 'flame',
    deckColor: '#18181b',
    trimColor: '#ff4d6d',
    accentColor: '#ff9f1c',
    trailColor: '#ff4d6d',
    badge: 'RARE',
    abilities: [
      { id: 'doubleJump', keyCost: 24 },
      { id: 'speedUp', keyCost: 26 },
    ],
  },
  {
    id: 'luminary',
    name: 'Luminary X',
    priceCoins: 11000,
    priceKeys: 0,
    shape: 'rocket',
    deckColor: '#eab308',
    trimColor: '#ffffff',
    accentColor: '#38bdf8',
    trailColor: '#fde047',
    badge: 'VIP',
    abilities: [
      { id: 'superJump', keyCost: 25 },
      { id: 'zapSideways', keyCost: 28 },
      { id: 'railGrind', keyCost: 30 },
    ],
  },
];

export const CHARACTERS = [
  {
    id: 'jake',
    name: 'Jake',
    tagline: 'Classic spray-can street surfer',
    priceCoins: 0,
    priceKeys: 0,
    tokenCost: 0,
    tokenIcon: '🧢',
    freeDefault: true,
    idleStyle: 'hero',
    jacketColor: '#ff3b5c',
    trimColor: '#1b263b',
    pantsColor: '#264653',
    skinColor: '#ffc69e',
    hairColor: '#2b1e16',
    hatStyle: 'cap',
    hatColor: '#00b4d8',
    hatAccent: '#ffbe0b',
    shoeColor: '#ffffff',
    shoeAccent: '#00d2ff',
    outfits: [
      { id: 'default', name: 'Original', freeDefault: true },
      {
        id: 'dark_street',
        name: 'Dark Rush',
        priceKeys: 10,
        idleStyle: 'cool',
        jacketColor: '#1e293b',
        trimColor: '#00f5d4',
        hatColor: '#0284c7',
        hatAccent: '#00f5d4',
        shoeAccent: '#00f5d4',
      },
      {
        id: 'star_gold',
        name: 'Golden Legend',
        priceKeys: 18,
        idleStyle: 'royal',
        jacketColor: '#eab308',
        trimColor: '#0f172a',
        hatColor: '#dc2626',
        hatAccent: '#fde047',
        shoeAccent: '#fde047',
      },
    ],
  },
  {
    id: 'tricky',
    name: 'Tricky',
    tagline: 'Brainy perfectionist in yellow flannel',
    priceCoins: 1500,
    priceKeys: 0,
    tokenCost: 10,
    tokenIcon: '🍀',
    idleStyle: 'groove',
    jacketColor: '#facc15',
    trimColor: '#ea580c',
    pantsColor: '#78716c',
    skinColor: '#d99b72',
    hairColor: '#4a2c1d',
    hatStyle: 'beanie',
    hatColor: '#16a34a',
    hatAccent: '#fde047',
    shoeColor: '#f8fafc',
    shoeAccent: '#22c55e',
    outfits: [
      { id: 'default', name: 'Original', freeDefault: true },
      {
        id: 'camo_mint',
        name: 'Heart Mint',
        priceKeys: 12,
        idleStyle: 'hero',
        jacketColor: '#38bdf8',
        trimColor: '#ec4899',
        hatColor: '#ec4899',
        hatAccent: '#ffffff',
        shoeAccent: '#ec4899',
      },
    ],
  },
  {
    id: 'fresh',
    name: 'Fresh',
    tagline: 'Boombox beats & high-top style',
    priceCoins: 3000,
    priceKeys: 0,
    tokenCost: 16,
    tokenIcon: '📻',
    idleStyle: 'groove',
    jacketColor: '#10b981',
    trimColor: '#7c3aed',
    pantsColor: '#1e293b',
    skinColor: '#8d5524',
    hairColor: '#111827',
    hatStyle: 'visor',
    hatColor: '#a855f7',
    hatAccent: '#00f5d4',
    shoeColor: '#f8fafc',
    shoeAccent: '#ec4899',
    outfits: [
      { id: 'default', name: 'Original', freeDefault: true },
      {
        id: 'sport_gold',
        name: 'Funk Retro',
        priceKeys: 14,
        idleStyle: 'groove',
        jacketColor: '#f97316',
        trimColor: '#facc15',
        hatColor: '#0ea5e9',
        hatAccent: '#fde047',
        shoeAccent: '#f97316',
      },
    ],
  },
  {
    id: 'spike',
    name: 'Spike',
    tagline: 'Punk rock rebel with electric mohawk',
    priceCoins: 4500,
    priceKeys: 0,
    tokenCost: 22,
    tokenIcon: '🎸',
    idleStyle: 'cool',
    jacketColor: '#1f2937',
    trimColor: '#ec4899',
    pantsColor: '#374151',
    skinColor: '#f7cbb2',
    hairColor: '#f43f5e',
    hatStyle: 'mohawk',
    hatColor: '#ec4899',
    hatAccent: '#facc15',
    shoeColor: '#111827',
    shoeAccent: '#ec4899',
    outfits: [
      { id: 'default', name: 'Original', freeDefault: true },
      {
        id: 'neon_punk',
        name: 'Volt Punk',
        priceKeys: 15,
        idleStyle: 'cool',
        jacketColor: '#4c1d95',
        trimColor: '#38bdf8',
        hatColor: '#00f5d4',
        hatAccent: '#facc15',
        shoeAccent: '#00f5d4',
      },
    ],
  },
  {
    id: 'yutani',
    name: 'Yutani',
    tagline: 'Tech-genius explorer with cyber goggles',
    priceCoins: 0,
    priceKeys: 25,
    tokenCost: 24,
    tokenIcon: '🛸',
    idleStyle: 'cool',
    jacketColor: '#0f766e',
    trimColor: '#22d3ee',
    pantsColor: '#164e63',
    skinColor: '#f3cfb6',
    hairColor: '#312e81',
    hatStyle: 'goggles',
    hatColor: '#06b6d4',
    hatAccent: '#67e8f9',
    shoeColor: '#e2e8f0',
    shoeAccent: '#06b6d4',
    outfits: [
      { id: 'default', name: 'Original', freeDefault: true },
      {
        id: 'gadget_red',
        name: 'Gadget Rouge',
        priceKeys: 16,
        idleStyle: 'hero',
        jacketColor: '#991b1b',
        trimColor: '#fbbf24',
        hatColor: '#f59e0b',
        hatAccent: '#fef08a',
        shoeAccent: '#fbbf24',
      },
    ],
  },
  {
    id: 'king',
    name: 'King',
    tagline: 'Royal metro legend wearing the crown',
    priceCoins: 9500,
    priceKeys: 0,
    tokenCost: 30,
    tokenIcon: '👑',
    idleStyle: 'royal',
    jacketColor: '#b91c1c',
    trimColor: '#facc15',
    pantsColor: '#1e1b4b',
    skinColor: '#eab696',
    hairColor: '#1c1917',
    hatStyle: 'crown',
    hatColor: '#facc15',
    hatAccent: '#38bdf8',
    shoeColor: '#ffffff',
    shoeAccent: '#facc15',
    outfits: [
      { id: 'default', name: 'Original', freeDefault: true },
      {
        id: 'royal_cyan',
        name: 'Frost Emperor',
        priceKeys: 20,
        idleStyle: 'royal',
        jacketColor: '#1d4ed8',
        trimColor: '#00f5d4',
        hatColor: '#38bdf8',
        hatAccent: '#ffffff',
        shoeAccent: '#00f5d4',
      },
    ],
  },
];

/**
 * Resolves a character paired with an optional unlocked outfit colorway.
 * @param {typeof CHARACTERS[number]} charCfg
 * @param {string} [outfitId]
 */
export function resolveCharacterAppearance(charCfg, outfitId = 'default') {
  if (!charCfg) return CHARACTERS[0];
  const outfit = charCfg.outfits?.find((o) => o.id === outfitId);
  if (!outfit || outfit.id === 'default') return charCfg;
  return { ...charCfg, ...outfit, id: charCfg.id, name: charCfg.name };
}

export const MISSION_TEMPLATES = [
  { id: 'coins', title: 'Collect {target} Coins', targets: [40, 80, 140, 220, 320] },
  { id: 'distance', title: 'Run {target}m in Runs', targets: [350, 700, 1200, 2000, 3000] },
  { id: 'jumps', title: 'Jump {target} Times', targets: [12, 22, 35, 50, 70] },
  { id: 'rolls', title: 'Roll {target} Times', targets: [8, 16, 25, 38, 55] },
  { id: 'boards', title: 'Use {target} Hoverboard(s)', targets: [1, 2, 3, 4, 6] },
  { id: 'powerups', title: 'Pick up {target} Power-Ups', targets: [2, 3, 5, 7, 10] },
  { id: 'roofs', title: 'Climb {target} Train Roofs', targets: [2, 4, 7, 10, 14] },
  { id: 'score', title: 'Score {target} Points', targets: [2500, 6000, 12000, 25000, 45000] },
];

export const WORDS_OF_THE_DAY = ['RUSH', 'METRO', 'SURF', 'RAIL', 'STAR', 'TURBO', 'GOLD'];

export const DAILY_BOARD_CHALLENGES = [
  { boardId: 'starboard', boardName: 'Starboard', goal: 600, rewardCoins: 750, rewardKeys: 2 },
  { boardId: 'hoverboard', boardName: 'Hoverboard', goal: 700, rewardCoins: 900, rewardKeys: 3 },
  { boardId: 'freestyler', boardName: 'Freestyler', goal: 800, rewardCoins: 1000, rewardKeys: 3 },
  { boardId: 'hotrod', boardName: 'Hot Rod', goal: 900, rewardCoins: 1200, rewardKeys: 4 },
  { boardId: 'bouncer', boardName: 'Bouncer', goal: 750, rewardCoins: 950, rewardKeys: 3 },
];

export function getTodayDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Generates deterministic daily Word Hunt, distance tier, and board-specific events for a date key.
 * @param {string} dateKey
 */
export function generateDailyEvents(dateKey = getTodayDateKey()) {
  let seed = 0;
  for (let i = 0; i < dateKey.length; i += 1) {
    seed = (seed * 31 + dateKey.charCodeAt(i)) >>> 0;
  }
  const word = WORDS_OF_THE_DAY[seed % WORDS_OF_THE_DAY.length];
  const distanceTiers = [500, 1200, 2200];
  const distGoal = distanceTiers[(seed >>> 3) % distanceTiers.length];
  const boardPick = DAILY_BOARD_CHALLENGES[(seed >>> 5) % DAILY_BOARD_CHALLENGES.length];

  return {
    dateKey,
    wordHunt: {
      word,
      collected: word.split('').map(() => false),
      claimed: false,
      streak: 0,
      rewardCoins: 850 + word.length * 100,
      rewardKeys: 3,
    },
    dailyDistance: {
      title: `Daily Distance Tier (${distGoal.toLocaleString()}m)`,
      desc: `Sprint ${distGoal.toLocaleString()}m across runs today.`,
      goal: distGoal,
      progress: 0,
      claimed: false,
      rewardCoins: Math.round(distGoal * 0.75),
      rewardKeys: distGoal >= 1200 ? 3 : 2,
    },
    boardChallenge: {
      title: `${boardPick.boardName} Surge`,
      desc: `Activate or surf on ${boardPick.boardName} (or any equipped board) for ${boardPick.goal}m today.`,
      boardId: boardPick.boardId,
      boardName: boardPick.boardName,
      goal: boardPick.goal,
      progress: 0,
      claimed: false,
      rewardCoins: boardPick.rewardCoins,
      rewardKeys: boardPick.rewardKeys,
    },
  };
}

/**
 * Advances to the next bonus Word Hunt word after completing the current word.
 * @param {{ word?: string, streak?: number }} prevWordHunt
 */
export function getNextWordHunt(prevWordHunt = {}) {
  const prevIdx = Math.max(0, WORDS_OF_THE_DAY.indexOf(prevWordHunt.word || 'RUSH'));
  const nextStreak = (prevWordHunt.streak || 0) + 1;
  const word = WORDS_OF_THE_DAY[(prevIdx + 1) % WORDS_OF_THE_DAY.length];
  return {
    word,
    collected: word.split('').map(() => false),
    claimed: false,
    streak: nextStreak,
    rewardCoins: 850 + word.length * 100 + Math.min(5, nextStreak) * 150,
    rewardKeys: 3 + (nextStreak >= 2 ? 1 : 0),
  };
}

export const WORLD_TOUR_CITIES = CITY_ENVIRONMENTS;

export const RUN_MODES = [
  {
    id: 'classic',
    name: 'Endless Classic',
    icon: '🏃',
    desc: 'Full 3-lane adventure with boards, tunnels, and grind rails.',
    durationSec: 0,
    modeMultiplier: 1,
    boardAllowed: true,
  },
  {
    id: 'coin_rush',
    name: 'Coin Rush (60s)',
    icon: '🪙',
    desc: '60s turbo coin shower & Jackpot boost frenzy.',
    durationSec: 60,
    modeMultiplier: 1,
    boardAllowed: true,
  },
  {
    id: 'no_board',
    name: 'No-Board Sprint',
    icon: '⚡',
    desc: 'Pure reflexes without Hoverboards — permanent 2x score!',
    durationSec: 0,
    modeMultiplier: 2,
    boardAllowed: false,
  },
  {
    id: 'rooftop',
    name: 'Train-Roof Only',
    icon: '🚆',
    desc: 'Frequent parked trains, ramps & grind rails (+50% bonus score).',
    durationSec: 0,
    modeMultiplier: 1.5,
    boardAllowed: true,
  },
];

export const COLLECTION_STICKERS = [
  { id: 'stk_vault', icon: '🌀', name: 'Vault Hopper', source: 'Enter a Secret Vault' },
  { id: 'stk_grind', icon: '⚡', name: 'Rail Surfer', source: 'Grind elevated steel rails' },
  { id: 'stk_word', icon: '🔤', name: 'Word Master', source: 'Complete a Word Hunt' },
  { id: 'stk_jackpot', icon: '💎', name: 'Jackpot Gem', source: 'Grab a Jackpot crystal' },
  { id: 'stk_box', icon: '🎁', name: 'Box Collector', source: 'Open 3 Mystery Boxes' },
  { id: 'stk_rooftop', icon: '🚆', name: 'Sky Runner', source: 'Finish a Train-Roof run' },
];

export const COLLECTION_ALBUMS = [
  {
    id: 'album_crew',
    name: 'Subway Crew Set',
    icon: '🧢',
    desc: 'Own 4+ playable characters.',
    goalCount: 4,
    rewardText: '+1 Base Multiplier & +4 Keys',
    bonusMult: 1,
    rewardKeys: 4,
    rewardCoins: 600,
  },
  {
    id: 'album_boards',
    name: 'Starboard Fleet Set',
    icon: '🛹',
    desc: 'Own 5+ Hoverboards in your garage.',
    goalCount: 5,
    rewardText: '+1 Base Multiplier & +1,000 Coins',
    bonusMult: 1,
    rewardKeys: 2,
    rewardCoins: 1000,
  },
  {
    id: 'album_stickers',
    name: 'Track Stickers Album',
    icon: '📒',
    desc: 'Unlock all 6 Event & Track Stickers.',
    goalCount: 6,
    rewardText: '+1 Base Multiplier & +5 Keys',
    bonusMult: 1,
    rewardKeys: 5,
    rewardCoins: 1200,
  },
  {
    id: 'album_trophies',
    name: 'Champion Trophy Case',
    icon: '🏆',
    desc: 'Pass your Personal Best or open 5+ Boxes & reach Season Lv 3.',
    goalCount: 3,
    rewardText: '+2 Base Multiplier & +6 Keys',
    bonusMult: 2,
    rewardKeys: 6,
    rewardCoins: 1500,
  },
];

export const SEASON_PASS_TIERS = Array.from({ length: 10 }, (_, idx) => {
  const tier = idx + 1;
  const xpRequired = tier * 160;
  const rewards = [
    { label: '+400 🪙', coins: 400, keys: 0, boards: 0 },
    { label: '+2 🔑', coins: 0, keys: 2, boards: 0 },
    { label: '+3 🛹', coins: 0, keys: 0, boards: 3 },
    { label: '+5 Tokens', coins: 200, keys: 0, boards: 0, tokens: 5 },
    { label: '+4 🔑 + 500 🪙', coins: 500, keys: 4, boards: 0 },
    { label: '+2 Headstarts', coins: 0, keys: 0, boards: 0, headstarts: 2 },
    { label: '+8 Tokens', coins: 300, keys: 2, boards: 0, tokens: 8 },
    { label: '+6 🛹 + 3 🔑', coins: 0, keys: 3, boards: 6 },
    { label: '+1,200 🪙 + Boosts', coins: 1200, keys: 0, boards: 0, scoreBoosters: 2 },
    { label: '🏆 +8 🔑 + 2,500 🪙', coins: 2500, keys: 8, boards: 5, tokens: 10 },
  ];
  return {
    tier,
    xpRequired,
    ...rewards[idx],
  };
});

export const COMMUNITY_MILESTONES = [
  {
    id: 'comm_dist',
    title: 'Global Rail Sprint',
    desc: 'Reach 5,000m cumulative distance (Community + Your Runs).',
    baseSimulated: 3800,
    statKey: 'totalDistance',
    goal: 5000,
    rewardCoins: 1000,
    rewardKeys: 4,
    rewardText: 'Bonus +1,000 🪙 & +4 🔑',
  },
  {
    id: 'comm_coins',
    title: 'Global Gold Rush',
    desc: 'Collect 1,500 cumulative coins (Community + Your Runs).',
    baseSimulated: 1050,
    statKey: 'lifetimeCoins',
    goal: 1500,
    rewardCoins: 1200,
    rewardKeys: 3,
    rewardText: 'Bonus Mystery Drop +1,200 🪙',
  },
];

export const EVENTS_CATALOG = [
  {
    id: 'marathon',
    title: 'City Marathon',
    desc: 'Sprint total distance across the tracks.',
    statKey: 'totalDistance',
    goal: 2500,
    rewardCoins: 1200,
    rewardKeys: 4,
    badgeColor: '#38bdf8',
  },
  {
    id: 'coinRush',
    title: 'Gold Coin Rush',
    desc: 'Collect shiny coins during your runs.',
    statKey: 'lifetimeCoins',
    goal: 300,
    rewardCoins: 900,
    rewardKeys: 3,
    badgeColor: '#facc15',
  },
  {
    id: 'boardPro',
    title: 'Board Master',
    desc: 'Activate Hoverboards to surf safely.',
    statKey: 'boardsUsed',
    goal: 5,
    rewardCoins: 800,
    rewardKeys: 5,
    badgeColor: '#00f5d4',
  },
];

export const SHOP_PACKS = {
  mysteryBoxCost: 500,
  tokenBoxCost: 6,
  boardSingleCost: 250,
  boardFiveCost: 1000,
  scoreBoosterCost: 500,
  headstartCost: 800,
  dailyGiftCooldownMs: 4 * 60 * 60 * 1000, // 4 hours
};

/**
 * Generates a fresh set of 3 missions scaled by the current mission set tier.
 * @param {number} tier
 */
export function generateMissionSet(tier) {
  const idxScale = Math.min(4, Math.floor((tier - 1) / 2));
  const shuffled = [...MISSION_TEMPLATES].sort(() => Math.random() - 0.5);
  return shuffled.slice(0, 3).map((tpl) => {
    const target = tpl.targets[idxScale] + ((tier - 1) % 2) * Math.round(tpl.targets[idxScale] * 0.25);
    return {
      id: tpl.id,
      label: tpl.title.replace('{target}', target.toLocaleString()),
      target,
      progress: 0,
      completed: false,
    };
  });
}

export function getWeekStartKey(date = new Date()) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - day);
  return getTodayDateKey(d);
}

export const WEEKLY_MISSION_TEMPLATES = [
  { id: 'coins', title: 'Collect {target} Coins this week', target: 1500, rewardCoins: 900, rewardKeys: 3, rewardXp: 120 },
  { id: 'distance', title: 'Cover {target}m total distance', target: 6500, rewardCoins: 1100, rewardKeys: 4, rewardXp: 140 },
  { id: 'jumps', title: 'Perform {target} Jumps', target: 120, rewardCoins: 700, rewardKeys: 2, rewardXp: 100 },
  { id: 'rolls', title: 'Perform {target} Rolls', target: 90, rewardCoins: 750, rewardKeys: 2, rewardXp: 100 },
  { id: 'boards', title: 'Activate {target} Hoverboards', target: 8, rewardCoins: 850, rewardKeys: 3, rewardXp: 110 },
  { id: 'powerups', title: 'Collect {target} Power-Ups', target: 25, rewardCoins: 800, rewardKeys: 3, rewardXp: 120 },
];

/**
 * Generates 3 deterministic weekly missions with coin, key, and season XP rewards.
 * @param {string} weekKey
 */
export function generateWeeklyMissions(weekKey = getWeekStartKey()) {
  let seed = 0;
  for (let i = 0; i < weekKey.length; i += 1) {
    seed = (seed * 33 + weekKey.charCodeAt(i)) >>> 0;
  }
  const picks = [];
  const pool = [...WEEKLY_MISSION_TEMPLATES];
  while (picks.length < 3 && pool.length > 0) {
    const idx = seed % pool.length;
    const tpl = pool.splice(idx, 1)[0];
    seed = (seed * 1664525 + 1013904223) >>> 0;
    picks.push({
      id: tpl.id,
      label: tpl.title.replace('{target}', tpl.target.toLocaleString()),
      target: tpl.target,
      progress: 0,
      completed: false,
      claimed: false,
      rewardCoins: tpl.rewardCoins,
      rewardKeys: tpl.rewardKeys,
      rewardXp: tpl.rewardXp,
    });
  }
  return picks;
}
