# Metro Rush — Security Audit Report

A factual security assessment of Metro Rush across authentication, session handling, anti-cheat run verification, cloud save integrity, database safety, and client DOM/XSS defenses, based strictly on source inspection (`server/`, `src/`).

---

## 1. Security Posture Summary

| Security Domain | Status | Primary Implementation |
| --- | --- | --- |
| **Password Hashing** | **Strong** | Per-user 16-byte CSPRNG salt + `crypto.scrypt` (`N=16384, r=8, p=1, keylen=64`) + `crypto.timingSafeEqual` ([server/security.js](server/security.js)) |
| **Session Management** | **Strong** | 32-byte random token; SHA-256 `token_hash` persisted in SQLite `sessions`; 14-day TTL; `HttpOnly; SameSite=Lax` cookie + logout revocation ([server/routes/auth.js](server/routes/auth.js)) |
| **SQL Injection Defense** | **Strong** | 100% parameterized prepared statements via `DatabaseSync.prepare(...)`; fixed SQL allowlists for period/mode filters ([server/routes/leaderboard.js](server/routes/leaderboard.js)) |
| **Payload & DoS Bounds** | **Good** | `256 KB` (`262,144` byte) request body cap (`413 PAYLOAD_TOO_LARGE`); per-IP sliding-window `RateLimiter` (`20/min` auth, `120/min` API -> `429`) ([server/app.js](server/app.js)) |
| **Run Score Validation** | **Moderate** | Physics-bounded `validateRunSubmission()` + `UNIQUE run_token` replay prevention; client-generated tokens lack server start attestation |
| **Cloud Save Integrity** | **Good** | Canonical sorted JSON `stableStringify` + SHA-256 checksum (`422` if tampered); achievement thresholds verified server-side; wallet fields remain local-first trusted |
| **Browser XSS & Secrets** | **Moderate** | Zero backend secrets in frontend code; `sanitizeSaveData()` strips malformed save shapes; `escapeHtml()` guards user strings, though `ui.js` uses `innerHTML` templates and lacks CSP |

---

## 2. Implemented Security Controls

### 2.1 Cryptography & Identity (`server/security.js`, `server/routes/auth.js`)
- **Salted Scrypt Digests:** Passwords require `8–128` characters, salted with `crypto.randomBytes(16).toString('hex')` and verified via constant-time `crypto.timingSafeEqual` to prevent timing side-channels.
- **Hashed Session Lookup:** Sessions issue `crypto.randomBytes(32).toString('hex')` to the caller while storing only `SHA-256(rawToken)` in `sessions.token_hash`. Compromise of a SQLite snapshot does not expose usable bearer tokens.
- **Revocation & Expiration:** Every authenticated request verifies `revoked_at IS NULL AND expires_at > ?`; `POST /api/auth/logout` stamps `revoked_at` immediately and expires the `metro_session` cookie.

### 2.2 Anti-Cheat & Integrity Verification (`server/security.js`, `server/routes/leaderboard.js`)
- **Server-Side Physics Plausibility (`validateRunSubmission`):**
  - Enforces non-negative finite integers and `multiplier` inside `[1, 50]`.
  - Rejects physically impossible speeds (`distance <= max(1, durationSec) * 72 + 400` and `<= 250,000`), coin collection rates (`<= duration * 42 + 200` and `<= 120,000`), near-miss spikes (`<= duration * 8 + 15`), and impossible score-to-distance ratios.
- **Replay Protection:** Optional `runToken` (`8–64` chars) maps to `leaderboard_runs.run_token UNIQUE`; duplicate submissions return `{ ok: true, duplicate: true }` without inflating scores or career stats.
- **Deterministic Checksums:** [validateAndSanitizeCloudSave](server/security.js) validates bounded caps (`highScore <= 100M`, `totalCoins <= 50M`, `keys <= 1M`), strips any unverified achievements whose metric < goal, and verifies canonical `SHA-256` checksums on both upload and restore (`save_snapshots`).

### 2.3 HTTP Headers & Input Hygiene (`server/app.js`, `src/ui/saveStore.js`)
- Server sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, and strict CORS origin matching (`Access-Control-Allow-Credentials: true`).
- Client `sanitizeSaveData()` validates arrays/maps against catalog ID allowlists (`BOARDS`, `CHARACTERS`, `RUN_MODES`, `WORLD_TOUR_CITIES`) so malformed `localStorage` or shared backup JSON cannot crash rendering or inject invalid equipment IDs.
- Environment segregation: server secrets/configs (`PORT`, `HOST`, `METRO_DB_PATH`, `CORS_ORIGIN`, `NODE_ENV`) are never prefixed with `VITE_` and are excluded from browser bundles (`.env*` ignored cleanly in `.gitignore`).

---

## 3. Identified Security Gaps & Prioritized Mitigations

| Priority | Finding | Location | Recommended Remediation |
| --- | --- | --- | --- |
| **Medium** | Client-generated `runToken` permits scripted plausible run submissions within speed limits | [server/routes/leaderboard.js](server/routes/leaderboard.js), [src/ui.js](src/ui.js) | Add `POST /api/runs/start` to issue an HMAC-signed or DB-stored run start token + verify `elapsed >= reportedDurationSec` on `POST /api/runs`. |
| **Medium** | Auth bearer token stored in `localStorage` (`metro-rush-auth-token`) alongside cookie session | [src/api/onlineClient.js](src/api/onlineClient.js) | Rely exclusively on `HttpOnly` cookies on same-origin deployments (`vite` proxy / Vercel rewrites) so JavaScript cannot read session credentials. |
| **Medium** | Unconditional `X-Forwarded-For` trust in `getClientIp()` can allow rate-limit bypass if server is directly exposed | [server/app.js](server/app.js) | Gate `X-Forwarded-For` parsing behind an explicit `TRUST_PROXY=true` environment flag and inspect `req.socket.remoteAddress` by default. |
| **Medium** | Mixed `innerHTML` templates in `src/ui.js` rely on static catalog assumptions + no CSP header | [src/ui.js](src/ui.js), [index.html](index.html) | Replace `.innerHTML` templates with safe DOM node builders (`textContent`) and deploy a strict `Content-Security-Policy` header. |
| **Low** | No HTTP socket timeout guard (`requestTimeout`) and no periodic cleanup of expired `sessions` rows | [server/app.js](server/app.js), [server/db/database.js](server/db/database.js) | Configure `server.requestTimeout = 15000` and prune expired/revoked sessions older than retention windows. |
| **Low** | Single-node in-memory `RateLimiter` `Map` | [server/middleware/rateLimit.js](server/middleware/rateLimit.js) | Back `RateLimiter` with Redis/Upstash when scaling across multiple server instances. |
