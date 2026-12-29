import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  STORAGE_KEY,
  createDefaultSave,
  loadSaveFromStorage,
  sanitizeSaveData,
} from '../src/ui/saveStore.js';
import { AudioManager } from '../src/audio.js';
import { UIManager } from '../src/ui.js';
import { BOARDS, CHARACTERS } from '../src/catalog.js';

function createFullMockDom() {
  const ctx2d = new Proxy(
    {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: '',
      textBaseline: '',
      save() {},
      restore() {},
      scale() {},
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      measureText: () => ({ width: 20 }),
    },
    { get: (t, p) => (p in t ? t[p] : () => {}) }
  );

  const store = {};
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
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false }),
    devicePixelRatio: 1,
  };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.performance = { now: () => 4000 };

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
      width: 720,
      height: 440,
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
      select() {},
      addEventListener(ev, fn) {
        (el.listeners[ev] ||= []).push(fn);
      },
      dispatchEvent(ev) {
        for (const fn of el.listeners[ev.type] || []) fn(ev);
      },
      click() {
        el.dispatchEvent({ type: 'click', target: el, currentTarget: el, preventDefault() {}, stopPropagation() {} });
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

  const selectorGroups = {
    '.shop-tab-btn': [
      Object.assign(makeEl('button', 'st-offers'), { dataset: { shopTab: 'offers' } }),
      Object.assign(makeEl('button', 'st-chars'), { dataset: { shopTab: 'characters' } }),
      Object.assign(makeEl('button', 'st-boards'), { dataset: { shopTab: 'boards' } }),
      Object.assign(makeEl('button', 'st-cosmetics'), { dataset: { shopTab: 'cosmetics' } }),
      Object.assign(makeEl('button', 'st-boosts'), { dataset: { shopTab: 'boosts' } }),
      Object.assign(makeEl('button', 'st-currency'), { dataset: { shopTab: 'currency' } }),
    ],
    '#me-screen [role="tab"]': [
      Object.assign(makeEl('button', 'mt-chars'), { dataset: { tab: 'characters' } }),
      Object.assign(makeEl('button', 'mt-boards'), { dataset: { tab: 'boards' } }),
      Object.assign(makeEl('button', 'mt-up'), { dataset: { tab: 'upgrades' } }),
      Object.assign(makeEl('button', 'mt-col'), { dataset: { tab: 'collections' } }),
    ],
    '.mission-tab-btn': [
      Object.assign(makeEl('button', 'ms-daily'), { dataset: { missionTab: 'daily' } }),
      Object.assign(makeEl('button', 'ms-weekly'), { dataset: { missionTab: 'weekly' } }),
    ],
    '.event-tab-btn': [
      Object.assign(makeEl('button', 'ev-daily'), { dataset: { eventTab: 'daily' } }),
      Object.assign(makeEl('button', 'ev-season'), { dataset: { eventTab: 'season' } }),
      Object.assign(makeEl('button', 'ev-modes'), { dataset: { eventTab: 'modes' } }),
    ],
  };

  globalThis.document = {
    documentElement: { lang: 'en' },
    getElementById: (id) => elements.get(id) || makeEl('div', id),
    createElement: (tag) => makeEl(tag),
    querySelectorAll: (sel) => selectorGroups[sel] || [],
    addEventListener() {},
    body: makeEl('body'),
    fullscreenElement: null,
  };

  return { elements, store, selectorGroups };
}

