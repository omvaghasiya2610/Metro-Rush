import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  ACHIEVEMENTS_CATALOG,
  ACHIEVEMENT_CATEGORIES,
  advanceDailyChallenge,
  applyXpGain,
  calculateVerifiedRunXp,
  claimDailyChallenge,
  ensureProgressionState,
  evaluateAchievements,
  generateDailyChallenges,
  getLevelProgress,
  getPlayerProfileSummary,
  getXpRequiredForNextLevel,
} from '../src/progression/progressionEngine.js';
import {
  ProgressionSyncManager,
  mergeProgressionSaves,
} from '../src/progression/syncManager.js';
import {
  createDefaultSave,
  sanitizeSaveData,
} from '../src/ui/saveStore.js';
import { AudioManager } from '../src/audio.js';
import { UIManager } from '../src/ui.js';

function createMockUiEnv(initialOnline = true) {
  const ctx2d = new Proxy(
    {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: '',
      textBaseline: '',
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      measureText: () => ({ width: 20 }),
    },
    { get: (t, p) => (p in t ? t[p] : () => {}) }
  );

  const store = {};
  const winListeners = {};
  globalThis.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => {
      store[k] = String(v);
    },
    removeItem: (k) => {
      delete store[k];
    },
  };
  globalThis.window = {
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener(ev, fn) {
      (winListeners[ev] ||= []).push(fn);
    },
    removeEventListener() {},
    dispatchEvent(ev) {
      for (const fn of winListeners[ev.type] || []) fn(ev);
    },
    matchMedia: () => ({ matches: false }),
    devicePixelRatio: 1,
  };
  const navMock = { onLine: initialOnline };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.performance = { now: () => 2500 };

  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const elements = new Map();
  const makeEl = (tag = 'div', id = '') => {
    const classSet = new Set();
    let txt = '';
    const el = {
      tagName: tag.toUpperCase(),
      id,
      children: [],
      style: { setProperty() {} },
      dataset: {},
      listeners: {},
      attributes: {},
      hidden: false,
      disabled: false,
      open: false,
      value: '',
      max: 100,
      width: 512,
      height: 256,
      offsetWidth: 100,
      classList: {
        add: (...names) => names.forEach((n) => classSet.add(n)),
        remove: (...names) => names.forEach((n) => classSet.delete(n)),
        toggle: (n, f) =>
          f === undefined
            ? (classSet.has(n) ? classSet.delete(n) : classSet.add(n), classSet.has(n))
            : (f ? classSet.add(n) : classSet.delete(n), f),
        contains: (n) => classSet.has(n),
      },
      set className(v) {
        classSet.clear();
        String(v).split(/\s+/).filter(Boolean).forEach((n) => classSet.add(n));
      },
      get className() {
        return [...classSet].join(' ');
      },
      set textContent(v) {
        txt = String(v);
      },
      get textContent() {
        return txt || (el._innerHTML || '').replace(/<[^>]+>/g, '');
      },
      set innerHTML(v) {
        el._innerHTML = String(v);
      },
      get innerHTML() {
        return el._innerHTML || '';
      },
      get childElementCount() {
        return el.children.length;
      },
      get firstElementChild() {
        return el.children[0] || null;
      },
      appendChild(ch) {
        el.children.push(ch);
        return ch;
      },
      append(...nodes) {
        el.children.push(...nodes);
      },
      replaceChildren(...args) {
        el.children = [...args];
      },
      remove() {},
      blur() {},
      addEventListener(ev, fn) {
        (el.listeners[ev] ||= []).push(fn);
      },
      dispatchEvent(ev) {
        for (const fn of el.listeners[ev.type] || []) fn(ev);
      },
      click() {
        el.dispatchEvent({
          type: 'click',
          target: el,
          currentTarget: el,
          preventDefault() {},
          stopPropagation() {},
        });
      },
      closest() {
        return null;
      },
      setAttribute(k, v) {
        el.attributes[k] = String(v);
      },
      getAttribute(k) {
        return el.attributes[k] ?? null;
      },
      querySelectorAll: () => [],
      showModal() {
        el.open = true;
      },
      close() {
        el.open = false;
      },
      focus() {},
      getContext: () => ctx2d,
    };
    return el;
  };

  for (const m of html.matchAll(/<([a-zA-Z0-9-]+)([^>]*\bid="([^"]+)"[^>]*)>/g)) {
    const [, tag, attrs, id] = m;
    const el = makeEl(tag, id);
    if (/hidden\b/.test(attrs)) el.hidden = true;
    elements.set(id, el);
  }

  const profileTabs = [
    Object.assign(makeEl('button', 'pt-stats'), { dataset: { profileTab: 'stats' } }),
    Object.assign(makeEl('button', 'pt-ach'), { dataset: { profileTab: 'achievements' } }),
    Object.assign(makeEl('button', 'pt-hist'), { dataset: { profileTab: 'history' } }),
  ];

  globalThis.document = {
    documentElement: { lang: 'en' },
    getElementById: (id) => elements.get(id) || makeEl('div', id),
    createElement: (tag) => makeEl(tag),
    querySelectorAll: (sel) => (sel === '.profile-tab-btn' ? profileTabs : []),
    addEventListener() {},
    body: makeEl('body'),
    fullscreenElement: null,
  };

  return { elements, store, profileTabs, winListeners, navMock };
}

