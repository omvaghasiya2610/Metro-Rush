import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  AdaptiveQualityController,
  classifyViewport,
  computeResponsiveCameraParams,
  detectHardwareProfile,
} from '../src/perf/adaptiveQuality.js';
import { createWorldTextures, disposeWorldTextures } from '../src/textures.js';
import {
  createDefaultSave,
  loadSaveFromStorage,
  persistSaveToStorage,
  sanitizeSaveData,
} from '../src/ui/saveStore.js';
import { AudioManager } from '../src/audio.js';
import { UIManager } from '../src/ui.js';

function createDomEnv(width = 375, height = 812, isCoarse = true) {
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
    innerWidth: width,
    innerHeight: height,
    addEventListener() {},
    removeEventListener() {},
    matchMedia: (q) => ({ matches: q.includes('coarse') ? isCoarse : false }),
    devicePixelRatio: 2,
  };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.performance = { now: () => 1000 };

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
      width: 512,
      height: 512,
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
        return txt;
      },
      set innerHTML(v) {
        el._innerHTML = String(v);
      },
      get innerHTML() {
        return el._innerHTML || '';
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

  globalThis.document = {
    documentElement: { lang: 'en' },
    getElementById: (id) => elements.get(id) || makeEl('div', id),
    createElement: (tag) => makeEl(tag),
    querySelectorAll: () => [],
    addEventListener() {},
    body: makeEl('body'),
    fullscreenElement: null,
  };

  return { elements, store, html };
}

test('Multiple screen sizes & screen rotation: classifies desktop/tablet/mobile and adjusts portrait camera frustum', () => {
  assert.equal(classifyViewport(1920, 1080, false), 'desktop');
  assert.equal(classifyViewport(1440, 900, false), 'desktop');
  assert.equal(classifyViewport(768, 1024, true), 'tablet');
  assert.equal(classifyViewport(1024, 768, true), 'tablet');
  assert.equal(classifyViewport(375, 812, true), 'mobile-portrait');
  assert.equal(classifyViewport(320, 568, true), 'mobile-portrait');
  assert.equal(classifyViewport(844, 390, true), 'mobile-landscape');

  // Portrait phone widens FOV & pulls Z back cleanly to frame all 3 lanes; rotation back to landscape resets pull-back
  const portraitCam = computeResponsiveCameraParams({ width: 375, height: 812, mode: 'CHASE', isCoarse: true });
  const tinyCam = computeResponsiveCameraParams({ width: 320, height: 568, mode: 'CHASE', isCoarse: true });
  const rotatedLandscape = computeResponsiveCameraParams({ width: 844, height: 390, mode: 'CHASE', isCoarse: true });
  const desktopCam = computeResponsiveCameraParams({ width: 1440, height: 900, mode: 'CHASE', isCoarse: false });

  assert.ok(portraitCam.fovOffset > 5 && portraitCam.camZOffset > 1.5);
  assert.ok(tinyCam.camZOffset > 1.3 && portraitCam.camZOffset > tinyCam.camZOffset);
  assert.ok(rotatedLandscape.camZOffset <= 0);
  assert.equal(desktopCam.fovOffset, 0);
  assert.equal(desktopCam.camZOffset, 0);
});

