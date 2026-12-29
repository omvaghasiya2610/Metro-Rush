# Metro Rush Online Services API Documentation

Backend services for **Metro Rush** providing player accounts, secure sessions, normalized statistics, cloud save/restore with version conflict detection, cross-device synchronization, server-validated Global/Weekly/Monthly leaderboards, achievement verification, and daily challenges.

## Architecture & Technology Selection

- **Runtime:** Node.js ES Modules (`server/index.js`, `server/app.js`) compatible with local development (`vite` proxy on `/api`), standalone Node hosting, or Postgres adapter swap.
- **Database:** Built-in `node:sqlite` (`DatabaseSync`) using strict `PRAGMA foreign_keys = ON`, `WAL` journal mode, `UNIQUE` constraints, and `CHECK` constraints (`server/db/schema.sql`).
- **Authentication & Cryptography:** Per-user random 16-byte salt with `crypto.scrypt` password hashing, timing-safe comparison (`crypto.timingSafeEqual`), 256-bit CSPRNG session tokens stored strictly as SHA-256 hashes in `sessions`, and `HttpOnly; SameSite=Lax` cookies / Bearer tokens.
- **Rate Limiting & Payload Safety:** Sliding-window per-IP rate limiting (`429 Too Many Requests` + `Retry-After`), `256 KB` body size cap (`413`), SHA-256 cloud save checksum verification, optimistic version concurrency (`409 VERSION_CONFLICT`), and server-side physics bounds for run scores.
- **Offline-First Guarantee:** All local progression (`localStorage`) continues smoothly if the backend is offline or unreachable; queued changes reconcile automatically via `/api/sync`.

## Normalized Database Schema

| Table | Primary Key | Relationships & Constraints |
| --- | --- | --- |
| `users` | `id` | `UNIQUE` case-insensitive `username` (3–22 chars) and `email`, `CHECK` constraints |
| `sessions` | `id` | `user_id -> users(id) ON DELETE CASCADE`, `UNIQUE token_hash`, `expires_at`, `revoked_at` |
| `player_stats` | `user_id` | 1:1 `users(id) ON DELETE CASCADE`, non-negative `CHECK` constraints on stats |
| `cloud_saves` | `user_id` | 1:1 `users(id) ON DELETE CASCADE`, monotonic `version >= 1`, SHA-256 `checksum` |
| `save_snapshots` | `id` | `user_id -> users(id) ON DELETE CASCADE`, `UNIQUE(user_id, version)` (latest 10 retained) |
| `user_achievements` | `(user_id, achievement_id)` | `user_id -> users(id) ON DELETE CASCADE` |
| `user_daily_challenges` | `(user_id, date_key, challenge_id)` | `user_id -> users(id) ON DELETE CASCADE`, `challenge_type` & `claimed IN (0,1)` |
| `leaderboard_runs` | `id` | `user_id -> users(id) ON DELETE CASCADE`, `UNIQUE run_token`, indexed by week/month/mode |

## Endpoints Reference

### Health
- **`GET /api/health`** *(Public)*  
  Returns `{ status: "ok", service: "metro-rush-online", database: "connected", timestamp }`.

### Authentication (Rate limit: 20 req/min per IP by default)
- **`POST /api/auth/register`**  
  Body: `{ username, email, password, deviceId?, save? }`  
  Responses: `201 { token, expiresAt, user, stats, cloudSave }`, `400` validation error, `409` duplicate email/username.
- **`POST /api/auth/login`**  
  Body: `{ identifier | email | username, password, deviceId? }`  
  Responses: `200 { token, expiresAt, user, stats, cloudSave }`, `401 INVALID_CREDENTIALS`.
- **`POST /api/auth/logout`**  
  Revokes active Bearer/cookie session in DB (`revoked_at`) and clears cookie. Returns `200 { ok: true }`.
- **`GET /api/auth/session`**  
  Returns `200 { authenticated: true, user, stats, expiresAt }` or `{ authenticated: false, user: null }`.