test('Progression XP: verified run calculation enforces bounds & progressive levels prevent duplicates', () => {
  assert.equal(calculateVerifiedRunXp(null).verified, false);
  assert.equal(calculateVerifiedRunXp({ distance: -100, coins: 20 }).verified, false);
  assert.equal(calculateVerifiedRunXp({ distance: 0, coins: 0 }).totalXp, 0);

  const legit = calculateVerifiedRunXp({
    distance: 600,
    coins: 90,
    nearMisses: 4,
    missionsCompletedThisRun: 1,
    durationSec: 45,
    timedComplete: true,
  });
  assert.equal(legit.verified, true);
  assert.ok(legit.totalXp >= 15 && legit.totalXp <= 420);

  // Tampered run telemetry for a 2s run is capped by plausibility limits
  const spoofed = calculateVerifiedRunXp({
    distance: 999999,
    coins: 999999,
    nearMisses: 500,
    durationSec: 2,
  });
  const shortReal = calculateVerifiedRunXp({
    distance: 380,
    coins: 190,
    nearMisses: 120,
    durationSec: 2,
  });
  assert.equal(spoofed.totalXp, shortReal.totalXp);

  // Progressive level curve + duplicate XP dedupKey guard + level 3 cosmetic unlock
  const save = ensureProgressionState(createDefaultSave(), '2026-12-29');
  const reqLv1 = getXpRequiredForNextLevel(1);
  const reqLv2 = getXpRequiredForNextLevel(2);
  assert.ok(reqLv2 > reqLv1);

  const coinsBefore = save.totalCoins;
  const r1 = applyXpGain(save, reqLv1 + reqLv2 + 10, 'quest', 'unique_milestone_1');
  assert.equal(r1.prevLevel, 1);
  assert.equal(r1.nextLevel, 3);
  assert.equal(r1.leveledUp, true);
  assert.equal(r1.levelRewards.length, 2);
  assert.ok(save.totalCoins > coinsBefore);
  assert.ok(save.unlockedOutfits.tricky?.includes('camo_mint'));
  assert.equal(getLevelProgress(save.playerXp).level, 3);

  // Calling again with same dedupKey does nothing
  const coinsAfterR1 = save.totalCoins;
  const xpAfterR1 = save.playerXp;
  const rDup = applyXpGain(save, 500, 'quest', 'unique_milestone_1');
  assert.equal(rDup.duplicate, true);
  assert.equal(save.totalCoins, coinsAfterR1);
  assert.equal(save.playerXp, xpAfterR1);
});

