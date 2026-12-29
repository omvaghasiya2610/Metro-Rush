import * as THREE from 'three';
import { getCityConfig } from './environmentConfigs.js';

const MAX_CITY_CACHE = 2;

/**
 * Lazy procedural asset generator & bounded LRU cache for City Environment textures.
 * Generates compact 512x256 city horizon silhouettes and disposes evicted GPU textures cleanly.
 */
export class EnvironmentAssetLoader {
  constructor() {
    /** @type {Map<string, { skylineTexture: THREE.CanvasTexture, landmarkStyle: string }>} */
    this.cache = new Map();
    /** @type {THREE.CanvasTexture | null} */
    this.weatherParticleTex = null;
  }

  getWeatherParticleTexture() {
    if (this.weatherParticleTex) return this.weatherParticleTex;
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(32, 32, 3, 32, 32, 28);
      grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
      grad.addColorStop(0.45, 'rgba(224, 242, 254, 0.72)');
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 64, 64);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.weatherParticleTex = tex;
    return this.weatherParticleTex;
  }

  /**
   * Lazily generates & caches compact city skyline backdrop texture for `cityId`.
   * Evicts oldest entries beyond `MAX_CITY_CACHE` and disposes GPU textures.
   * @param {string} cityId
   */
  loadCityAssets(cityId) {
    const cfg = getCityConfig(cityId);
    if (this.cache.has(cfg.id)) {
      const hit = this.cache.get(cfg.id);
      this.cache.delete(cfg.id);
      this.cache.set(cfg.id, hit);
      return hit;
    }

    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');

    if (ctx) {
      ctx.clearRect(0, 0, 512, 256);

      // Subtle atmospheric glow base band
      const glow = ctx.createLinearGradient(0, 120, 0, 256);
      glow.addColorStop(0, 'rgba(255, 255, 255, 0)');
      glow.addColorStop(1, `${cfg.skylineAccent}30`);
      ctx.fillStyle = glow;
      ctx.fillRect(0, 120, 512, 136);

      // Draw city-specific architectural skyline silhouette
      ctx.fillStyle = cfg.skylinePrimary;
      if (cfg.landmarkStyle === 'domes') {
        // Mumbai inspired: coastal towers + curved sea-link / heritage domes
        for (let x = 0; x < 512; x += 38) {
          const h = 70 + ((x * 13) % 85);
          ctx.fillRect(x, 256 - h, 30, h);
          ctx.beginPath();
          ctx.arc(x + 15, 256 - h, 14, Math.PI, 0);
          ctx.fill();
        }
      } else if (cfg.landmarkStyle === 'spires') {
        // Tokyo inspired: sleek cyber towers + antenna masts + neon horizontal blocks
        for (let x = 0; x < 512; x += 32) {
          const h = 85 + ((x * 19) % 120);
          ctx.fillRect(x, 256 - h, 26, h);
          if (x % 64 === 0) ctx.fillRect(x + 11, 256 - h - 26, 3, 26);
        }
      } else if (cfg.landmarkStyle === 'clocktower') {
        // London inspired: stepped gables, bridge truss arc, tall clock tower
        for (let x = 0; x < 512; x += 44) {
          const h = x === 220 ? 185 : 70 + ((x * 7) % 70);
          ctx.fillRect(x, 256 - h, 34, h);
          ctx.beginPath();
          ctx.moveTo(x, 256 - h);
          ctx.lineTo(x + 17, 256 - h - 24);
          ctx.lineTo(x + 34, 256 - h);
          ctx.closePath();
          ctx.fill();
        }
      } else if (cfg.landmarkStyle === 'needle') {
        // Dubai inspired: soaring tapered needles & sail silhouettes
        for (let x = 0; x < 512; x += 40) {
          const h = x === 240 ? 215 : 85 + ((x * 11) % 95);
          ctx.beginPath();
          ctx.moveTo(x, 256);
          ctx.lineTo(x + 18, 256 - h);
          ctx.lineTo(x + 36, 256);
          ctx.closePath();
          ctx.fill();
        }
      } else {
        // New York inspired: Art-Deco stepped towers
        for (let x = 0; x < 512; x += 36) {
          const h = 95 + ((x * 17) % 110);
          ctx.fillRect(x, 256 - h, 30, h);
          ctx.fillRect(x + 6, 256 - h - 18, 18, 18);
          ctx.fillRect(x + 13, 256 - h - 34, 4, 16);
        }
      }

      // Lit skyline windows & neon horizon strip (low-draw GPU friendly baked dots)
      ctx.fillStyle = cfg.skylineAccent;
      for (let x = 8; x < 504; x += 14) {
        const yBase = 170 + ((x * 23) % 62);
        ctx.fillRect(x, yBase, 4, 5);
        ctx.fillRect(x + 4, yBase + 14, 4, 5);
      }
    }

    const skylineTexture = new THREE.CanvasTexture(canvas);
    skylineTexture.colorSpace = THREE.SRGBColorSpace;
    skylineTexture.generateMipmaps = false;
    skylineTexture.minFilter = THREE.LinearFilter;

    const bundle = {
      id: cfg.id,
      skylineTexture,
      landmarkStyle: cfg.landmarkStyle,
    };

    if (this.cache.size >= MAX_CITY_CACHE) {
      const oldestKey = this.cache.keys().next().value;
      const oldBundle = this.cache.get(oldestKey);
      this.cache.delete(oldestKey);
      oldBundle?.skylineTexture?.dispose?.();
    }

    this.cache.set(cfg.id, bundle);
    return bundle;
  }

  dispose() {
    for (const bundle of this.cache.values()) {
      bundle?.skylineTexture?.dispose?.();
    }
    this.cache.clear();
    this.weatherParticleTex?.dispose?.();
    this.weatherParticleTex = null;
  }
}
