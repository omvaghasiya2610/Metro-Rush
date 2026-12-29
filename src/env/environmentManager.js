import * as THREE from 'three';
import {
  TIME_PRESETS,
  VALID_TIME_MODES,
  VALID_WEATHER_MODES,
  WEATHER_PRESETS,
  getCityConfig,
  normalizeCityId,
} from './environmentConfigs.js';
import { EnvironmentAssetLoader } from './environmentAssets.js';

const MAX_WEATHER_PARTICLES = 240;

function makeLightBag(hex = 0x74ccf4) {
  return {
    sky: new THREE.Color(hex),
    skyTop: new THREE.Color(0x1d4ed8),
    skyMid: new THREE.Color(0x60a5fa),
    skyHorizon: new THREE.Color(0xbfe9ff),
    fog: new THREE.Color(0x90dbf4),
    sun: new THREE.Color(0xfff6e3),
    rim: new THREE.Color(0x7dd3fc),
    hemiSky: new THREE.Color(0xeef9ff),
    hemiGround: new THREE.Color(0x6b705c),
    sunInt: 1.65,
    hemiInt: 1.15,
    rimInt: 0.9,
    sunY: 24,
    night: 0,
    wetness: 0,
    fogNear: 62,
    fogFar: 162,
  };
}

/**
 * Modular Dynamic Environment Manager controlling City themes, Weather particles,
 * Time-of-Day transitions, Wet surfaces, Lighting interpolation, and lazy GPU textures.
 */
export class EnvironmentManager {
  /**
   * @param {{
   *   scene: THREE.Scene,
   *   track: any,
   *   lights: { sunLight: any, hemiLight: any, rimLight: any, skyUniforms: any, sunDiscMat: any, cloudMat: any },
   *   assetLoader?: EnvironmentAssetLoader,
   *   reducedMotion?: boolean,
   *   isCoarse?: boolean,
   * }} deps
   */
  constructor({ scene, track, lights, assetLoader = null, reducedMotion = false, isCoarse = false }) {
    this.scene = scene;
    this.track = track;
    this.lights = lights;
    this.assetLoader = assetLoader || new EnvironmentAssetLoader();
    this.reducedMotion = Boolean(reducedMotion);
    this.isCoarse = Boolean(isCoarse);

    this.cityId = 'mumbai';
    this.cityCfg = getCityConfig(this.cityId);
    this.weatherMode = 'auto';
    this.timeMode = 'auto';
    this.qualityPreset = 'high';
    this.activeWeatherId = 'sunny';
    this.activeTimeId = 'afternoon';

    this._cur = makeLightBag();
    this._tgt = makeLightBag();
    this._tmpA = new THREE.Color();
    this._tmpB = new THREE.Color();
    this._tmpCityAccent = new THREE.Color();
    this._wetnessScale = 1;
    this._weatherTime = 0;

    this._initWeatherParticles();
    this.setQualityPreset('high');
    this.setCity(this.cityId, true);
  }

