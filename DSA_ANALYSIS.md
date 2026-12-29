# Metro Rush — Data Structures & Algorithms Analysis

An engineering analysis of the actual data structures and algorithms implemented across Metro Rush's 3D engine, physics/collision pipeline, progression synchronization, rate limiting, and backend queries.

---

## 1. Object Pooling & GPU Memory Bounds

### 1.1 Pre-Allocated Circular / Slot Obstacle & Entity Pools
- **Location:** [src/trackManager.js](src/trackManager.js) (`TrackManager._initObstaclePools`, `_initCoinPool`, `_initVaultPool`, `_initRivalPool`, `_initPowerUpPool`, `_initWordLetterPool`), [src/game.js](src/game.js) (`PARTICLE_POOL_SIZE = 128`), [src/env/environmentManager.js](src/env/environmentManager.js) (`MAX_WEATHER_PARTICLES = 240`)
- **Structure:** Fixed-capacity arrays allocated once during scene startup (`14` stationary trains, `8` moving trains, `16` low barriers, `14` high barriers, `12` double barriers, `6` grind rails, `6` mystery gates, `240` `THREE.InstancedMesh` coins, `128` `InstancedMesh` particles).
- **Time & Space Complexity:**
  - Acquire/Release: $O(P)$ linear scan over small constant pool sizes ($P \le 16$ obstacles, $P = 128$ particles, $P = 240$ coins) -> effectively $O(1)$ bounded latency.
  - Per-frame heap allocation: **$O(1)$ zero GC allocation** in the active render/update loop for coins, obstacles, particles, and chunk geometry.
- **Why It Matters:** Mobile V8 garbage collection pauses drop frames immediately below 60 FPS; fixed pre-allocation keeps frame times predictable across long runs.

### 1.2 Bounded LRU Texture Cache (`EnvironmentAssetLoader`)
- **Location:** [src/env/environmentAssets.js](src/env/environmentAssets.js) (`MAX_CITY_CACHE = 2`)
- **Data Structure:** JavaScript `Map` preserving insertion order as an LRU list.
  - On cache hit: `cache.delete(id); cache.set(id, hit);` promotes the entry to most-recently-used in **$O(1)$ time**.
  - On capacity overflow (`cache.size >= MAX_CITY_CACHE`): evicts `cache.keys().next().value` (least recently used city skyline `512x256` `CanvasTexture`) and explicitly calls `.dispose()` on the GPU texture.
- **Complexity:** $O(1)$ lookup, promotion, and GPU VRAM eviction; bounds cached city skyline GPU memory to at most 2 city textures regardless of how many World Tour switches occur.

---

## 2. Procedural Generation & Path Solvability

### 2.1 Depth-Slice Constraint Validator (`validateChunkLayout`)
- **Location:** [src/gameplay/trackRules.js](src/gameplay/trackRules.js) + [src/trackManager.js](src/trackManager.js)
- **Algorithm:** Before committing a generated chunk of length `36` units (`NUM_CHUNKS = 5`), evaluates 3 longitudinal depth slices (`chunkCenterZ + 9.5`, `-1.5`, `-12.5`) across lanes $\{-1, 0, 1\}$.
  - `isObstaclePassableInLane(obs)` classifies `lowBarrier` (jumpable), `highBarrier` (rollable), `railGrind` (grindable/under-slidable), and `stationaryTrain` *with* `hasRamp === true` as vertically navigable, whereas un-ramped trains, moving trains, and mystery gates count conservatively as lane blockers.
  - Rejects any chunk layout where all 3 lanes are blocked at the same depth slice (`blockedLanes >= 3`).
- **Complexity:** $O(K)$ per chunk generation ($K$ = obstacles in chunk, typically $3\text{–}9$), verified on spawn cleanly off the hot collision path for every chunk.

### 2.2 Asymptotic Dynamic Difficulty & Speed Curve
- **Location:** `computeDynamicDifficulty()` in [src/gameplay/trackRules.js](src/gameplay/trackRules.js)
- **Formula:**
  - Normalized difficulty: `level = clamp(0, 1, 0.78 * (1 - e^{-d / 920}) + 0.22 * (1 - e^{-t / 75}))`
  - Running speed: `v = min(MAX_SAFE_SPEED, (START_SPEED + (MAX_SPEED - START_SPEED) * (1 - e^{-d / 780})) * buffs)` where `START_SPEED = 17.5`, `MAX_SPEED = 37.5`, `MAX_SAFE_SPEED = 48.0`.
- **Why Exponential Saturation (`1 - e^-x`)?** Delivers crisp early acceleration while monotonically approaching a hard upper cap so reactions remain physically playable past `10,000m`.

### 2.3 Deterministic Seeded Hashing & LCG (`generateDailyEvents`, `generateDailyChallenges`, `generateWeeklyMissions`)
- **Locations:** [src/catalog.js](src/catalog.js) (`31`-base & `33`-base string hashes + Numerical Recipes LCG `seed = (seed * 1664525 + 1013904223) >>> 0`) and [src/progression/progressionEngine.js](src/progression/progressionEngine.js) (`FNV-1a` 32-bit hash `2166136261` with prime `16777619`).
- **Benefit:** Guarantees identical daily/weekly challenges across offline mobile clients, desktop browsers, and the backend verification server purely from `YYYY-MM-DD` / week-start strings without database seeding jobs.