test('Daily Challenges: covers coins, distance, missions & near-miss deterministically with no double claims', () => {
  const dcA = generateDailyChallenges('2026-12-29');
  const dcB = generateDailyChallenges('2026-12-29');
  assert.deepEqual(dcA, dcB);
  assert.deepEqual(
    dcA.items.map((x) => x.type),
    ['coins', 'distance', 'missions', 'nearmiss']
  );

  const save = ensureProgressionState(createDefaultSave(), '2026-12-29');
  // Cannot claim incomplete challenge
  const early = claimDailyChallenge(save, 'coins', '2026-12-29');
  assert.equal(early.ok, false);
  assert.equal(early.reason, 'incomplete');

  const coinTarget = save.dailyChallenges.items.find((i) => i.type === 'coins').goal;
  const doneItem = advanceDailyChallenge(save, 'coins', coinTarget, '2026-12-29');
  assert.ok(doneItem && doneItem.completed);

  const coinsBefore = save.totalCoins;
  const claim1 = claimDailyChallenge(save, 'coins', '2026-12-29');
  assert.equal(claim1.ok, true);
  assert.ok(save.totalCoins > coinsBefore);
  assert.equal(save.stats.dailyChallengesCompleted, 1);

  const coinsAfterClaim1 = save.totalCoins;
  const claim2 = claimDailyChallenge(save, 'coins', '2026-12-29');
  assert.equal(claim2.ok, false);
  assert.equal(claim2.reason, 'already_claimed');
  assert.equal(save.totalCoins, coinsAfterClaim1);
});

test('Achievements: validates all 5 categories, unlocks cosmetics safely, and blocks duplicates', () => {
  const cats = new Set(ACHIEVEMENTS_CATALOG.map((a) => a.category));
  for (const req of ACHIEVEMENT_CATEGORIES) {
    assert.ok(cats.has(req.id), `Missing category ${req.id}`);
  }

  const save = ensureProgressionState(createDefaultSave(), '2026-12-29');
  // Zero stats must unlock zero achievements
  const initialEval = evaluateAchievements(save);
  assert.equal(initialEval.newlyUnlocked.length, 0);

  // Fulfill all 5 categories
  save.stats.totalDistance = 20500;
  save.stats.lifetimeCoins = 10500;
  save.stats.nearMisses = 8;
  save.stats.maxNearMissCombo = 4;
  save.stats.jumps = 25;
  save.stats.rolls = 20;
  save.stats.missionsCompleted = 12;
  save.stats.dailyChallengesCompleted = 4;
  save.stats.secretRoutesEntered = 2;
  save.visitedCities = ['mumbai', 'tokyo', 'london', 'dubai', 'new_york'];

  const unlockRes = evaluateAchievements(save);
  assert.equal(unlockRes.newlyUnlocked.length, ACHIEVEMENTS_CATALOG.length);
  assert.ok(save.unlockedOutfits.jake.includes('dark_street'));
  assert.ok(save.unlockedOutfits.jake.includes('star_gold'));
  assert.ok(save.unlockedOutfits.yutani?.includes('gadget_red'));
  assert.ok(save.unlockedOutfits.spike?.includes('neon_punk'));
  assert.ok(save.unlockedOutfits.king?.includes('royal_cyan'));
  assert.ok(save.rewardHistory.length > 0);

  const coinsSnap = save.totalCoins;
  const keysSnap = save.keys;
  const xpSnap = save.playerXp;
  const historyLenSnap = save.rewardHistory.length;

  // Second evaluation must grant nothing repeatedly
  const dupRes = evaluateAchievements(save);
  assert.equal(dupRes.newlyUnlocked.length, 0);
  assert.equal(save.totalCoins, coinsSnap);
  assert.equal(save.keys, keysSnap);
  assert.equal(save.playerXp, xpSnap);
  assert.equal(save.rewardHistory.length, historyLenSnap);
});

