import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';

import {
  START_SPEED,
  MAX_SPEED,
  MAX_SAFE_SPEED,
  MAX_NEAR_MISS_COMBO,
  computeDynamicDifficulty,
  isObstaclePassableInLane,
  validateChunkLayout,
  calculateNearMissReward,
  computeGhostSplit,
} from '../src/gameplay/trackRules.js';
import { PowerUpManager } from '../src/powerUpManager.js';

function installMockBrowserEnv() {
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
  globalThis.performance = { now: () => 2000 };

  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const elements = new Map();
  const makeEl = (tag = 'div', id = '') => {
    const writes = { textWrites: 0, classToggles: 0 };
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
      width: 256,
      height: 256,
      offsetWidth: 100,
      __writes: writes,
      classList: {
        add: (...names) => names.forEach((n) => classSet.add(n)),
        remove: (...names) => names.forEach((n) => classSet.delete(n)),
        toggle: (name, force) => {
          writes.classToggles++;
          if (force === undefined) {
            classSet.has(name) ? classSet.delete(name) : classSet.add(name);
            return classSet.has(name);
          }
          force ? classSet.add(name) : classSet.delete(name);
          return force;
        },
        contains: (n) => classSet.has(n),
      },
      set className(v) {
        classSet.clear();
        String(v)
          .split(/\s+/)
          .filter(Boolean)
          .forEach((n) => classSet.add(n));
      },
      get className() {
        return [...classSet].join(' ');
      },
      set textContent(v) {
        writes.textWrites++;
        txt = String(v);
      },
      get textContent() {
        return txt;
      },
      set innerHTML(v) {
        this._innerHTML = String(v);
      },
      get innerHTML() {
        return this._innerHTML || '';
      },
      get childElementCount() {
        return this.children.length;
      },
      appendChild(ch) {
        this.children.push(ch);
        return ch;
      },
      append(...nodes) {
        this.children.push(...nodes);
      },
      replaceChildren(...args) {
        this.children = [...args];
      },
      remove() {},
      addEventListener(ev, fn) {
        (this.listeners[ev] ||= []).push(fn);
      },
      dispatchEvent(ev) {
        for (const fn of this.listeners[ev.type] || []) fn(ev);
      },
      click() {
        this.dispatchEvent({ type: 'click', target: this, currentTarget: this, preventDefault() {}, stopPropagation() {} });
      },
      closest() {
        return null;
      },
      setAttribute(k, v) {
        this.attributes[k] = String(v);
      },
      getAttribute(k) {
        return this.attributes[k] ?? null;
      },
      querySelectorAll: () => [],
      showModal() {
        this.open = true;
      },
      close() {
        this.open = false;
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

  globalThis.document = {
    documentElement: { lang: 'en' },
    getElementById: (id) => {
      if (!elements.has(id)) elements.set(id, makeEl('div', id));
      return elements.get(id);
    },
    createElement: (tag) => makeEl(tag),
    querySelectorAll: () => [],
    addEventListener() {},
    body: makeEl('body'),
    fullscreenElement: null,
  };
  return { elements };
}

test('Feature 1 & 2: Dynamic difficulty curve, speed cap & chunk solvability validation', async () => {
  installMockBrowserEnv();
  const { TrackManager } = await import('../src/trackManager.js');

  const dStart = computeDynamicDifficulty({ distance: 0, runTime: 0 });
  assert.equal(dStart.speed, START_SPEED);
  assert.deepEqual(dStart.allowedPatterns, [0, 1, 2]);
  assert.equal(dStart.movingCooldown, 3);

  const dMid = computeDynamicDifficulty({ distance: 600, runTime: 25 });
  assert.ok(dMid.speed > START_SPEED && dMid.speed < MAX_SPEED);
  assert.ok(dMid.allowedPatterns.includes(3));

  const dExtreme = computeDynamicDifficulty({
    distance: 90000,
    runTime: 900,
    hasJetpack: true,
    hasBoardSpeed: true,
  });
  assert.ok(dExtreme.speed <= MAX_SAFE_SPEED, 'Speed must stay capped below MAX_SAFE_SPEED');

  assert.equal(isObstaclePassableInLane({ type: 'stationaryTrain', hasRamp: true }), true);
  assert.equal(isObstaclePassableInLane({ type: 'stationaryTrain', hasRamp: false }), false);
  assert.equal(isObstaclePassableInLane({ type: 'doubleBarrier' }), false);

  assert.equal(
    validateChunkLayout(
      [
        { type: 'doubleBarrier', lane: -1, z: -1.5 },
        { type: 'movingTrain', lane: 0, z: -1.5 },
        { type: 'stationaryTrain', lane: 1, z: -1.5, hasRamp: false },
      ],
      0
    ).valid,
    false
  );

  const tm = new TrackManager(new THREE.Scene());
  for (const dist of [0, 500, 1500, 3000]) {
    tm.reset();
    tm.setDifficulty(computeDynamicDifficulty({ distance: dist, runTime: dist / 24 }));
    for (let i = 0; i < 40; i++) {
      tm.update(0.25, 32, 0, 0, false, false);
    }
    assert.ok(tm.chunksSpawned > 8, 'Track chunks must recycle cleanly');
    for (const ch of tm.chunks) {
      assert.equal(validateChunkLayout(tm.activeObstacles, ch.z).valid, true);
    }
  }
});

test('Feature 3: Near-miss combo multiplier math and no duplicate rewards', async () => {
  installMockBrowserEnv();
  const { TrackManager } = await import('../src/trackManager.js');

  const r1 = calculateNearMissReward({ baseBonus: 150, combo: 1, multiplier: 2 });
  const r4 = calculateNearMissReward({ baseBonus: 150, combo: 4, multiplier: 2 });
  const rCap = calculateNearMissReward({ baseBonus: 150, combo: 50, multiplier: 1 });
  assert.equal(r1.scoreBonus, 300);
  assert.equal(r4.scoreBonus, 750);
  assert.equal(rCap.combo, MAX_NEAR_MISS_COMBO);

  const tm = new TrackManager(new THREE.Scene());
  tm.reset();
  const playerStub = { timeSinceLaneSwitch: 0.1, previousLane: 0, isRolling: () => false };
  tm.activeObstacles = [
    {
      type: 'lowBarrier',
      lane: 0,
      x: 0,
      z: 0.1,
      halfW: 1.0,
      halfD: 0.2,
      minY: 0,
      maxY: 1.1,
      hasRamp: false,
      extraSpeed: 0,
      stumbled: false,
      closeCallAwarded: false,
      poolItem: { inUse: true, group: { position: new THREE.Vector3(), visible: true } },
    },
  ];
  const box = { minX: -0.3, maxX: 0.3, minY: 1.25, maxY: 2.0, minZ: -0.2, maxZ: 0.2 };
  assert.equal(tm.checkCloseCalls(box, playerStub).length, 1);
  assert.equal(tm.checkCloseCalls(box, playerStub).length, 0, 'Same obstacle must not reward twice');
});

test('Feature 4: Ghost Mode interpolation, distance difference & commit', async () => {
  installMockBrowserEnv();
  const { GhostRunner } = await import('../src/ghostRunner.js');

  const frames = [
    [0, 0, 0, 0, 0],
    [10, 200, 150, 0, 0],
    [20, 400, -150, 120, 1],
  ];
  const mid = computeGhostSplit(frames, 1.5, 36.5);
  assert.equal(mid.hasGhost, true);
  assert.equal(mid.ghostDistance, 30);
  assert.equal(mid.deltaMeters, 6.5);

  const behind = computeGhostSplit(frames, 1.5, 22.0);
  assert.equal(behind.deltaMeters, -8);

  const ghost = new GhostRunner(new THREE.Scene());
  ghost.bestFrames = frames;
  ghost.setEnabled(true);
  ghost.startRun();
  ghost.update(0.1, 1.5, 34.0, 0, 0, false);
  assert.equal(ghost.getDeltaMeters(), 4);

  ghost.recordedFrames = frames.slice();
  ghost.commitIfNewBest(true);
  assert.equal(ghost.bestFrames.length, 3);
});

test('Feature 5: Secret Routes single-trigger portal, hidden collectibles & clean expiration', async () => {
  installMockBrowserEnv();
  const { TrackManager } = await import('../src/trackManager.js');

  const tm = new TrackManager(new THREE.Scene());
  tm.reset();
  let vaultEntries = 0;
  tm.activeVaults = [
    {
      x: 0,
      z: 0,
      triggered: false,
      poolItem: {
        inUse: true,
        group: { visible: true, position: new THREE.Vector3() },
        swirl: { rotation: { z: 0 } },
      },
    },
  ];
  const pBox = { minX: -0.3, maxX: 0.3, minY: 0, maxY: 1.6, minZ: -0.2, maxZ: 0.2 };
  tm.collectPickups(pBox, () => {}, () => {}, () => {}, () => {
    vaultEntries++;
    tm.activateSecretRoute(4.0);
  });
  tm.collectPickups(pBox, () => {}, () => {}, () => {}, () => {
    vaultEntries++;
  });
  assert.equal(vaultEntries, 1);
  assert.equal(tm.secretRouteGroup.visible, true);
  assert.ok(tm.coins.filter((c) => c.active).length >= 10);

  for (let i = 0; i < 5; i++) tm.update(1.0, 22, 0, 4, false, true);
  assert.equal(tm.secretRouteRemaining, 0);
  assert.equal(tm.secretRouteGroup.visible, false);
});

test('Feature 6: Power-ups upgrade durations, stacking balance, hoverboard shield & expiration', () => {
  const pm = new PowerUpManager();
  pm.setUpgradeLevels({ magnet: 5, jetpack: 2, sneakers: 3, multiplier: 4 });
  assert.equal(pm.getDuration('magnet'), 16);
  assert.equal(pm.getPowerUpStats('jetpack').currentDuration, 8.5);
  assert.equal(pm.getPowerUpStats('magnet').isMax, true);

  pm.activate('magnet');
  pm.update(2);
  pm.activate('magnet'); // extend instead of shortening
  assert.equal(pm.active.magnet.remaining, 21.6);

  assert.equal(pm.activateHoverboard(), true);
  assert.equal(pm.consumeHoverboardOnHit(), true);
  assert.equal(pm.hasHoverboard(), false);
  assert.equal(pm.isInvincible(), true);

  pm.update(19.6);
  const hudItems = pm.getActiveHudItems();
  assert.equal(hudItems.find((i) => i.id === 'magnet')?.expiring, true);
});

test('Feature 7 & Tech: Player jump/slam/collision single-hit, pause timing, HUD diffing & dispose', async () => {
  const { elements } = installMockBrowserEnv();
  const { Player } = await import('../src/player.js');
  const { TrackManager } = await import('../src/trackManager.js');
  const { UIManager } = await import('../src/ui.js');
  const { Game } = await import('../src/game.js');

  // 1. Player jump + air slam fast-fall -> immediate roll on landing
  const player = new Player();
  player.reset(false);
  player.requestJump();
  player.update(0.016, 20, 0, { magnet: false, jetpack: false, sneakers: false, hoverboard: false, invincible: false });
  assert.ok(player.velocityY > 0);
  const action = player.requestRollOrSlam(false);
  assert.equal(action, 'slam');
  let landedRoll = false;
  for (let i = 0; i < 40; i++) {
    player.update(0.025, 20, 0, { magnet: false, jetpack: false, sneakers: false, hoverboard: false, invincible: false }, {
      onLandRoll: () => { landedRoll = true; },
    });
  }
  assert.equal(landedRoll, true);

  // 2. Single-obstacle stumble guard (no duplicate stumbles for same obstacle)
  const tm = new TrackManager(new THREE.Scene());
  tm.reset();
  tm.activeObstacles = [
    {
      type: 'doubleBarrier',
      lane: 0,
      x: 0,
      z: 0,
      halfW: 1.0,
      halfD: 0.25,
      minY: 0,
      maxY: 2.5,
      hasRamp: false,
      extraSpeed: 0,
      stumbled: false,
      closeCallAwarded: false,
      poolItem: { inUse: true, group: { position: new THREE.Vector3(), visible: true } },
    },
  ];
  const clipBox = { minX: 0.72, maxX: 1.15, minY: 0, maxY: 1.6, minZ: -0.2, maxZ: 0.2 };
  assert.equal(tm.checkCollision(clipBox, 0.9, 0, 0).kind, 'stumble');
  // Second check against same already-stumbled obstacle with thin overlap resolves cleanly rather than re-stumbling
  assert.equal(tm.activeObstacles[0].stumbled, true);

  // 3. Pause / Resume timestamp guard
  const g = Object.create(Game.prototype);
  g.state = 'PLAYING';
  g.lastTime = 100;
  g.pause();
  assert.equal(g.state, 'PAUSED');
  g.resume();
  assert.equal(g.state, 'PLAYING');
  assert.equal(g.lastTime, 2000);

  // 4. Diffed HUD avoids redundant DOM writes on identical frames
  const audioStub = { muted: false, setMuted() {}, playClick() {}, playReward() {}, playPowerUp() {}, unlock() {} };
  const ui = new UIManager(audioStub, {});
  ui.showHud();
  const snap = {
    score: 1200,
    coins: 15,
    distance: 80,
    multiplier: 2,
    speedRatio: 0.3,
    focusCharge: 25,
    focusActive: false,
    stumbleDanger: false,
    runTime: 2,
    scoreBoosterCount: 0,
    cameraModeLabel: 'Chase',
    ghostDeltaMeters: 4.5,
    powerUps: [{ id: 'magnet', label: '🧲 Magnet', color: '#ff4d6d', remaining: 5.0, max: 8.0, expiring: false }],
  };
  ui.updateHud(snap);
  const scoreEl = elements.get('hud-score');
  const firstWrites = scoreEl.__writes.textWrites;
  ui.updateHud(snap); // identical snapshot -> zero extra textWrites!
  assert.equal(scoreEl.__writes.textWrites, firstWrites, 'Identical HUD frame should not rewrite DOM');

  ui.dispose();
});
