# Metro Rush — Software Architecture Guide

**Metro Rush** (`subway-dash-3d`) is an offline-first 3D endless runner built with **Vanilla ES Modules**, **Three.js** (`^0.174.0`), **Vite** (`^6.2.0`), and a zero-dependency **Node.js `node:http` + `node:sqlite` backend**.

---

## 1. High-Level System Architecture

```mermaid
flowchart TD
  subgraph Browser["Browser Client (Vite + ES Modules)"]
    MAIN["src/main.js (App Bootstrap & Input Routing)"]
    GAME["src/game.js (Fixed-Clamped 3D Loop & Camera)"]
    PLAYER["src/player.js + animationManager.js (Kinematics & Rig Pose)"]
    TRACK["src/trackManager.js + trackRules.js (Object Pools & Solvability)"]
    ENV["src/env/ (Dynamic Cities, Weather, Time & LRU Textures)"]
    PERF["src/perf/adaptiveQuality.js (Hardware Profiling & FPS Hysteresis)"]
    AUDIO["src/audio.js (Web Audio Synth, Music Bus & Scene Ducking)"]
    UI["src/ui.js + src/ui/ (Lobby, Garage, Shop, HUD, Settings, i18n)"]
    PROG["src/progression/ (XP Engine, Achievements, Sync Queue)"]
    API["src/api/onlineClient.js (AbortController Timeout & Offline Fallback)"]
  end

  subgraph ClientStorage["Browser Persistence"]
    LS["localStorage (Save v2, Sync Queue, Ghost Path, Session Token)"]
  end

  subgraph Server["Node.js Online Services (server/)"]
    HTTP["server/app.js (CORS, Headers, 256KB Limit, RateLimiter)"]
    ROUTES["server/routes/ (auth, profileAndSync, leaderboard)"]
    SEC["server/security.js (scrypt, SHA-256 Tokens & Checksums, Telemetry Bounds)"]
    SYNC["server/services/playerDataSync.js (Normalized Table Sync & Snapshots)"]
    DB["SQLite node:sqlite (server/db/schema.sql - 8 Relational Tables)"]
  end

  MAIN --> GAME
  MAIN --> UI
  GAME --> PLAYER
  GAME --> TRACK
  GAME --> ENV
  GAME --> PERF
  UI --> PROG
  UI --> AUDIO
  UI --> API
  PROG --> API
  UI --> LS
  API -->|"/api/* (HTTPS or Vite Proxy)"| HTTP
  HTTP --> ROUTES
  ROUTES --> SEC
  ROUTES --> SYNC
  SYNC --> DB
```

---

## 2. Core Design Principles

### 2.1 Shared Engine Across Desktop, Tablet & Mobile
Rather than duplicating separate mobile and desktop codebases, **one Three.js engine** ([src/game.js](src/game.js)) adapts dynamically via [src/perf/adaptiveQuality.js](src/perf/adaptiveQuality.js):
- **Responsive Camera Framing (`computeResponsiveCameraParams`):** Detects narrow portrait viewports (`aspect < 0.92`) and smoothly widens vertical FOV (`+7.5°` max) and pulls chase `Z/Y` offsets back so all 3 subway lanes remain visible.
- **Unified Input Handling ([src/main.js](src/main.js)):** Combines single-press `keydown` handlers, pointer-ID-isolated touch swipes (`pointerdown`/`move`/`up`/`cancel`), double-tap hoverboard activation, and auto-pause on `visibilitychange`, `blur`, and `orientationchange`.
- **Safe Areas & Adaptive CSS ([src/style.css](src/style.css)):** Applies 4-edge `env(safe-area-inset-*)` padding plus breakpoints for mobile portrait (`< 640px`), mobile landscape (`max-height: 540px`), and tablet (`640px–1024px`).

### 2.2 Offline-First Progression & Sync Flow

```mermaid
sequenceDiagram
  participant User
  participant UI as UIManager / saveStore
  participant Sync as ProgressionSyncManager
  participant Client as OnlineServicesClient
  participant API as Node HTTP API + SQLite

  User->>UI: Complete Run / Claim Reward
  UI->>UI: sanitizeSaveData + persistSaveToStorage (localStorage)
  UI->>Sync: enqueueChange("save")

  alt Signed In and Network Reachable
    Sync->>Client: syncCrossDevice(save, baseVersion)
    Client->>API: POST /api/sync (Bearer / HttpOnly Cookie)
    API->>API: validateAndSanitizeCloudSave + SHA-256 checksum
    API->>API: mergeProgressionSaves(clientSave, serverSave)
    API-->>Client: 200 { synced: true, version, save, stats }
    Client-->>Sync: Update cloudVersion & clear queue
  else Offline or Gateway 502/503/504
    Client-->>Sync: { unreachable: true }
    Sync->>Sync: Retain queued change in metro-rush-sync-queue-v1
    Note over UI,Sync: Auto-retries automatically on browser "online" event
  end
```

### 2.3 Real-Time Frame Loop Execution Order (`Game._step`)

