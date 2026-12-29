# Metro Rush Online Services — API Documentation

Complete HTTP JSON specification for the **Metro Rush** backend service (`server/app.js`), complementing [docs/API.md](docs/API.md).

- **Local Base URL:** `http://127.0.0.1:8787/api` (proxied automatically via `/api` when running `npm run dev`)
- **Authentication:** `Authorization: Bearer <token>` header **or** `HttpOnly; SameSite=Lax` cookie (`metro_session`)
- **Request Body Limit:** `256 KB` (`262,144` bytes — returns `413 PAYLOAD_TOO_LARGE` if exceeded)
- **Rate Limits:** Per-IP sliding window (`20 req / 60s` on `/api/auth/*`, `120 req / 60s` on `/api/*`; returns `429 RATE_LIMITED` + `Retry-After`)
- **Offline Behavior:** When the API returns `502`/`503`/`504` or is unreachable, [OnlineServicesClient](src/api/onlineClient.js) marks `unreachable: true` so local gameplay continues cleanly.

---

## Standard Error Format

All `4xx` / `5xx` responses share this envelope:

```json
{
  "error": "Human-readable explanation",
  "code": "MACHINE_READABLE_ERROR_CODE"
}
```

Common status codes:
- `400`: Invalid input field, malformed JSON (`INVALID_JSON`), or payload schema violation
- `401`: Missing, expired, or revoked session (`UNAUTHORIZED`), or invalid login (`INVALID_CREDENTIALS`)
- `404`: Resource or snapshot missing (`NOT_FOUND`, `CLOUD_SAVE_NOT_FOUND`, `SNAPSHOT_NOT_FOUND`)
- `409`: Duplicate handle/email (`USERNAME_EXISTS`, `EMAIL_EXISTS`), save conflict (`VERSION_CONFLICT`), or double claim (`ALREADY_CLAIMED`)
- `413`: Body exceeded `256 KB` (`PAYLOAD_TOO_LARGE`)
- `422`: Physics anti-cheat rejection (`INVALID_RUN_TELEMETRY`) or SHA-256 checksum failure (`CLOUD_SAVE_CORRUPTED`)
- `429`: Rate limit exceeded (`RATE_LIMITED`)

---

## Endpoint Summary

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Database connectivity health check |
| `POST` | `/api/auth/register` | Public | Create account + seed initial cloud save |
| `POST` | `/api/auth/login` | Public | Verify credentials & issue 14-day session |
| `POST` | `/api/auth/logout` | Optional | Revoke active session row & clear cookie |
| `GET` | `/api/auth/session` | Optional | Inspect active session, user, and stats |
| `GET` | `/api/profile` | Required | Profile, XP level progress, achievements count, daily challenges, ranks |
| `PATCH` | `/api/profile` | Required | Update `username` and/or `avatarCharId` |
| `GET` | `/api/stats` | Required | Normalized career stats, level progress, last 10 verified runs |
| `GET` | `/api/cloud-save` | Required | Fetch checksum-verified save + up to 10 snapshot versions |
| `PUT` | `/api/cloud-save` | Required | Save with `strict` optimistic locking (`409`) or `merge` resolution |
| `POST` | `/api/cloud-save/restore` | Required | Restore latest verified save or roll back to a specific snapshot version |
| `POST` | `/api/sync` | Required | Monotonic cross-device merge (`save` + server daily claims) |
| `GET` | `/api/achievements` | Required | Full catalog overlaid with server unlock timestamps |
| `POST` | `/api/achievements/sync` | Required | Validate achievement thresholds server-side & persist unlocks |
| `GET` | `/api/daily-challenges` | Required | Get deterministic 4 daily challenges (`?date=YYYY-MM-DD`) |
| `POST` | `/api/daily-challenges/sync` | Required | Monotonic progress update & transactional reward claim |
| `POST` | `/api/runs` | Required | Submit run score with physics bounds & `runToken` idempotency |
| `GET` | `/api/leaderboard` | Public* | Global/Weekly/Monthly rankings (*includes `personalRank` when signed in) |

---

## Detailed Endpoints

### 1. Health

#### `GET /api/health`
Returns `{ "status": "ok", "service": "metro-rush-online", "database": "connected", "timestamp": 1735497600000 }`.

---

### 2. Authentication (`server/routes/auth.js`)

#### `POST /api/auth/register`
- **Validation:** `username` (3–22 chars matching `/^[a-zA-Z0-9 _.-]+$/`), valid `email` (5–120 chars), `password` (8–128 chars), optional initial `save` object (sanitized via `validateAndSanitizeCloudSave`).
- **Response (`201 Created`):** Sets `Set-Cookie: metro_session=...; Path=/; HttpOnly; SameSite=Lax; Max-Age=1209600` (`+ Secure` in production) and returns:
  ```json
  {
    "token": "<64-hex-session-token>",
    "expiresAt": 1736707200000,
    "user": { "id": "usr_...", "username": "MetroRunner", "email": "runner@example.com", "avatarCharId": "jake", "createdAt": 1735497600000 },
    "stats": { "highScore": 0, "playerXp": 0, "playerLevel": 1, "...": "..." },
    "cloudSave": { "version": 1, "checksum": "<sha256>", "updatedAt": 1735497600000, "save": { "...": "..." } }
  }
  ```

#### `POST /api/auth/login`
- **Body:** `{ "identifier": "<email or username>", "password": "...", "deviceId": "dev_..." }` (`email` / `username` aliases accepted).
- **Response (`200 OK`):** Issues new session token + cookie and returns `{ token, expiresAt, user, stats, cloudSave }`.
- **Errors:** `400 MISSING_CREDENTIALS`, `401 INVALID_CREDENTIALS`.

