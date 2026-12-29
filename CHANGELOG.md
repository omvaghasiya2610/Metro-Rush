# Changelog

All notable engineering milestones in **Metro Rush** are recorded below. Commit history before the current unreleased modularization & online-services work reflects the initial repository bootstrap.

---

## [Unreleased] — Full-Stack Architecture, Dynamic Worlds, Progression & QA Suite

### Added
- **Online Services & Persistence (`server/`):**
  - Built zero-framework ES-module `node:http` REST server (`server/app.js`, `server/index.js`) with an 8-table normalized SQLite schema (`server/db/schema.sql`, `node:sqlite`).
  - Implemented `crypto.scrypt` password hashing, timing-safe digest verification, CSPRNG session tokens stored as SHA-256 hashes, `HttpOnly; SameSite=Lax` cookies, sliding-window rate limiting (`429`), and `256 KB` body caps (`413`).
  - Added Cloud Save & Snapshot Restore (`GET/PUT /api/cloud-save`, `POST /api/cloud-save/restore`), optimistic concurrency (`409 VERSION_CONFLICT`), cross-device CRDT-style merge (`POST /api/sync`), server-validated Global/Weekly/Monthly Leaderboards (`POST /api/runs`, `GET /api/leaderboard`), Profile/Stats, Achievements Sync, and Daily Challenges Sync.
  - Added offline-first client (`src/api/onlineClient.js`) and queued progression sync (`src/progression/syncManager.js`).
- **Dynamic Environment & Visual Polish (`src/env/`, `src/textures.js`):**
  - Added modular `EnvironmentManager` supporting 5 cities (Mumbai, Tokyo, London, Dubai, New York), 4 weather conditions (Sunny, Rainy, Snowy, Foggy), and 4 times of day (Morning, Afternoon, Sunset, Night) with smooth lighting/fog/wetness interpolation and bounded LRU city skyline cache (`EnvironmentAssetLoader`).
  - Added procedural Three.js curvature shader (`applyHorizonCurve`), roof props, signals, parallax monorails, contact blob shadows, and kinetic trails/sparks.
- **Player Progression & Meta Systems (`src/progression/`, `src/ui/`):**
  - Added Player XP & leveling progression (`calculateVerifiedRunXp`, `applyXpGain`), 15 achievements across 5 categories, 4 daily challenges (`coins`, `distance`, `missions`, `nearmiss`), Weekly Missions, Word Hunt, Collection Albums, Season Pass tiers, Secret Tunnel Vaults, Rail Grinding, Ghost Runner split markers (`GhostRunner`), and Photo Mode.
  - Added localization dictionary (`en`, `hi`, `es` in `src/ui/i18n.js`), accessible keyboard tabs & reusable confirm modal (`src/ui/components.js`), JSON save export/import backup, and save sanitization (`src/ui/saveStore.js`).
- **Responsiveness, Adaptive Performance, Audio & Animation (`src/perf/`, `src/audio.js`, `src/animation/`):**
  - Added `AdaptiveQualityController` (`auto`, `high`, `balanced`, `performance`), hardware profiling, portrait/landscape responsive camera framing (`computeResponsiveCameraParams`), 4-edge CSS `env(safe-area-inset-*)` support, Desktop Keyboard Shortcut Guide (`#controls-dialog`), multi-touch pointer ID isolation, and tab/orientation auto-pause.
  - Added `CharacterAnimationManager` (`idle`, `running`, `jumping`, `sliding`, `falling`, `hoverboard`, `hoverboard_trick`, `victory`, `crash`, Reduced Motion) and dual-channel Web Audio synthesizer (`AudioManager` with Music/SFX volumes, mutes, procedural loop, surface footsteps, and duplicate-cue rate guards).
- **Automated Testing & Documentation (`tests/`, root docs):**
  - Added 8 automated test suites (`29` total tests across unit, HTTP/SQLite integration, and headless Google Chrome WebGL E2E checks).
  - Captured live screenshots and gameplay clip (`docs/media/`) and added engineering architecture, API, database, DSA, security, performance, and contributing documentation.

### Fixed
- Guarded `@vercel/analytics` and `@vercel/speed-insights` injection away from local/LAN origins to eliminate HTML 404 MIME syntax errors outside Vercel hosting.
- Treated `502`/`503`/`504` gateway responses and non-JSON `5xx` responses as unreachable backend states in `OnlineServicesClient` so local play continues uninterrupted.
- Fixed audio state guards on menu ambiance, interval `.unref()` timer exit handling, JSON backup import audio slider sync, and Daily Challenge card routing.
- Added WebGL resource disposal (`TrackManager.dispose()`, `Game.dispose()`, `EnvironmentManager.dispose()`) and `AbortController` DOM listener teardown.

---

## [1.0.0] — Committed Baseline (`main`)

### Added
- `58b0d18` — Integrated Vercel Speed Insights alongside Vercel Web Analytics in client bootstrap.
- `477e28c` — Initial commit: **Metro Rush** 3D endless runner built with Three.js, Vite, Vanilla JavaScript, 3-lane controls, object-pooled track/obstacles/coins, hoverboards, power-ups, Inspector chaser, synthesized Web Audio SFX, and `localStorage` persistence.