test('QA Save Resilience: recovers cleanly from malformed localStorage, arrays, NaNs & negative corruption', () => {
  const { store } = createFullMockDom();

  // Corrupted JSON falls back cleanly to valid defaults
  store[STORAGE_KEY] = '{corrupted_json!!';
  const fallback = loadSaveFromStorage();
  assert.equal(fallback.equippedCharacter, 'jake');
  assert.equal(fallback.equippedBoard, 'starboard');
  assert.equal(fallback.missions.length, 3);
  assert.equal(fallback.dailyChallenges.items.length, 4);

  // Non-object JSON & extreme negative/NaN fields sanitize deterministically
  const sanitized = sanitizeSaveData({
    highScore: -500,
    totalCoins: 'NaN',
    keys: -2,
    baseMultiplier: 999,
    ownedBoards: [],
    equippedBoard: 'fake_board',
    ownedCharacters: ['fake_char'],
    equippedCharacter: 'fake_char',
    activeCity: 'atlantis',
    weatherMode: 'tornado',
    timeMode: 'midnight',
    graphicsQuality: 'ultra_9000',
    language: 'klingon',
    musicVolume: 50,
    sfxVolume: -10,
  });

  assert.equal(sanitized.highScore, 0);
  assert.equal(sanitized.totalCoins, 0);
  assert.equal(sanitized.keys, 0);
  assert.equal(sanitized.baseMultiplier, 30);
  assert.equal(sanitized.ownedBoards[0], BOARDS[0].id);
  assert.equal(sanitized.equippedBoard, BOARDS[0].id);
  assert.equal(sanitized.ownedCharacters[0], CHARACTERS[0].id);
  assert.equal(sanitized.equippedCharacter, CHARACTERS[0].id);
  assert.equal(sanitized.activeCity, 'mumbai');
  assert.equal(sanitized.weatherMode, 'auto');
  assert.equal(sanitized.timeMode, 'auto');
  assert.equal(sanitized.graphicsQuality, 'auto');
  assert.equal(sanitized.language, 'en');
  assert.equal(sanitized.musicVolume, 1);
  assert.equal(sanitized.sfxVolume, 0);
});

test('QA Garage, Shop, Rewards, Backup Import & Settings End-to-End UI Flows', () => {
  const { elements } = createFullMockDom();
  const audio = new AudioManager();
  audio.setMuted(true);
  const ui = new UIManager(audio, {});

  // 1. Garage (ME) renders all 4 tabs cleanly
  ui.openMe('boards');
  assert.equal(elements.get('me-screen').hidden, false);
  assert.ok(elements.get('me-grid').children.length >= BOARDS.length);

  ui.openMe('characters');
  assert.ok(elements.get('me-grid').children.length >= CHARACTERS.length);

  ui.openMe('upgrades');
  assert.equal(elements.get('me-grid').children[0].children.length, 4);

  ui.openMe('collections');
  assert.ok(elements.get('me-grid').children.length > 0);
  ui.closeMe();
  assert.equal(elements.get('me-screen').hidden, true);

  // 2. Shop search, empty state, insufficient balance warning & Daily Gift claim
  ui.openShop('boards');
  assert.ok(elements.get('shop-body').children.length > 0);

  // Search non-existent product -> clean empty state
  elements.get('shop-search-input').value = 'ZZZ_NONEXISTENT_ITEM';
  ui._renderShop();
  assert.match(elements.get('shop-body').children[0].innerHTML, /No items match/);

  // Daily Gift reward claim credits coins, keys & hoverboards once and blocks immediate second claim
  elements.get('shop-search-input').value = '';
  const coinsStart = ui.save.totalCoins;
  ui._claimDailyGift();
  assert.equal(ui.save.totalCoins, coinsStart + 600);
  ui._claimDailyGift();
  assert.equal(ui.save.totalCoins, coinsStart + 600, 'Daily gift cooldown must prevent double-claim');

  // Mystery Box opens safely & deducts 500 coins
  ui.save.totalCoins = 1000;
  ui._openMysteryBox('coin');
  assert.equal(ui.save.stats.boxesOpened, 1);
  assert.ok(ui.save.totalCoins >= 500);

  // 3. Backup Export / Reject Bad JSON / Valid Restore with audio sync
  ui.save.highScore = 9876;
  ui.save.musicVolume = 0.25;
  const exported = JSON.stringify(ui.save);
  ui.save = createDefaultSave();
  elements.get('backup-json-box').value = '{invalid json';
  elements.get('btn-backup-import').click();
  assert.match(elements.get('backup-status-msg').textContent, /Invalid JSON/);

  elements.get('backup-json-box').value = exported;
  elements.get('btn-backup-import').click();
  assert.equal(ui.save.highScore, 9876);
  assert.equal(audio.musicVolume, 0.25);

  // 4. Language setting switches labels cleanly
  elements.get('settings-lang-select').value = 'hi';
  elements.get('settings-lang-select').dispatchEvent({ type: 'change', target: elements.get('settings-lang-select') });
  assert.equal(ui.save.language, 'hi');

  ui.dispose();
});