#### `POST /api/auth/logout`
Revokes current session (`sessions.revoked_at = now`) and clears `metro_session` cookie. Returns `200 { "ok": true }`.

#### `GET /api/auth/session`
Returns `200 { "authenticated": true, "expiresAt", "user", "stats" }` or `200 { "authenticated": false, "user": null }`.

---

### 3. Profile, Statistics & Progression (`server/routes/profileAndSync.js`)

#### `GET /api/profile` *(Auth Required)*
Returns consolidated account overview: `{ user, levelProgress, stats, achievementsUnlockedCount, achievementsTotalCount, dailyChallenges, ranks: { global, weekly, monthly }, cloudMeta }`.

#### `PATCH /api/profile` *(Auth Required)*
Updates `username` (checks `UNIQUE`) and/or `avatarCharId` (`CHARACTERS` allowlist) across both `users` and `cloud_saves` inside a transaction. Returns `200 { user }`.

#### `GET /api/stats` *(Auth Required)*
Returns `{ stats, levelProgress, recentRuns }` (latest 10 verified runs from `leaderboard_runs`).

#### `GET /api/achievements` *(Auth Required)*
Returns `{ unlockedCount, totalCount, achievements }` overlaying `ACHIEVEMENTS_CATALOG` (`15` items) with `user_achievements` rows.

#### `POST /api/achievements/sync` *(Auth Required)*
Accepts `{ save? }`. Merges valid save if provided, re-evaluates `ach.metric(activeSave) >= ach.goal` server-side for every unrecorded achievement, persists rows atomically, and returns `{ ok: true, newlySynced, totalUnlocked }`.

#### `GET /api/daily-challenges?date=YYYY-MM-DD` *(Auth Required)*
Returns deterministic daily challenges (`coins`, `distance`, `missions`, `nearmiss`) overlaid with `user_daily_challenges` progress.

#### `POST /api/daily-challenges/sync` *(Auth Required)*
Body: `{ dateKey?, progressByType?: Record<string, number>, claimChallengeId?: string }`. Updates progress monotonically and claims rewards atomically (`409 ALREADY_CLAIMED` prevents duplicate payouts).

---

### 4. Cloud Save, Snapshots & Cross-Device Sync

#### `GET /api/cloud-save` *(Auth Required)*
Reads `cloud_saves`, verifies SHA-256 checksum (`422 CLOUD_SAVE_CORRUPTED` on mismatch), and returns `{ version, checksum, deviceId, updatedAt, save, snapshots }` (latest 10 snapshot metadata rows).

#### `PUT /api/cloud-save` *(Auth Required)*
Body:
```json
{
  "save": { "...": "..." },
  "checksum": "<optional-64-hex-sha256>",
  "expectedVersion": 2,
  "strategy": "strict",
  "deviceId": "dev_...",
  "clientUpdatedAt": 1735497600000
}
```
- `strategy: "strict"`: Returns `409 VERSION_CONFLICT` with `{ serverVersion, serverChecksum, serverUpdatedAt, serverSave }` if `expectedVersion !== current.version`.
- `strategy: "merge"`: Runs `mergeProgressionSaves(client, server)` and increments version atomically.

#### `POST /api/cloud-save/restore` *(Auth Required)*
Body: `{ "version"?: number }`. Omit `version` to restore the latest verified `cloud_saves` row, or pass a snapshot `version` to verify its checksum and roll forward to a new active version cleanly.

#### `POST /api/sync` *(Auth Required)*
Body: `{ save, baseVersion?, deviceId?, clientUpdatedAt?, reason? }`. Merges local state with remote save + server-authoritative daily challenge claims monotonically inside a single SQLite transaction.

---

### 5. Verified Runs & Leaderboards (`server/routes/leaderboard.js`)

#### `POST /api/runs` *(Auth Required)*
Body:
```json
{
  "score": 14500,
  "distance": 1280,
  "coins": 215,
  "durationSec": 64,
  "nearMisses": 4,
  "multiplier": 6,
  "modeId": "classic",
  "cityId": "mumbai",
  "runToken": "run_client_uuid"
}
```
- **Server-Side Physics Validation (`validateRunSubmission`):**
  - Rejects non-finite, negative, or out-of-range multipliers (`1..50`).
  - Caps distance (`<= duration * 72 + 400` and `<= 250,000`), coins (`<= duration * 42 + 200` and `<= 120,000`), near misses (`<= duration * 8 + 15`), and maximum score (`floor((distance * 3.5 + 800) * multiplier + coins * 30 + nearMisses * 250 * multiplier + 25000)`).
  - Enforces `runToken` idempotency (`UNIQUE`) — duplicate submissions return `200 { ok: true, duplicate: true }` without inflating counters.
- **Response (`201 Created`):** `{ ok: true, duplicate: false, run, stats, personalRanks: { global, weekly, monthly } }`.

#### `GET /api/leaderboard` *(Public; `personalRank` included if authenticated)*
Query params:
- `period`: `global` (default) | `weekly` | `monthly`
- `mode`: `all` (default) | `classic` | `coin_rush` | `no_board` | `rooftop`
- `page`: `1..1000` (default `1`)
- `limit`: `1..50` (default `20`)

---

## cURL Quick Reference

```bash
# 1. Health check
curl -s http://127.0.0.1:8787/api/health

# 2. Register a player
curl -s -X POST http://127.0.0.1:8787/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"username":"MetroTester","email":"tester@example.com","password":"Password123!"}'

# 3. Query Global Leaderboard
curl -s "http://127.0.0.1:8787/api/leaderboard?period=global&mode=all&page=1&limit=10"
```
