import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';

import {
  CITY_ENVIRONMENTS,
  WEATHER_PRESETS,
  TIME_PRESETS,
  normalizeCityId,
} from '../src/env/environmentConfigs.js';
import { EnvironmentAssetLoader } from '../src/env/environmentAssets.js';
import { EnvironmentManager } from '../src/env/environmentManager.js';
import { sanitizeSaveData } from '../src/ui/saveStore.js';
import { AudioManager } from '../src/audio.js';

function createMockEnv() {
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
    const classSet = new Set();
    let txt = '';
    return {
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
      height: 256,
      offsetWidth: 100,
      classList: {
        add: (...names) => names.forEach((n) => classSet.add(n)),
        remove: (...names) => names.forEach((n) => classSet.delete(n)),
        toggle: (name, f) => (f === undefined ? (classSet.has(name) ? classSet.delete(name) : classSet.add(name), classSet.has(name)) : (f ? classSet.add(name) : classSet.delete(name), f)),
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
        return txt || (this._innerHTML || '').replace(/<[^>]+>/g, '');
      },
      set innerHTML(v) {
        this._innerHTML = String(v);
      },
      get innerHTML() {
        return this._innerHTML || '';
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
  return { elements };
}

test('Dynamic Environment: 5 cities, 4 weathers, 4 time conditions & legacy save migration', () => {
  assert.deepEqual(
    CITY_ENVIRONMENTS.map((c) => c.id),
    ['mumbai', 'tokyo', 'london', 'dubai', 'new_york']
  );
  assert.deepEqual(Object.keys(WEATHER_PRESETS), ['sunny', 'rainy', 'snowy', 'foggy']);
  assert.deepEqual(Object.keys(TIME_PRESETS), ['morning', 'afternoon', 'sunset', 'night']);

  assert.equal(normalizeCityId('monsoon_express'), 'mumbai');
  assert.equal(normalizeCityId('neon_metro'), 'tokyo');
  assert.equal(normalizeCityId('festive_station'), 'dubai');

  const migrated = sanitizeSaveData({
    activeCity: 'neon_metro',
    weatherMode: 'rainy',
    timeMode: 'sunset',
  });
  assert.equal(migrated.activeCity, 'tokyo');
  assert.equal(migrated.weatherMode, 'rainy');
  assert.equal(migrated.timeMode, 'sunset');
});

test('Dynamic Environment: Lazy asset LRU cache disposes old textures & limits VRAM', () => {
  createMockEnv();
  const loader = new EnvironmentAssetLoader();
  const mumbai = loader.loadCityAssets('mumbai');
  let evictedDisposed = false;
  const orig = mumbai.skylineTexture.dispose.bind(mumbai.skylineTexture);
  mumbai.skylineTexture.dispose = () => {
    evictedDisposed = true;
    orig();
  };
  loader.loadCityAssets('tokyo');
  loader.loadCityAssets('london'); // exceeds cache cap 2 -> must evict & dispose mumbai
  assert.equal(loader.cache.size, 2);
  assert.equal(evictedDisposed, true);
  loader.dispose();
  assert.equal(loader.cache.size, 0);
});

test('Dynamic Environment: Smooth transitions, wet surfaces, quality particles & obstacle fog clarity', async () => {
  createMockEnv();
  const { TrackManager } = await import('../src/trackManager.js');

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  scene.fog = new THREE.Fog(0x000000, 60, 160);
  const track = new TrackManager(scene);

  const env = new EnvironmentManager({
    scene,
    track,
    lights: {
      sunLight: new THREE.DirectionalLight(),
      hemiLight: new THREE.HemisphereLight(),
      rimLight: new THREE.DirectionalLight(),
      skyUniforms: {
        uSkyTop: { value: new THREE.Color() },
        uSkyMid: { value: new THREE.Color() },
        uSkyHorizon: { value: new THREE.Color() },
      },
      sunDiscMat: new THREE.MeshBasicMaterial(),
      cloudMat: new THREE.MeshBasicMaterial(),
    },
    isCoarse: true, // mobile particle budget
  });

  assert.equal(env.activeParticleLimit, 130); // mobile high limit
  env.setQualityPreset('performance');
  assert.equal(env.activeParticleLimit, 30);
  env.setQualityPreset('high');

  env.setCity('dubai', true);
  env.setTimeMode('sunset');
  env.setWeather('rainy');
  // Smooth step: should smoothly approach target without jumping 100% on 0.05s dt
  const initialR = scene.background.r;
  env.update(0.05, { distance: 100, worldSpeed: 22, playerX: 0 });
  assert.notEqual(scene.background.r, initialR);
  for (let i = 0; i < 20; i++) env.update(0.15, { distance: 200, worldSpeed: 22, playerX: 0 });
  assert.ok(track.materials.trackBed.roughness < 0.4, 'Rain must make surfaces wet/reflective');
  assert.equal(env.weatherPoints.visible, true);

  // Verify Foggy + Night still guarantees safe obstacle clarity
  env.setWeather('foggy');
  env.setTimeMode('night');
  env.snap(500);
  assert.ok(scene.fog.near >= 30 && scene.fog.far >= 104, 'Fog near/far must keep obstacles visible');

  env.dispose();
});

test('Dynamic Environment: Ambient audio modulates smoothly and silences when muted/disposed', () => {
  let gainVal = 0;
  let freqVal = 0;
  const param = (cb) => ({
    value: 0,
    setValueAtTime(v) {
      cb?.(v);
    },
    setTargetAtTime(v) {
      cb?.(v);
    },
  });
  globalThis.window = {
    AudioContext: class {
      constructor() {
        this.state = 'running';
        this.currentTime = 1.0;
        this.sampleRate = 44100;
      }
      createBuffer(c, l, sr) {
        return { sampleRate: sr || 44100, getChannelData: () => new Float32Array(l) };
      }
      createBufferSource() {
        return { loop: false, buffer: null, connect() {}, start() {}, stop() {}, disconnect() {} };
      }
      createBiquadFilter() {
        return { type: 'lowpass', frequency: param((v) => { freqVal = v; }), connect() {}, disconnect() {} };
      }
      createGain() {
        return { gain: param((v) => { gainVal = v; }), connect() {}, disconnect() {} };
      }
      get destination() {
        return {};
      }
    },
  };

  const audio = new AudioManager();
  audio.unlock();
  audio.setAmbientEnvironment({ ambientType: 'bandpass', ambientHz: 1150, ambientGain: 0.036, active: true });
  assert.equal(freqVal, 1150);
  assert.equal(gainVal, 0.036);

  audio.setMuted(true);
  assert.equal(gainVal, 0, 'Muting must ramp ambient audio down to 0');
  audio.dispose();
});

test('Dynamic Environment: UI renders all 5 cities, weather & time pills cleanly', async () => {
  const { elements } = createMockEnv();
  const { UIManager } = await import('../src/ui.js');
  let cityChanged = null;
  let weatherChanged = null;
  let timeChanged = null;

  const ui = new UIManager(
    { muted: false, setMuted() {}, playClick() {}, playPowerUp() {}, playReward() {} },
    {
      onCityChanged: (c) => {
        cityChanged = c.id;
      },
      onWeatherChanged: (w) => {
        weatherChanged = w;
      },
      onTimeChanged: (t) => {
        timeChanged = t;
      },
    }
  );

  ui.openEvents('modes');
  const list = elements.get('events-list');
  const chipRows = list.children.filter((c) => c.className === 'env-selector-card');
  assert.equal(chipRows.length, 1);
  // Weather chips (5) + Time chips (5)
  const wBtns = chipRows[0].children[1].children;
  const tBtns = chipRows[0].children[3].children;
  assert.equal(wBtns.length, 5);
  assert.equal(tBtns.length, 5);

  wBtns[2].click(); // 'rainy'
  assert.equal(weatherChanged, 'rainy');
  tBtns[4].click(); // 'night'
  assert.equal(timeChanged, 'night');

  const cityCards = list.children.filter((c) => c.innerHTML.includes('Mumbai') || c.innerHTML.includes('Tokyo') || c.innerHTML.includes('London') || c.innerHTML.includes('Dubai') || c.innerHTML.includes('New York'));
  assert.equal(cityCards.length, 5, 'All 5 inspired cities must appear in World Tour selector');
  const nyBtn = cityCards[4].children.find((ch) => ch.tagName === 'BUTTON');
  nyBtn.click();
  assert.equal(cityChanged, 'new_york');

  ui.dispose();
});