---

## 3. Collision Detection & Kinesthetic Physics

### 3.1 Broad-Phase Window Filtering + Side-Clip Resolution
- **Location:** `TrackManager.checkCollision()` ([src/trackManager.js](src/trackManager.js))
- **Algorithm:**
  1. Iterates only `activeObstacles` currently pooled inside the visible world track (`~10–25` objects vs full scene graph).
  2. Performs 3D Axis-Aligned Bounding Box (AABB) rejection across $X, Y, Z$.
  3. Distinguishes **Side Clips (Stumble)** vs **Head-On Collisions (Crash)** using directional lane-switch state (`|playerX - targetX| > 0.12`), horizontal overlap depth (`overlapX < 0.38`), and longitudinal front penetration (`frontPenetration > 0.65`), flagging `obs.stumbled = true` so a single obstacle cannot trigger duplicate stumble events.
- **Complexity:** $O(A)$ per frame where $A$ is active obstacles inside active recycled chunks ($A \le 30$).

### 3.2 Frame-Rate-Independent Exponential Damping (`damp`)
- **Locations:** [src/animation/animationManager.js](src/animation/animationManager.js), [src/env/environmentManager.js](src/env/environmentManager.js), [src/game.js](src/game.js)
- **Algorithm:** Uses `cur + (target - cur) * (1 - Math.exp(-lambda * dt))` instead of naive frame-dependent `lerp(cur, target, k)`. Ensures identical animation, camera, and weather smoothing curves on both 60 Hz and 120 Hz ProMotion displays.

### 3.3 Frame-Sampled Ghost Replay Compression & Split Interpolation
- **Locations:** [src/ghostRunner.js](src/ghostRunner.js) + `computeGhostSplit()` ([src/gameplay/trackRules.js](src/gameplay/trackRules.js))
- **Representation:** Samples run state at **10 Hz** (`SAMPLE_INTERVAL = 0.1s`, capped at `MAX_SAMPLES = 2400` = 4 minutes) as compact quantized integer tuples `[t10, dist10, x100, y100, rolling]` to minimize `localStorage` footprint.
- **Playback Lookup:** Estimates frame index in $O(1)$ from uniform 10 Hz cadence (`Math.floor(t10)`), adjusts locally in $O(k)$ bounded steps if timestamps shift, and linearly interpolates `(distance, x, y)` between bounding keyframes.

---

## 4. Synchronization, Rate Limiting & Cryptography Algorithms

### 4.1 Monotonic CRDT-Style Progression Merge (`mergeProgressionSaves`)
- **Location:** [src/progression/syncManager.js](src/progression/syncManager.js)
- **Structure:** Operates as an idempotent **Join-Semilattice** over local and remote saves:
  - Numeric stats & cumulative XP/high scores: element-wise `max(local, remote)`.
  - Unlocked cosmetics, boards, stickers, achievements, and non-repeatable claim IDs: duplicate-free set unions (`Set`).
  - `rewardHistory`: keyed `Map` deduplicated by `dedupKey || id`, sorted descending by timestamp, capped to `MAX_REWARD_HISTORY = 50`.
- **Complexity:** $O(N \log N)$ dominated by sorting `rewardHistory` (bounded to $\le 100$ items, effectively constant time).

### 4.2 Hysteresis Quality State Machine (`AdaptiveQualityController`)
- **Location:** [src/perf/adaptiveQuality.js](src/perf/adaptiveQuality.js)
- **Algorithm:** Guards quality tier transitions (`high` $\leftrightarrow$ `balanced` $\leftrightarrow$ `performance`) using asymmetric streak thresholds (`3` consecutive samples `< 46 FPS` to step down, `10` consecutive samples `>= 57 FPS` to step up) plus cooldown timers (`4s–8s`) to eliminate visual oscillation ("thrashing").

### 4.3 Sliding-Window Rate Limiter (`RateLimiter`)
- **Location:** [server/middleware/rateLimit.js](server/middleware/rateLimit.js)
- **Algorithm:** Stores per-client timestamp arrays in a bounded `Map` (`maxTrackedKeys = 5000`). On capacity pressure, prunes expired buckets first; on check, filters timestamps newer than `now - windowMs` and computes exact `Retry-After` from `active[0] + windowMs`.
- **Complexity:** $O(M)$ per request where $M \le \text{limit}$ (at most `20` or `120` timestamps per bucket).

### 4.4 Canonical JSON Checksums & Leaderboard Ranking Queries
- **`stableStringify` + SHA-256 ([server/security.js](server/security.js)):** Recursively serializes object keys in lexicographical sorted order (`Object.keys(val).sort()`) so JSON formatting/key-order differences between client and server never produce false SHA-256 checksum mismatches.
- **SQL Leaderboard Aggregation ([server/routes/leaderboard.js](server/routes/leaderboard.js)):** Uses SQLite Common Table Expression + window function `ROW_NUMBER() OVER (ORDER BY MAX(score) DESC, MAX(distance) DESC, MIN(created_at) ASC)` backed by composite covering indexes (`idx_runs_week_score`, `idx_runs_month_score`, `idx_runs_mode`), ensuring deterministic tie-breaking (earlier run wins ties) and O(limit) slice retrieval via `LIMIT ? OFFSET ?`.