test('Low-performance hardware & Adaptive Quality: auto-detects weak GPUs/CPUs, steps quality down/up, and scales textures cleanly', () => {
  const lowHw = detectHardwareProfile({
    navigatorObj: { hardwareConcurrency: 2, deviceMemory: 2 },
    windowObj: {
      innerWidth: 360,
      innerHeight: 740,
      devicePixelRatio: 2,
      matchMedia: (q) => ({ matches: q.includes('coarse') }),
    },
  });
  assert.equal(lowHw.isLowEnd, true);
  assert.equal(lowHw.recommendedTier, 'performance');

  const lowCtrl = new AdaptiveQualityController({ hardware: lowHw, initialMode: 'auto' });
  const lowProfile = lowCtrl.getEffectiveProfile();
  assert.equal(lowProfile.tier, 'performance');
  assert.equal(lowProfile.shadows, false);
  assert.equal(lowProfile.dprCap, 1.0);
  assert.equal(lowProfile.textureScale, 0.5);
  assert.ok(lowProfile.particleScale < 0.35);

  // High-spec desktop starts at high and dynamically steps down on sustained low FPS (< 46 FPS)
  const highHw = detectHardwareProfile({
    navigatorObj: { hardwareConcurrency: 8, deviceMemory: 16 },
    windowObj: { innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 2, matchMedia: () => ({ matches: false }) },
  });
  const desktopCtrl = new AdaptiveQualityController({ hardware: highHw, initialMode: 'auto' });
  assert.equal(desktopCtrl.activeTier, 'high');

  // Feed 3 low-FPS windows -> drops to balanced
  desktopCtrl.recordFpsSample(34, 0.5);
  desktopCtrl.recordFpsSample(36, 0.5);
  const droppedToBalanced = desktopCtrl.recordFpsSample(38, 0.5);
  assert.equal(droppedToBalanced, true);
  assert.equal(desktopCtrl.activeTier, 'balanced');

  // Fast-forward cooldown and drop again -> performance
  desktopCtrl.recordFpsSample(35, 5.0);
  desktopCtrl.recordFpsSample(35, 0.5);
  desktopCtrl.recordFpsSample(35, 0.5);
  const droppedToPerf = desktopCtrl.recordFpsSample(35, 0.5);
  assert.equal(droppedToPerf, true);
  assert.equal(desktopCtrl.activeTier, 'performance');

  // Procedural texture resolution scaling cuts image canvas size for low-end GPUs and disposes cleanly
  createDomEnv(360, 740, true);
  const scaledTex = createWorldTextures({ scale: 0.5, anisotropy: 2 });
  assert.equal(scaledTex.trackBed.image.width, 256);
  assert.equal(scaledTex.trackBed.image.height, 256);
  assert.equal(scaledTex.trackBed.generateMipmaps, true);
  disposeWorldTextures(scaledTex);
});

test('Touch, Keyboard Shortcut Guide, Browser Refresh & CSS Safe-Areas / Breakpoints', () => {
  const { elements, html } = createDomEnv(390, 844, true);
  const css = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');

  // Safe-area support across all 4 edges + tablet & ultra-narrow CSS breakpoints + non-selectable HUD
  assert.match(css, /env\(safe-area-inset-top/);
  assert.match(css, /env\(safe-area-inset-right/);
  assert.match(css, /env\(safe-area-inset-bottom/);
  assert.match(css, /env\(safe-area-inset-left/);
  assert.match(css, /@media \(min-width: 640px\) and \(max-width: 1024px\)/);
  assert.match(css, /@media \(max-width: 380px\)/);
  assert.match(css, /touch-action:\s*none/);

  // Controls guide modal contains desktop & mobile touch shortcuts
  assert.match(html, /id="controls-dialog"/);
  assert.match(html, /id="btn-pause-controls"/);
  assert.match(html, /value="auto"/);

  const audio = new AudioManager();
  audio.setMuted(true);
  const ui = new UIManager(audio, {});

  // Swipe threshold sensitivity tuning
  assert.equal(ui.getSwipeThreshold(), 24);
  ui.save.swipeSensitivity = 'fast';
  assert.equal(ui.getSwipeThreshold(), 16);
  ui.save.swipeSensitivity = 'relaxed';
  assert.equal(ui.getSwipeThreshold(), 34);

  // Controls guide opens cleanly and reports in isAnyDialogOpen
  assert.equal(ui.isAnyDialogOpen(), false);
  ui.openControlsGuide();
  assert.equal(elements.get('controls-dialog').open, true);
  assert.equal(ui.isAnyDialogOpen(), true);

  // Browser refresh persistence for quality, swipe, handedness & FPS HUD
  ui.save.graphicsQuality = 'auto';
  ui.save.leftHandedHud = true;
  ui.save.showFpsCounter = true;
  persistSaveToStorage(ui.save);

  const reloaded = loadSaveFromStorage();
  assert.equal(reloaded.graphicsQuality, 'auto');
  assert.equal(reloaded.swipeSensitivity, 'relaxed');
  assert.equal(reloaded.leftHandedHud, true);
  assert.equal(reloaded.showFpsCounter, true);

  // Legacy default save preserves clean sanitization
  assert.equal(sanitizeSaveData(createDefaultSave()).graphicsQuality, 'auto');
  ui.dispose();
});
