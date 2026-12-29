# Metro Rush — Performance Report

A factual summary of measured build metrics, test run timings, WebGL pooling capacities, adaptive quality behavior, and remaining performance optimization opportunities observed in the repository.

---

## 1. Measured Production Bundle (`vite build`)

Observed from `npm run build` (`vite v6.4.6`, `target: 'esnext'`, manual Three.js vendor split in [vite.config.js](vite.config.js)):

| Output Artifact | Raw Size | Gzip Size | Notes |
| --- | --- | --- | --- |
| `dist/index.html` | `46.54 kB` | `9.19 kB` | Application shell & pre-rendered UI dialogs |
| `dist/assets/index-*.css` | `55.34 kB` | `11.54 kB` | Responsive layout, HUD, dark theme & safe-area CSS |
| `dist/assets/index-*.js` | `402.00 kB` | `108.20 kB` | Game loop, Three.js scene builders, UI & progression |
| `dist/assets/three-*.js` | `513.96 kB` | `130.95 kB` | Three.js `^0.174.0` vendor bundle (triggers Vite `>500 kB` warning) |
| **Total `dist/` Footprint** | **`~1.0 MB`** | **`259.88 kB`** | `29 modules transformed`, built in **`691ms`** |

---

## 2. Automated Verification & Browser E2E Measurements

Observed from `npm test` (`node --test tests/*.test.js` on Node `v24.15.0` & headless Google Chrome SwiftShader WebGL):

- **Total Automated Tests:** **`29 / 29` passing** (`0` failed, `0` skipped, total runtime **`38.39s`**).
- **Live Headless Chromium E2E ([tests/browser.e2e.test.js](tests/browser.e2e.test.js)):**
  - Full Online Menu -> All Dialogs -> Registration -> Live Run -> Touch Swipe & Orientation Rotation -> Refresh (`~27.79s` software SwiftShader E2E).
  - Offline / Unreachable Backend (`502` fallback) local playability verification (`~10.51s`).
  - Zero uncaught exceptions (`Runtime.exceptionThrown === 0`), zero console errors, zero unexpected `>= 500` API responses, and zero horizontal overflow (`scrollWidth <= innerWidth`) verified across `1440x900`, `768x1024`, `375x812`, and `812x375`.

---

## 3. Runtime GPU & CPU Optimization Design

### 3.1 Pre-Allocated Pools & Instanced Draw Calls
- **Coins (`MAX_COINS = 240`):** Rendered using 3 `THREE.InstancedMesh` batches (`coinFace`, `coinBevel`, `coinGlint` in [src/trackManager.js](src/trackManager.js)), collapsing up to 240 spinning multi-part coins into 3 GPU draw calls.
- **Particles (`PARTICLE_POOL_SIZE = 128`):** Rendered via one `THREE.InstancedMesh` in [src/game.js](src/game.js) with reusable `THREE.Color` & transform helpers.
- **Obstacles & Track Recycling:** `NUM_CHUNKS = 5` track chunks (`CHUNK_LENGTH = 36`) recycle continuously behind camera (`RECYCLE_Z = 24`); `76` pooled obstacles (`14` stationary trains, `8` moving trains, `16` low barriers, `14` high barriers, `12` double barriers, `6` grind rails, `6` mystery gates) toggle visibility without scene graph allocations.
- **Weather Particles:** Fixed `Float32Array(240 * 3)` vertex buffer using `geometry.setDrawRange(0, activeParticleLimit)` ([src/env/environmentManager.js](src/env/environmentManager.js)) scaled per quality tier (`30–220`).
- **Horizon Curvature Shader Sharing:** `applyHorizonCurve()` ([src/textures.js](src/textures.js)) uses `customProgramCacheKey = () => 'horizon-curve-v1'` so Three.js shares compiled shader programs across materials.
- **Bounded City Texture Cache:** `EnvironmentAssetLoader` ([src/env/environmentAssets.js](src/env/environmentAssets.js)) retains at most `MAX_CITY_CACHE = 2` generated `512x256` skyline `CanvasTexture`s (mipmaps disabled) and disposes evicted GPU textures cleanly.

### 3.2 Adaptive Hardware Quality Controller (`src/perf/adaptiveQuality.js`)

| Tier | Trigger Condition | DPR Cap | Shadows | Texture Scale | Particle Scale | Weather Density |
| --- | --- | --- | --- | --- | --- | --- |
| **`high`** | Default desktop (`cores > 2`, `RAM > 2 GB`) | `2.0x` | Enabled | `1.0` | `1.0` | `1.0` |
| **`balanced`** | Coarse mobile (`cores <= 4` or `RAM <= 4 GB`), or `3` samples `< 46 FPS` | `1.5x` | Enabled | `0.75` | `0.65` | `0.58` |
| **`performance`** | Low-end (`cores <= 2` or `RAM <= 2 GB`), or sustained `< 46 FPS` | `1.0x` | Disabled | `0.5` | `0.35` | `0.25` |

Hysteresis cooldowns (`4s` down from `high`, `6s–8s` to step up after `10` samples `>= 57 FPS`) prevent frame-rate mode thrashing. Coarse pointers and `prefers-reduced-motion` further scale particles cleanly.

### 3.3 Frame Loop & DOM Update Optimizations
- **Delta-Time Clamp:** Caps frame delta `dt <= 0.05s` (`src/game.js`) to prevent huge position jumps or missed collision planes after tab switching.
- **HUD String Diffing:** `UIManager.updateHud()` caches previous score, multiplier, coins, distance, and active bar keys (`_hudCache`), writing DOM nodes only when rendered text actually changes.
- **Explicit Lifecycle Cleanup:** `Game.dispose()`, `TrackManager.dispose()`, `EnvironmentManager.dispose()`, and `AudioManager.dispose()` free GPU geometries, materials, procedural `CanvasTexture`s, timers, and `AbortController`-managed DOM listeners.

---

## 4. Measured Bottlenecks & Next Optimization Targets

1. **Bundle Chunk Size Warning:** `three-*.js` (`513.96 kB` raw) exceeds Vite's default `500 kB` chunk threshold, and non-gameplay UI modals (`Leaderboard`, `Profile Cloud`, `Save Backup`) load eagerly inside `index-*.js` (`402.00 kB`). Dynamic `import()` on secondary dialogs will reduce initial mobile JS parse time.
2. **UI List DOM Churn:** Shop, Garage (`ME`), Missions, and Events tabs currently call `replaceChildren()` + `.innerHTML` templates on filter/tab switches instead of diffed node reuse.
3. **Leaderboard CTE Scaling:** `ROW_NUMBER() OVER (...)` aggregates across `leaderboard_runs` per request ([server/routes/leaderboard.js](server/routes/leaderboard.js)). Pre-computing materialized user bests or incremental rollup tables would become necessary once run logs exceed tens of thousands of rows.
4. **Hardware Device Benchmarking Status:** Live WebGL tests here executed in headless Google Chrome via CPU-backed SwiftShader ANGLE; physical iOS Safari / Android mobile GPU frame-time telemetry has not yet been profiled in this test environment.