  _initWeatherParticles() {
    const pos = new Float32Array(MAX_WEATHER_PARTICLES * 3);
    this.weatherMeta = [];
    for (let i = 0; i < MAX_WEATHER_PARTICLES; i++) {
      const x = (Math.random() - 0.5) * 24;
      const y = 0.2 + Math.random() * 14;
      const z = 5 - Math.random() * 44;
      pos[i * 3] = x;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = z;
      this.weatherMeta.push({
        phase: Math.random() * Math.PI * 2,
        speedScale: 0.8 + Math.random() * 0.45,
      });
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const tex = this.assetLoader.getWeatherParticleTexture();

    this.weatherMat = new THREE.PointsMaterial({
      size: 0.24,
      map: tex,
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.weatherPoints = new THREE.Points(geo, this.weatherMat);
    this.weatherPoints.visible = false;
    this.weatherPoints.frustumCulled = false;
    this.scene.add(this.weatherPoints);
  }

  setQualityPreset(preset) {
    this.qualityPreset = ['high', 'balanced', 'performance'].includes(preset) ? preset : 'high';
    if (this.qualityPreset === 'performance') {
      this.activeParticleLimit = this.isCoarse ? 30 : 48;
      this._wetnessScale = 0.4;
    } else if (this.qualityPreset === 'balanced') {
      this.activeParticleLimit = this.isCoarse ? 72 : 120;
      this._wetnessScale = 0.78;
    } else {
      this.activeParticleLimit = this.isCoarse ? 130 : 220;
      this._wetnessScale = 1.0;
    }
    if (this.reducedMotion) {
      this.activeParticleLimit = Math.min(this.activeParticleLimit, 28);
    }
    this.weatherPoints.geometry.setDrawRange(0, this.activeParticleLimit);
  }

  setCity(cityId, immediate = false) {
    this.cityId = normalizeCityId(cityId);
    this.cityCfg = getCityConfig(this.cityId);
    const assets = this.assetLoader.loadCityAssets(this.cityId);
    this.track?.setCityTheme?.(this.cityCfg, assets);
    if (this.weatherMode === 'auto') {
      this.activeWeatherId = this.cityCfg.defaultWeather || 'sunny';
    }
    if (immediate) this.snap(0);
    return this.cityCfg;
  }

  setWeather(weatherMode = 'auto') {
    this.weatherMode = VALID_WEATHER_MODES.includes(weatherMode) ? weatherMode : 'auto';
    if (this.weatherMode === 'auto') {
      this.activeWeatherId = this.cityCfg.defaultWeather || 'sunny';
    } else {
      this.activeWeatherId = this.weatherMode;
    }
  }

  setTimeMode(timeMode = 'auto') {
    this.timeMode = VALID_TIME_MODES.includes(timeMode) ? timeMode : 'auto';
  }

  _resolveAutoWeather(distance) {
    if (this.weatherMode !== 'auto') return this.weatherMode;
    // Rotate gently per ~1,200m segment starting on city signature weather
    const cycle = [
      this.cityCfg.defaultWeather || 'sunny',
      'sunny',
      'foggy',
      'rainy',
      'snowy',
    ];
    const idx = Math.floor(Math.max(0, distance) / 1200) % cycle.length;
    return cycle[idx];
  }

  _resolveTimeMix(distance) {
    if (this.timeMode !== 'auto') {
      const preset = TIME_PRESETS[this.timeMode] || TIME_PRESETS.afternoon;
      this.activeTimeId = preset.id;
      return { from: preset, to: preset, alpha: 0 };
    }

    const phases = [TIME_PRESETS.morning, TIME_PRESETS.afternoon, TIME_PRESETS.sunset, TIME_PRESETS.night];
    const segLen = 850;
    const pos = (Math.max(0, distance) % (segLen * phases.length)) / segLen;
    const idx = Math.floor(pos);
    const nextIdx = (idx + 1) % phases.length;
    const frac = pos - idx;
    const alpha = frac < 0.72 ? 0 : (frac - 0.72) / 0.28;
    this.activeTimeId = alpha > 0.5 ? phases[nextIdx].id : phases[idx].id;
    return { from: phases[idx], to: phases[nextIdx], alpha };
  }

  _computeTargetState(distance, overrideMode = null) {
    const t = this._tgt;
    if (overrideMode === 'MENU') {
      this.activeTimeId = 'night';
      this.activeWeatherId = this.weatherMode === 'auto' ? (this.cityCfg.defaultWeather || 'sunny') : this.weatherMode;
      const w = WEATHER_PRESETS[this.activeWeatherId] || WEATHER_PRESETS.sunny;
      t.sky.setHex(0x071024);
      t.skyTop.setHex(0x020617);
      t.skyMid.setHex(0x0b1635);
      t.skyHorizon.setHex(0x163262);
      t.fog.setHex(0x0b1735).lerp(this._tmpCityAccent.setHex(this.cityCfg.fogDay), 0.12);
      t.sun.setHex(0xffe9cf);
      t.rim.setHex(0x00f5d4);
      t.hemiSky.setHex(0x7dd3fc);
      t.hemiGround.setHex(0x0f172a);
      t.sunInt = 1.28;
      t.hemiInt = 0.88;
      t.rimInt = 1.55;
      t.sunY = 20;
      t.night = 0.76;
      t.wetness = w.wetness * this._wetnessScale;
      t.fogNear = 48;
      t.fogFar = 148;
      return;
    }

    const { from, to, alpha } = this._resolveTimeMix(distance);
    this.activeWeatherId = this._resolveAutoWeather(distance);
    const w = WEATHER_PRESETS[this.activeWeatherId] || WEATHER_PRESETS.sunny;

    const lerpCol = (out, hexA, hexB) => {
      this._tmpA.setHex(hexA);
      this._tmpB.setHex(hexB);
      out.copy(this._tmpA).lerp(this._tmpB, alpha);
    };

    lerpCol(t.sky, from.sky, to.sky);
    lerpCol(t.skyTop, from.skyTop, to.skyTop);
    lerpCol(t.skyMid, from.skyMid, to.skyMid);
    lerpCol(t.skyHorizon, from.skyHorizon, to.skyHorizon);
    lerpCol(t.fog, from.fog, to.fog);
    lerpCol(t.sun, from.sun, to.sun);
    lerpCol(t.rim, from.rim, to.rim);
    lerpCol(t.hemiSky, from.hemiSky, to.hemiSky);
    lerpCol(t.hemiGround, from.hemiGround, to.hemiGround);

    // Subtle city palette tint without reducing track/obstacle readability
    const nightMix = THREE.MathUtils.lerp(from.night, to.night, alpha);
    const dayCityInfluence = Math.max(0.12, (1 - nightMix) * 0.42);
    t.sky.lerp(this._tmpCityAccent.setHex(this.cityCfg.skyDay), dayCityInfluence);
    t.skyTop.lerp(this._tmpCityAccent.setHex(this.cityCfg.skyTop), dayCityInfluence * 0.85);
    t.skyHorizon.lerp(this._tmpCityAccent.setHex(this.cityCfg.skyHorizon), dayCityInfluence * 0.75);
    t.fog.lerp(this._tmpCityAccent.setHex(this.cityCfg.fogDay), dayCityInfluence * 0.65);

    if (w.id === 'foggy') {
      t.fog.lerp(this._tmpCityAccent.setHex(0xcbd5e1), 0.35 * (1 - nightMix * 0.6));
    } else if (w.id === 'rainy') {
      t.sky.lerp(this._tmpCityAccent.setHex(0x1e293b), 0.28);
      t.fog.lerp(this._tmpCityAccent.setHex(0x334155), 0.25);
    }

    t.sunInt = Math.max(0.88, THREE.MathUtils.lerp(from.sunInt, to.sunInt, alpha) * w.sunMul);
    t.hemiInt = Math.max(0.74, THREE.MathUtils.lerp(from.hemiInt, to.hemiInt, alpha) * w.hemiMul);
    t.rimInt = THREE.MathUtils.lerp(from.rimInt, to.rimInt, alpha) + (w.id === 'foggy' ? 0.25 : 0);
    t.sunY = THREE.MathUtils.lerp(from.sunY, to.sunY, alpha);
    t.night = nightMix;
    t.wetness = w.wetness * this._wetnessScale;
    t.fogNear = Math.max(30, w.fogNear);
    t.fogFar = Math.max(104, w.fogFar);
  }

  _applyCurrentToScene() {
    const c = this._cur;
    this.scene.background.copy(c.sky);
    if (this.scene.fog) {
      this.scene.fog.color.copy(c.fog);
      this.scene.fog.near = c.fogNear;
      this.scene.fog.far = c.fogFar;
    }

    const { sunLight, hemiLight, rimLight, skyUniforms, sunDiscMat, cloudMat } = this.lights || {};
    if (skyUniforms) {
      skyUniforms.uSkyTop.value.copy(c.skyTop);
      skyUniforms.uSkyMid.value.copy(c.skyMid);
      skyUniforms.uSkyHorizon.value.copy(c.skyHorizon);
    }
    if (sunLight) {
      sunLight.color.copy(c.sun);
      sunLight.intensity = c.sunInt;
      sunLight.position.y = c.sunY;
    }
    if (rimLight) {
      rimLight.color.copy(c.rim);
      rimLight.intensity = c.rimInt;
    }
    if (hemiLight) {
      hemiLight.color.copy(c.hemiSky);
      hemiLight.groundColor.copy(c.hemiGround);
      hemiLight.intensity = c.hemiInt;
    }
    if (sunDiscMat) {
      sunDiscMat.color.setHex(c.night > 0.5 ? 0xe0f2fe : 0xfff3b0);
    }
    if (cloudMat) {
      cloudMat.opacity = Math.max(0.16, 0.9 - c.night * 0.62 - (this.activeWeatherId === 'foggy' ? 0.35 : 0));
    }

    this.track?.setNightIntensity?.(c.night, this.cityCfg.archGlow);
    this.track?.setSurfaceWetness?.(c.wetness);
  }

  snap(distance = 0, overrideMode = null) {
    this._computeTargetState(distance, overrideMode);
    const c = this._cur;
    const t = this._tgt;
    c.sky.copy(t.sky);
    c.skyTop.copy(t.skyTop);
    c.skyMid.copy(t.skyMid);
    c.skyHorizon.copy(t.skyHorizon);
    c.fog.copy(t.fog);
    c.sun.copy(t.sun);
    c.rim.copy(t.rim);
    c.hemiSky.copy(t.hemiSky);
    c.hemiGround.copy(t.hemiGround);
    c.sunInt = t.sunInt;
    c.hemiInt = t.hemiInt;
    c.rimInt = t.rimInt;
    c.sunY = t.sunY;
    c.night = t.night;
    c.wetness = t.wetness;
    c.fogNear = t.fogNear;
    c.fogFar = t.fogFar;
    this._applyCurrentToScene();
  }

  _updateWeatherParticles(dt, worldSpeed, playerX) {
    const w = WEATHER_PRESETS[this.activeWeatherId] || WEATHER_PRESETS.sunny;
    const wantVisible = w.particleKind !== 'none' && !this.reducedMotion;
    const targetOpacity = wantVisible ? w.particleOpacity : 0;

    this.weatherMat.opacity += (targetOpacity - this.weatherMat.opacity) * Math.min(1, dt * 3.5);
    if (this.weatherMat.opacity < 0.02) {
      this.weatherPoints.visible = false;
      return;
    }

    this.weatherPoints.visible = true;
    this.weatherMat.color.setHex(w.particleColor);
    this.weatherMat.size = w.particleKind === 'rain' ? 0.24 : w.particleKind === 'snow' ? 0.34 : 0.95;

    this._weatherTime += dt;
    const posAttr = this.weatherPoints.geometry.getAttribute('position');
    const arr = posAttr.array;
    const limit = this.activeParticleLimit;
    const zScroll = Math.max(4, worldSpeed * 0.65) * dt;

    for (let i = 0; i < limit; i++) {
      const m = this.weatherMeta[i];
      const base = i * 3;
      const sway = w.particleKind === 'snow' ? Math.sin(this._weatherTime * 2.2 + m.phase) * 1.4 : 0;
      arr[base] += (w.particleSpeedX + sway) * dt * m.speedScale;
      arr[base + 1] += w.particleSpeedY * dt * m.speedScale;
      arr[base + 2] += zScroll;

      if (arr[base + 1] < 0.1) {
        arr[base + 1] = 12.5 + Math.random() * 2;
        arr[base] = playerX + (Math.random() - 0.5) * 24;
      }
      if (arr[base + 2] > 6) {
        arr[base + 2] = -36 - Math.random() * 6;
      }
      if (arr[base] < playerX - 13) arr[base] = playerX + 12;
      if (arr[base] > playerX + 13) arr[base] = playerX - 12;
    }
    posAttr.needsUpdate = true;
  }

  /**
   * Advances smooth lighting transitions and weather particles.
   */
  update(dt, { distance = 0, worldSpeed = 0, playerX = 0, overrideMode = null } = {}) {
    this._computeTargetState(distance, overrideMode);
    const lerpAlpha = Math.min(1, 1 - Math.exp(-dt * 2.4));
    const c = this._cur;
    const t = this._tgt;

    c.sky.lerp(t.sky, lerpAlpha);
    c.skyTop.lerp(t.skyTop, lerpAlpha);
    c.skyMid.lerp(t.skyMid, lerpAlpha);
    c.skyHorizon.lerp(t.skyHorizon, lerpAlpha);
    c.fog.lerp(t.fog, lerpAlpha);
    c.sun.lerp(t.sun, lerpAlpha);
    c.rim.lerp(t.rim, lerpAlpha);
    c.hemiSky.lerp(t.hemiSky, lerpAlpha);
    c.hemiGround.lerp(t.hemiGround, lerpAlpha);
    c.sunInt += (t.sunInt - c.sunInt) * lerpAlpha;
    c.hemiInt += (t.hemiInt - c.hemiInt) * lerpAlpha;
    c.rimInt += (t.rimInt - c.rimInt) * lerpAlpha;
    c.sunY += (t.sunY - c.sunY) * lerpAlpha;
    c.night += (t.night - c.night) * lerpAlpha;
    c.wetness += (t.wetness - c.wetness) * lerpAlpha;
    c.fogNear += (t.fogNear - c.fogNear) * lerpAlpha;
    c.fogFar += (t.fogFar - c.fogFar) * lerpAlpha;

    this._applyCurrentToScene();
    this._updateWeatherParticles(dt, worldSpeed, playerX);
  }

  getActiveSummary() {
    const w = WEATHER_PRESETS[this.activeWeatherId] || WEATHER_PRESETS.sunny;
    const tm = TIME_PRESETS[this.activeTimeId] || TIME_PRESETS.afternoon;
    return {
      cityId: this.cityId,
      cityCfg: this.cityCfg,
      weatherId: w.id,
      weatherCfg: w,
      timeId: tm.id,
      timeCfg: tm,
    };
  }

  dispose() {
    this.weatherPoints?.geometry?.dispose?.();
    this.weatherMat?.dispose?.();
    this.assetLoader?.dispose?.();
  }
}