test('Offline Queue & Online Sync: queues offline edits cleanly and merges remote progress without double rewards', async () => {
  const { store, winListeners, navMock } = createMockUiEnv(false); // start offline

  let activeSave = ensureProgressionState(createDefaultSave(), '2026-12-29');
  activeSave.totalCoins = 400;
  activeSave.highScore = 1500;
  activeSave.stats.totalDistance = 600;
  advanceDailyChallenge(activeSave, 'distance', 400, '2026-12-29');

  const syncMgr = new ProgressionSyncManager({
    getSave: () => activeSave,
    applyMergedSave: (merged) => {
      activeSave = merged;
    },
    endpoint: 'https://example.invalid/api/sync',
    fetchImpl: async () => ({
      ok: true,
      async json() {
        const remote = ensureProgressionState(createDefaultSave(), '2026-12-29');
        remote.highScore = 4200;
        remote.stats.totalDistance = 1200;
        remote.stats.nearMisses = 6;
        remote.ownedBoards = ['starboard', 'freestyler'];
        remote.unlockedAchievements = ['ach_dist_1'];
        const dcCoins = remote.dailyChallenges.items.find((i) => i.id === 'coins');
        dcCoins.progress = dcCoins.goal;
        dcCoins.completed = true;
        dcCoins.claimed = true;
        return { save: remote };
      },
    }),
    storage: globalThis.localStorage,
    windowObj: globalThis.window,
    navigatorObj: navMock,
  });

  syncMgr.enqueueChange('run_offline');
  assert.equal(syncMgr.getStatus().online, false);
  assert.equal(syncMgr.getStatus().pendingCount, 1);

  const offlineAttempt = await syncMgr.syncNow();
  assert.equal(offlineAttempt.synced, false);
  assert.equal(offlineAttempt.offline, true);
  assert.ok(store['metro-rush-sync-queue-v1']);

  // Restore connectivity and fire online event
  navMock.onLine = true;
  winListeners.online?.forEach((fn) => fn());
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(activeSave.highScore, 4200);
  assert.equal(activeSave.stats.totalDistance, 1200);
  assert.ok(activeSave.ownedBoards.includes('freestyler'));
  assert.ok(activeSave.unlockedAchievements.includes('ach_dist_1'));
  // Merged daily challenge already claimed remotely cannot be claimed again
  assert.equal(claimDailyChallenge(activeSave, 'coins', '2026-12-29').reason, 'already_claimed');
  assert.equal(syncMgr.getStatus().pendingCount, 0);

  // Direct merge deduplication sanity check
  const m = mergeProgressionSaves(activeSave, activeSave);
  const achHistoryCount = m.rewardHistory.filter((r) => r.dedupKey === 'level:2').length;
  assert.ok(achHistoryCount <= 1);
  syncMgr.dispose();
});

test('Profile & UI Integration: legacy seasonXp migrates, favorite runner updates, revive does not double-count XP', () => {
  const { elements, profileTabs } = createMockUiEnv(true);

  // Legacy save migration
  const migrated = sanitizeSaveData({
    seasonXp: 350,
    stats: { runsCompleted: 4, totalDistance: 1200 },
    charUsage: { jake: 1, tricky: 3 },
  });
  assert.equal(migrated.playerXp, 350);
  assert.equal(migrated.seasonXp, 350);
  assert.equal(getPlayerProfileSummary(migrated).favoriteCharacterId, 'tricky');

  const audio = new AudioManager();
  audio.setMuted(true);
  const ui = new UIManager(audio, {});

  ui.handleProgressionRunEvent('jumps', 3);
  ui.handleProgressionRunEvent('rolls', 2);
  ui.handleProgressionRunEvent('secretRoute', 1);
  ui.recordNearMiss(3);

  // Simulate crash at 500m -> revive -> crash again at 900m in the SAME run
  ui.showGameOver({ score: 4500, coins: 120, distance: 500, revivesUsed: 0, nearMisses: 1, maxNearMissCombo: 3, durationSec: 35 });
  const distAfterCrash1 = ui.save.stats.totalDistance;
  const runsAfterCrash1 = ui.save.stats.runsCompleted;
  const xpAfterCrash1 = ui.save.playerXp;
  assert.equal(distAfterCrash1, 500);
  assert.equal(runsAfterCrash1, 1);

  ui.showHud(); // revive re-shows HUD cleanly
  ui.showGameOver({ score: 8200, coins: 200, distance: 900, revivesUsed: 1, nearMisses: 2, maxNearMissCombo: 3, durationSec: 62 });
  assert.equal(ui.save.stats.totalDistance, 900, 'Revived crash must only add delta distance');
  assert.equal(ui.save.stats.runsCompleted, 1, 'Revive must count as one run');
  assert.ok(ui.save.playerXp >= xpAfterCrash1);

  // Profile modal populates username, favorite runner & tabs cleanly
  elements.get('profile-username-input').value = 'SubwayAce';
  elements.get('btn-profile-save-name').click();
  assert.equal(ui.save.profile.username, 'SubwayAce');

  ui.openProfile('achievements');
  assert.equal(elements.get('profile-name').textContent, 'SubwayAce');
  assert.equal(profileTabs[1].attributes['aria-selected'], 'true');
  assert.ok(elements.get('profile-achievements-list').children.length >= ACHIEVEMENTS_CATALOG.length);

  ui.openProfile('history');
  assert.ok(elements.get('profile-history-list').children.length > 0);
  ui.dispose();
});
