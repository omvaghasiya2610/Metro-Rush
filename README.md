# Metro Rush 3D

**Offline-First Full-Stack 3D Endless Runner built with Three.js, Vite, Vanilla ES Modules, Web Audio Synthesis & Node.js + SQLite.**

[![Live Demo](https://img.shields.io/badge/Live_Demo-metro--rush--runner--nu.vercel.app-00f5d4?style=for-the-badge)](https://metro-rush-runner-nu.vercel.app/)
[![Tests](https://img.shields.io/badge/Tests-29%2F29_Passing-22c55e?style=for-the-badge)](tests/)
[![Three.js](https://img.shields.io/badge/Three.js-0.174.0-black?style=for-the-badge&logo=three.js)](package.json)
[![Node.js](https://img.shields.io/badge/Node.js-24%2B_ES_Modules-339933?style=for-the-badge&logo=node.js)](server/index.js)

---

## 1. Project Overview

**Metro Rush** is a stylized 3D urban subway endless runner inspired by arcade lane-runners, engineered without heavy frontend or backend frameworks. It runs smoothly in desktop and mobile browsers via WebGL (Three.js), features an adaptive hardware quality scaler, synthesizes all sound effects and adaptive background music purely through the Web Audio API, and optionally pairs with a zero-dependency Node.js + SQLite backend for accounts, cloud saves, cross-device merging, and server-validated leaderboards—while remaining **100% playable offline**.

---

## 2. Live Demo

- **Hosted Frontend:** **[https://metro-rush-runner-nu.vercel.app/](https://metro-rush-runner-nu.vercel.app/)**
- **Source Repository:** **[https://github.com/omvaghasiya2610/Metro-Rush](https://github.com/omvaghasiya2610/Metro-Rush)**

> **Note on Hosting Modes:** The Vercel deployment hosts the complete client game, `localStorage` progression, Ghost Runner, 3D Character/Hoverboard showcase, dynamic cities, Web Audio engine, and Vercel Web Analytics / Speed Insights. Full multi-user SQLite cloud saves & leaderboards run via the included local/self-hosted Node.js backend (`npm run server`, proxied through `/api` in [vite.config.js](vite.config.js)).

---

## 3. Screenshots

| Desktop Lobby (Cinematic 3D Subway) | Active 3-Lane Gameplay & Hoverboard HUD |
| :---: | :---: |
| ![Metro Rush Desktop Main Menu](docs/media/menu-desktop.png) | ![Metro Rush Active Gameplay](docs/media/gameplay-desktop.png) |

| 3D Character & Hoverboard Showcase (`GARAGE`) | Responsive Mobile Portrait (`390x844`) |
| :---: | :---: |
| ![Metro Rush 3D Garage Showcase](docs/media/garage-showcase.png) | ![Metro Rush Mobile Portrait View](docs/media/mobile-portrait.png) |

---

## 4. Gameplay Video

- **[Watch Live WebGL Canvas Gameplay Clip (WebM, 229 KB)](docs/media/gameplay-demo.webm)** — captured directly from the running `<canvas id="game-canvas">` via Chrome `captureStream` + `MediaRecorder` showing lane switching, jumping, barrier slides, and Hoverboard shockwave aura.

*(Tip for GitHub presentation: click **Edit README** on GitHub and drag-and-drop `docs/media/gameplay-demo.webm` or an `.mp4` conversion into the Markdown editor if you want GitHub's native inline video player widget.)*

---

## 5. Features

- **Core 3-Lane Arcade Gameplay & Game Feel:**
  - Smooth cubic-eased lane switching (`-1`, `0`, `1`), input buffering (`jump`, `lane`, `roll`), coyote time (`80ms`), fast-fall air slams, hoverboard double-tap/hotkey shields, and **Inspector + Dog** chase/stumble/catch states.
  - **Focus Slow-Motion (`F`):** Charged by near-miss dodge combos (`up to x8`), smoothly slowing simulation `timeScale` to `0.45x`.
  - **Ghost Runner:** Records personal-best trajectories at `10 Hz` (`MAX_SAMPLES = 2400`) and replays a translucent cyan ghost with live distance split deltas.
  - **3 Switchable Cameras (`C`):** Chase Cam, Low Action Cam, and First-Person Cam, plus Photo Mode orbital capture & highlight export.
- **Procedural Tracks, Modes & Worlds:**
  - Object-pooled chunk generator (`NUM_CHUNKS = 5`) with climbable train ramps, oncoming trains, low/high/double barriers, elevated rail-grinding beams, timed flashing Mystery Gates, Secret Tunnel Vault portals, and track-side Rival distance banners.
  - **Dynamic Environment Manager:** 5 themed cities (*Mumbai, Tokyo, London, Dubai, New York*), 4 weather modes (*Sunny, Rainy, Snowy, Foggy*), and 4 lighting phases (*Morning, Afternoon, Sunset, Night*) with wet track reflections and bounded LRU city skyline textures.
  - **4 Run Modes:** *Classic*, *Coin Rush*, *No-Board Sprint*, and *Train-Roof Only*.
- **Meta-Progression, Economy & Localization:**
  - Playable runners with token unlocks & color-way outfits, 3D Hoverboards with per-board key-unlockable perks (*Super Jump, Double Jump, Smooth Drift, Speed Up, Zap Sideways, Stay Low, Board Magnet, Rail Sparks*).
  - **XP & Leveling**, **15 Achievements** (5 categories), **4 Daily Challenges**, **Weekly Missions**, **Daily Word Hunt**, **Season Pass**, **Collection Albums**, JSON Backup Export/Import, and Runtime UI Translations (`en` / `hi` / `es`).
- **Online Services (Offline-First):**
  - User registration/login, profile editing, versioned cloud save + rollback snapshots (up to `10`), monotonic cross-device sync, server-validated run submissions, and paginated Global / Weekly / Monthly leaderboards.
- **Audio, Animation & Accessibility:**
  - Dual-bus procedural Web Audio API SFX & adaptive music synthesizer (separate Music/SFX sliders & mute controls, surface-aware track/roof footsteps, scene ducking, duplicate cooldowns).
  - Zero-allocation skeletal animation state machine, Reduced Motion / Reduced Screen FX toggles, Left-Handed HUD flip, Desktop Shortcut Guide (`?` / `F1`), and 4-edge mobile safe-area layout.

---

## 6. Technology Stack

| Layer | Technology | Version / Standard |
| --- | --- | --- |
| **3D Graphics** | Three.js (`MeshStandardMaterial`, `InstancedMesh`, `PMREMGenerator`, GLSL `onBeforeCompile`) | `^0.174.0` |
| **Frontend Runtime** | Vanilla JavaScript (ES Modules), HTML5 `<dialog>`, CSS Custom Properties & Safe-Areas | ES2023+ |
| **Build Tool** | Vite (dev server with `/api` proxy + Rollup production bundling) | `^6.2.0` |
| **Audio Engine** | Procedural Web Audio API (`OscillatorNode`, `BiquadFilterNode`, `GainNode` music/SFX buses) | Browser Native |
| **Backend Server** | Node.js HTTP server (`node:http`, `node:crypto`), zero external npm runtime deps | Node `v24+` |
| **Database** | SQLite 3 (`node:sqlite` `DatabaseSync`, WAL mode, `PRAGMA foreign_keys = ON`) | Built-in Node `v24+` |
| **Telemetry (Hosted)** | `@vercel/analytics` (`^2.0.1`), `@vercel/speed-insights` (`^2.1.1`) *(gated off localhost/LAN)* | Hosted / Production |
| **Testing** | Built-in Node test runner (`node:test`) + `node:assert` + Chrome DevTools CDP WebGL E2E | Built-in Node `v24+` |

---

## 7. System Architecture

```mermaid
flowchart TD
  subgraph Client["Browser Client (Vite + Vanilla ES Modules + Three.js)"]
    MAIN["src/main.js (Bootstrap, Keyboard/Touch/Orientation Events)"]
    GAME["src/game.js (Fixed-Clamped Loop, Camera, Particles, Horizon Shader)"]
    TRACK["src/trackManager.js + trackRules.js (Object Pools & Chunk Validation)"]
    PLAYER["src/player.js + animationManager.js (Kinematics & Rig Pose)"]
    ENV["src/env/ (Cities, Weather, Time & LRU Texture Cache)"]
    PERF["src/perf/adaptiveQuality.js (FPS Hysteresis & Portrait Framing)"]
    AUDIO["src/audio.js (Web Audio Synth & Music Bus)"]
    UI["src/ui.js + src/ui/ (HUD, Garage, Shop, Progression, i18n)"]
    SYNC["src/progression/ (XP Engine, CRDT Merge & Sync Queue)"]
    API_C["src/api/onlineClient.js (5s Timeout & 502 Offline Fallback)"]
  end

  subgraph Server["Node.js Online Services (server/)"]
    APP["server/app.js (CORS, Security Headers, 256KB Cap, RateLimiter)"]
    ROUTES["server/routes/ (auth, profileAndSync, leaderboard)"]
    SEC["server/security.js (scrypt, SHA-256 Tokens, Physics Bounds)"]
    SVC["server/services/playerDataSync.js (Normalized Projection & Snapshots)"]
    DB["SQLite (server/db/schema.sql - 8 Relational Tables)"]
  end

  MAIN --> GAME
  MAIN --> UI
  GAME --> PLAYER
  GAME --> TRACK
  GAME --> ENV
  GAME --> PERF
  UI --> SYNC
  UI --> AUDIO
  UI --> API_C
  SYNC --> API_C
  API_C -->|"/api/* (HTTPS / Vite Proxy)"| APP
  APP --> ROUTES
  ROUTES --> SEC
  ROUTES --> SVC
  SVC --> DB
```

For full sequence diagrams, dependency analysis, and incremental refactoring priorities, see **[ARCHITECTURE.md](ARCHITECTURE.md)**.

---

## 8. Project Structure

```text
.
├── index.html                        # App shell, canvas, HUD, and native HTML <dialog> modals
├── vite.config.js                    # Vite config, /api -> :8787 proxy, Three.js manual chunk
├── package.json                      # Scripts (dev, server, build, preview, test, test:e2e)
├── Play Metro Rush.command           # One-click macOS LAN dev launcher (Desktop + Mobile Wi-Fi URL)
├── .env.example                      # Safe environment variable template (zero secrets)
├── public/                           # PWA manifest (manifest.webmanifest) and vector icon (icon.svg)
├── docs/
│   ├── API.md                        # Concise API summary
│   └── media/                        # Captured desktop, showcase, mobile screenshots & WebM clip
├── src/
│   ├── main.js                       # Entry point, input routing, Analytics guard, pagehide teardown
│   ├── game.js                       # Three.js scene, camera modes, hit-stop, Focus, trails, particles
│   ├── player.js                     # Procedural runner rig, Inspector chaser, jump/slam/buffering physics
│   ├── trackManager.js               # Object-pooled chunks, trains, barriers, coins, power-ups, vaults
│   ├── textures.js                   # Horizon curvature shader hook & scaled procedural CanvasTextures
│   ├── audio.js                      # Procedural Web Audio API SFX + adaptive music bus + ducking
│   ├── powerUpManager.js             # Timed buffs, board perks & score multiplier math
│   ├── ghostRunner.js                # 10 Hz trajectory recorder & translucent Ghost playback
│   ├── catalog.js                    # Characters, outfits, boards, shop packs, modes, seeded missions
│   ├── ui.js                         # Screens, dialogs, 60 Hz HUD diffing, online auth UI
│   ├── style.css                     # Responsive CSS, breakpoints, 4-edge safe-area-insets
│   ├── animation/animationManager.js # Zero-allocation character joint pose state machine
│   ├── api/onlineClient.js           # Timeout-guarded HTTP client with graceful offline fallback
│   ├── env/                          # Modular City, Weather, Time-of-Day & LRU skyline asset loader
│   ├── gameplay/trackRules.js        # Dynamic difficulty, chunk solvability validator, ghost split math
│   ├── perf/adaptiveQuality.js       # Hardware detection, rolling FPS tiering & viewport math
│   ├── progression/                  # Verified run XP, 15 achievements, daily challenges & CRDT merge
│   └── ui/                           # Save sanitization (`saveStore.js`), modal helpers, `en/hi/es` i18n
├── server/
│   ├── index.js                      # Standalone HTTP server launcher & SIGINT/SIGTERM shutdown
│   ├── app.js                        # Router, CORS, security headers, 256 KB body limit, rate limiter
│   ├── security.js                   # scrypt auth, SHA-256 checksums, physics telemetry validator
│   ├── db/                           # SQLite initialization (`WAL`, FKs) & 8-table `schema.sql`
│   ├── middleware/rateLimit.js       # Bounded sliding-window per-IP rate limiter
│   ├── routes/                       # `auth.js`, `profileAndSync.js`, `leaderboard.js`
│   └── services/playerDataSync.js    # Normalized stat projection, snapshot rotation, daily init
└── tests/                            # 8 automated Node unit, SQLite integration & Chromium E2E suites
```

---

## 9. Installation Instructions

### Prerequisites
- **Node.js `v24.0.0+`** (uses native `node:sqlite` and `node:test`)
- **npm** (`10+`)
- Optional for live E2E browser suite: **Google Chrome** on macOS (`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`)

### Quick Start
```bash
git clone https://github.com/omvaghasiya2610/Metro-Rush.git
cd Metro-Rush
npm install
```

Run both frontend and backend locally:
```bash
# Terminal 1 — Start backend API + SQLite at ./data/metro-rush.sqlite
npm run server

# Terminal 2 — Start Vite dev server on http://localhost:5173 (proxies /api/* -> :8787)
npm run dev
```

*macOS convenience:* Double-click [Play Metro Rush.command](Play%20Metro%20Rush.command) to auto-detect your LAN IP and open the game on both Mac and mobile phones on the same Wi-Fi.

---

## 10. Environment Setup

Copy `.env.example` to `.env` if customizing ports, database path, or cross-origin hosting:

```bash
cp .env.example .env
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | Backend API HTTP port (`server/index.js`) |
| `HOST` | `0.0.0.0` | Backend bind host |
| `METRO_DB_PATH` | `./data/metro-rush.sqlite` | SQLite file path (`:memory:` for ephemeral test runs) |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed origin for cross-origin cookie/Bearer requests |
| `NODE_ENV` | `development` | Enables `Secure` attribute on `metro_session` cookie when `production` |
| `METRO_API_URL` | `http://127.0.0.1:8787` | Vite dev server `/api` proxy target ([vite.config.js](vite.config.js)) |
| `VITE_API_BASE` | `/api` | Optional client API base URL override when API is on a separate host |

Never prefix server secrets with `VITE_`; `.env` and `.env.*` (except `.env.example`) are ignored via [.gitignore](.gitignore).

---

## 11. API Documentation

Full endpoint specifications, schemas, optimistic concurrency rules (`409 VERSION_CONFLICT`), physics limits, and cURL examples are documented in:
- **[API_DOCUMENTATION.md](API_DOCUMENTATION.md)** (Complete endpoint reference covering all `18` HTTP handlers across Auth, Profile/Stats, Cloud Save & Snapshots, Cross-Device Sync, Achievements, Daily Challenges, Verified Runs & Leaderboards)
- **[docs/API.md](docs/API.md)** (Quick backend summary)

---

## 12. Database Design

Metro Rush uses an **8-table normalized SQLite schema** ([server/db/schema.sql](server/db/schema.sql)) enforcing foreign-key cascades (`ON DELETE CASCADE`), `COLLATE NOCASE UNIQUE` handles, non-negative `CHECK` invariants, monotonic snapshot history (latest `10` retained), and 4 composite descending leaderboard indexes.

See **[DATABASE_DESIGN.md](DATABASE_DESIGN.md)** for the complete Entity-Relationship Diagram and transaction model.

---

## 13. Testing Instructions

```bash
# Run syntax validation + production build + all 29 unit, integration & browser E2E tests
npm run build && npm test

# Run standalone browser E2E suite after building dist/
npm run test:e2e
```

| Test Suite | Coverage |
| --- | --- |
| [tests/gameplay.test.js](tests/gameplay.test.js) | Difficulty curves, chunk solvability validation, near-miss math, Ghost split, power-ups, single-hit collision |
| [tests/environment.test.js](tests/environment.test.js) | 5 cities, 4 weathers, 4 time modes, LRU texture eviction, wet surfaces, ambient audio fade |
| [tests/progression.test.js](tests/progression.test.js) | Verified run XP bounds, progressive levels, 5 achievement categories, daily challenge dedup, sync merge |
| [tests/online.test.js](tests/online.test.js) | Registration/scrypt login, token revocation, physics cheat rejection (`422`), leaderboards, `409` conflicts |
| [tests/responsive.test.js](tests/responsive.test.js) | Viewport classification, portrait FOV boost, adaptive FPS hysteresis, touch swipe & safe-area CSS |
| [tests/audioAndAnim.test.js](tests/audioAndAnim.test.js) | Music/SFX volume & mutes, scene audio transitions, duplicate cue cooldown, 8 animation states |
| [tests/qaComprehensive.test.js](tests/qaComprehensive.test.js) | Corrupted `localStorage` recovery, Garage/Shop/Backup UI flows, HTML-to-JS & API route parity |
| [tests/browser.e2e.test.js](tests/browser.e2e.test.js) | Headless Google Chrome SwiftShader WebGL E2E (online registration, UI modals, run start, touch/rotation, offline fallback) |

**Latest Verified Output:** **`29 / 29` tests passing** (`0` failed, `0` skipped, `38.39s` total including headless Chromium E2E).

---

## 14. Performance Information

- **Production Bundle (`vite build`):** `dist/index.html` (`46.54 kB`), CSS (`55.34 kB`), App JS (`402.00 kB` raw / `108.20 kB` gzip), Three.js chunk (`513.96 kB` raw / `130.95 kB` gzip) — total `dist/` `~1.0 MB` (`29 modules transformed` in `691ms`).
- **Frame-Time Discipline:** `InstancedMesh` coins (`240` slots in 3 draw calls), `InstancedMesh` particles (`128` slots), pooled obstacles (`76` pre-built meshes), recycled chunks (`5`), bounded weather particles (`30–220` via `setDrawRange`), LRU skyline textures (`max 2`), cached HUD strings (`_hudCache`), and rolling FPS auto-tiering (`AdaptiveQualityController`).

See **[PERFORMANCE_REPORT.md](PERFORMANCE_REPORT.md)** and **[DSA_ANALYSIS.md](DSA_ANALYSIS.md)** for measured breakdowns and Big-O complexity tables.

---

## 15. Technical Challenges & Solutions

| Challenge | Solution Implemented | Reference |
| --- | --- | --- |
| **Horizon Curvature with Instanced Coins** | Injected curvature GLSL into `onBeforeCompile` handling `USE_INSTANCING` transforms and shared `customProgramCacheKey` (`horizon-curve-v1`) so Three.js shares compiled shader programs cleanly. | [src/textures.js](src/textures.js) |
| **Solvable Procedural 3-Lane Spawning** | Built `validateChunkLayout()` to check every longitudinal depth slice across all 3 lanes, guaranteeing at least one clear path or ramp/vertical clearance per chunk, plus side-clip vs head-on overlap math. | [src/gameplay/trackRules.js](src/gameplay/trackRules.js), [src/trackManager.js](src/trackManager.js) |
| **Offline-First Sync Without Double Claims** | Built a CRDT-style monotonic `mergeProgressionSaves()` combinator (`max()` stats + unique claim/achievement sets) plus queued `ProgressionSyncManager` auto-reconciling on `online` events. | [src/progression/syncManager.js](src/progression/syncManager.js) |
| **Analytics & Proxy Behavior Outside Vercel** | Guarded `@vercel/analytics` & Speed Insights off localhost/LAN origins to avoid HTML MIME `SyntaxError`s, and treated gateway `502`/`503`/`504` responses cleanly as offline mode in `OnlineServicesClient`. | [src/main.js](src/main.js), [src/api/onlineClient.js](src/api/onlineClient.js) |

---

## 16. Future Improvements

- **Shared Domain Package & Schema Fix:** Extract pure schemas into `shared/` so `server/` stops importing from `src/ui/`, and fix `mergeProgressionSaves()` iterating `upgradeLevels` instead of `save.upgrades` ([src/progression/syncManager.js#L57](src/progression/syncManager.js#L57)).
- **UI Deconstruction & Code Splitting:** Split `src/ui.js` (`4,911` lines) into an observable state store + per-screen views and lazy-load secondary modals (`Leaderboard`, `Profile Cloud`, `Backup`) to reduce the initial mobile JS payload.
- **Cloud Database Adapter & Security Hardening:** Add an async Postgres repository (`DATABASE_URL` for Neon/Turso on Vercel Serverless), server-minted run-start tokens (`POST /api/runs/start`), `HttpOnly`-only session handling, and a strict CSP header. (Details in **[SECURITY_AUDIT.md](SECURITY_AUDIT.md)** & **[ARCHITECTURE.md](ARCHITECTURE.md)**.)

---

## 17. Contributing & History

- Engineering guidelines, commit conventions (`Conventional Commits`), and pre-PR verification steps: **[CONTRIBUTING.md](CONTRIBUTING.md)**
- Version history and release notes: **[CHANGELOG.md](CHANGELOG.md)**

---

## 18. Credits & Licenses

- **Author:** Om Vaghasiya ([omvaghasiya2610](https://github.com/omvaghasiya2610))
- **Open-Source Libraries Used:**
  - [Three.js](https://threejs.org/) (`MIT License`) — WebGL 3D rendering engine
  - [Vite](https://vite.dev/) (`MIT License`) — Frontend module bundler & dev proxy
  - `@vercel/analytics` & `@vercel/speed-insights` — Hosting telemetry integrations
- **Repository License Status:** [package.json](package.json) sets `"private": true` and no OSS `LICENSE` file is currently committed (`All Rights Reserved` by default until the author publishes an explicit license).