### Profile & Statistics (Auth Required)
- **`GET /api/profile`**  
  Returns `{ user, levelProgress, stats, achievementsUnlockedCount, achievementsTotalCount, dailyChallenges, ranks: { global, weekly, monthly }, cloudMeta }`.
- **`PATCH /api/profile`**  
  Body: `{ username?, avatarCharId? }`  
  Updates player handle and avatar across `users` and active `cloud_saves`. Returns `200 { user }` or `409 USERNAME_EXISTS`.
- **`GET /api/stats`**  
  Returns normalized `stats`, `levelProgress`, and 10 most recent verified runs (`recentRuns`).

### Cloud Save, Restore & Cross-Device Sync (Auth Required)
- **`GET /api/cloud-save`**  
  Verifies stored SHA-256 checksum (`422 CLOUD_SAVE_CORRUPTED` if tampered) and returns `{ version, checksum, updatedAt, save, snapshots }`.
- **`PUT /api/cloud-save`**  
  Body: `{ save, checksum?, expectedVersion?, strategy?: "strict" | "merge", deviceId?, clientUpdatedAt? }`  
  - Validates save structure/bounds + optional client checksum (`400 CORRUPTED_SAVE_PAYLOAD`).
  - If `expectedVersion !== current.version` in `"strict"` mode: returns `409 VERSION_CONFLICT` with `{ serverVersion, serverChecksum, serverSave }`.
  - With `"strategy": "merge"`: performs deterministic monotonic merge and bumps version.
  - Saves versioned snapshot and updates normalized stats, achievements, and daily challenges atomically.
- **`POST /api/cloud-save/restore`**  
  Body: `{ version? }` (defaults to latest verified cloud save)  
  Verifies snapshot integrity checksum before restoring; creates a monotonically bumped active version when rolling back.
- **`POST /api/sync`**  
  Body: `{ save, baseVersion?, deviceId?, clientUpdatedAt?, reason? }`  
  Merges local client progress with server cloud save monotonically across devices (`stats` maxima, achievement/cosmetic unions, daily/weekly claim preservation), persists normalized tables, and returns `{ synced: true, conflictResolved, version, checksum, save, stats }`.

### Achievements & Daily Challenges (Auth Required)
- **`GET /api/achievements`**  
  Returns catalog progress overlaid with `user_achievements` unlock timestamps.
- **`POST /api/achievements/sync`**  
  Body: `{ save? }` — Validates each achievement condition server-side against player stats before inserting rows into `user_achievements`.
- **`GET /api/daily-challenges?date=YYYY-MM-DD`**  
  Returns the 4 daily challenges (`coins`, `distance`, `missions`, `nearmiss`) merged with persisted user progress/claim status.
- **`POST /api/daily-challenges/sync`**  
  Body: `{ dateKey?, progressByType?, claimChallengeId? }`  
  Updates progress monotonically and claims rewards atomically inside a transaction (`409 ALREADY_CLAIMED` prevents double-claiming).

### Runs & Leaderboards
- **`POST /api/runs`** *(Auth Required)*  
  Body: `{ score, distance, coins, durationSec, nearMisses?, multiplier?, modeId?, cityId?, runToken? }`  
  Validates physics/velocity/multiplier plausibility (`422 INVALID_RUN_TELEMETRY` on tampered runs), enforces idempotent `runToken` uniqueness, updates `player_stats`, and returns `{ ok, duplicate, run, stats, personalRanks }`.
- **`GET /api/leaderboard`** *(Public, returns `personalRank` when authenticated)*  
  Query params: `period=global|weekly|monthly`, `mode=all|classic|coin_rush|no_board|rooftop`, `page` (default `1`), `limit` (`1..50`, default `20`).  
  Returns `{ period, periodKey, mode, page, limit, totalPlayers, totalPages, hasNext, hasPrev, entries, personalRank }`.

## Running Locally

```bash
# Terminal 1: Start API backend on port 8787 (with SQLite at ./data/metro-rush.sqlite)
npm run server

# Terminal 2: Start Vite frontend on port 5173 (proxies /api -> 127.0.0.1:8787)
npm run dev
```