```mermaid
flowchart LR
  RAF["requestAnimationFrame"] --> CLAMP["Clamp dt <= 0.05s & Track Rolling FPS"]
  CLAMP --> TIMESCALE["Apply Focus TimeScale (0.45x / 1.0x)"]
  TIMESCALE --> POWER["Update PowerUpManager Timers"]
  POWER --> PLAYER["Step Player Kinematics + CharacterAnimationManager"]
  PLAYER --> TRACK["Scroll Pooled Chunks, Coins, Vaults & Rivals"]
  TRACK --> ENV["Interpolate City/Weather Lighting & Particles"]
  ENV --> COLLIDE["Check Collectibles, Near-Misses & Obstacle AABBs"]
  COLLIDE --> CAM["Update Chase/Low/FP Camera + Curve Shader Origin"]
  CAM --> HUD["Push Throttled HUD Snapshot -> UIManager"]
```

---

## 3. Directory & Module Inventory

| Area | Key Files | Responsibilities |
| --- | --- | --- |
| **Bootstrap & Controls** | [src/main.js](src/main.js) | Instantiates Audio/UI/Game, binds keyboard/pointer inputs, guards Vercel analytics on local/LAN hosts, triggers lifecycle `dispose()`. |
| **3D Engine** | [src/game.js](src/game.js), [src/player.js](src/player.js), [src/trackManager.js](src/trackManager.js), [src/ghostRunner.js](src/ghostRunner.js) | WebGL scene, `Horizon Curve` shader (`src/textures.js`), chunk/obstacle/coin pooling, collision detection, Ghost playback. |
| **Domain Logic Helpers** | [src/gameplay/trackRules.js](src/gameplay/trackRules.js), [src/powerUpManager.js](src/powerUpManager.js), [src/catalog.js](src/catalog.js) | Pure math/rules: difficulty scaling, 3-lane chunk solvability checks, near-miss scoring, ghost delta interpolation, item catalog. |
| **Environment & Quality** | [src/env/environmentConfigs.js](src/env/environmentConfigs.js), [src/env/environmentAssets.js](src/env/environmentAssets.js), [src/env/environmentManager.js](src/env/environmentManager.js), [src/perf/adaptiveQuality.js](src/perf/adaptiveQuality.js) | 5 cities, 4 weathers, 4 times of day, LRU texture cache, wet surfaces, adaptive FPS tiering. |
| **Audio & Animation** | [src/audio.js](src/audio.js), [src/animation/animationManager.js](src/animation/animationManager.js) | Dual-bus procedural Web Audio SFX/music synthesizer; zero-allocation skeletal state machine. |
| **Progression & UI** | [src/progression/progressionEngine.js](src/progression/progressionEngine.js), [src/progression/syncManager.js](src/progression/syncManager.js), [src/ui/saveStore.js](src/ui/saveStore.js), [src/ui/components.js](src/ui/components.js), [src/ui/i18n.js](src/ui/i18n.js), [src/ui.js](src/ui.js) | XP, achievements, daily/weekly challenges, localization (`en`/`hi`/`es`), save sanitization, dialogs & HUD. |
| **Online API Client** | [src/api/onlineClient.js](src/api/onlineClient.js) | Timeout-guarded JSON fetch wrapper with automatic proxy/offline handling. |
| **Backend Server** | [server/index.js](server/index.js), [server/app.js](server/app.js), [server/security.js](server/security.js), [server/middleware/rateLimit.js](server/middleware/rateLimit.js), [server/db/database.js](server/db/database.js), [server/routes/](server/routes/), [server/services/playerDataSync.js](server/services/playerDataSync.js) | Stateless HTTP routing, scrypt auth, run validation, transactional SQLite sync, Global/Weekly/Monthly leaderboards. |

---

## 4. Architectural Constraints & Incremental Refactoring Roadmap

Auditing the codebase identified the following architectural trade-offs and incremental priorities (preserving existing runtime behavior across every step):

1. **Extract `shared/` Domain Package & Fix `upgrades` Sync Key:**
   Currently `server/` imports validation and progression schemas from `src/ui/saveStore.js`, `src/catalog.js`, and `src/progression/*`, and `mergeProgressionSaves()` references `upgradeLevels` while persisted saves store power-ups in `save.upgrades`. Moving pure shared schemas into `shared/` enforces strict client/server boundary separation and fixes multi-device upgrade merging.
2. **Decompose `src/ui.js` (`4,911` lines):**
   Extract save mutations into a DOM-free observable store and split screen rendering (`Shop`, `Garage`, `Missions`, `Events`, `Profile`, `Leaderboard`, `Settings`, `HUD`) into focused view modules with reusable safe-DOM card components.
3. **Add Incremental Static Type Checking (`jsconfig.json` + `checkJs`):**
   Adopt JSDoc-checked interfaces across save objects, HUD snapshots, and API responses without rewriting stable engine code.
4. **Introduce Storage Repository Abstraction (`server/repositories/`):**
   Wrap SQLite queries behind repository adapters (`SqliteAdapter` locally, async `PostgresAdapter` for cloud serverless hosts such as Vercel + Neon) and add server-issued `runToken` attestation (`POST /api/runs/start`).
5. **Extract 3D Mesh Factories & Code-Split Secondary Modals:**
   Move procedural mesh construction out of `Player` and `TrackManager` into `src/meshes/` and dynamically load secondary UI dialogs to trim the initial mobile JS bundle.
