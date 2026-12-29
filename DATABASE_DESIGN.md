# Metro Rush — Database Design & Schema Reference

Metro Rush uses **SQLite 3** via Node.js built-in `node:sqlite` (`DatabaseSync`) initialized from [server/db/schema.sql](server/db/schema.sql) with `PRAGMA foreign_keys = ON`, `PRAGMA synchronous = NORMAL`, and `PRAGMA journal_mode = WAL` for file-backed storage.

---

## 1. Entity-Relationship Diagram

```mermaid
erDiagram
  users ||--o{ sessions : "authenticates (ON DELETE CASCADE)"
  users ||--|| player_stats : "1:1 career telemetry"
  users ||--|| cloud_saves : "1:1 latest save document"
  users ||--o{ save_snapshots : "retains latest 10 versions"
  users ||--o{ user_achievements : "unlocks"
  users ||--o{ user_daily_challenges : "tracks per date_key"
  users ||--o{ leaderboard_runs : "submits verified runs"

  users {
    TEXT id PK
    TEXT username UK "COLLATE NOCASE (3-22 chars)"
    TEXT email UK "COLLATE NOCASE (5-120 chars)"
    TEXT password_hash "scrypt$salt$digest"
    TEXT avatar_char_id
    TEXT role "player | admin"
    INTEGER created_at
    INTEGER updated_at
  }

  sessions {
    TEXT id PK
    TEXT user_id FK
    TEXT token_hash UK "SHA-256 of opaque token"
    TEXT device_id
    TEXT user_agent
    INTEGER expires_at
    INTEGER revoked_at
    INTEGER created_at
  }

  player_stats {
    TEXT user_id PK,FK
    INTEGER high_score
    INTEGER player_xp
    INTEGER player_level
    INTEGER total_coins
    INTEGER keys_balance
    INTEGER total_distance
    INTEGER best_distance
    INTEGER lifetime_coins
    INTEGER runs_completed
    INTEGER near_misses
    INTEGER max_near_miss_combo
    INTEGER missions_completed
    INTEGER daily_challenges_completed
    INTEGER secret_routes_entered
    TEXT favorite_character_id
    INTEGER updated_at
  }

  cloud_saves {
    TEXT user_id PK,FK
    INTEGER version "monotonic >= 1"
    TEXT checksum "SHA-256 of canonical JSON"
    TEXT payload_json
    TEXT device_id
    INTEGER client_updated_at
    INTEGER updated_at
  }

  save_snapshots {
    INTEGER id PK "AUTOINCREMENT"
    TEXT user_id FK
    INTEGER version "UNIQUE(user_id, version)"
    TEXT checksum
    TEXT payload_json
    TEXT reason
    INTEGER created_at
  }

  user_achievements {
    TEXT user_id PK,FK
    TEXT achievement_id PK
    INTEGER unlocked_at
    INTEGER synced_at
  }

  user_daily_challenges {
    TEXT user_id PK,FK
    TEXT date_key PK "YYYY-MM-DD"
    TEXT challenge_id PK
    TEXT challenge_type "coins|distance|missions|nearmiss"
    INTEGER goal
    INTEGER progress
    INTEGER completed "0|1"
    INTEGER claimed "0|1"
    INTEGER updated_at
  }

  leaderboard_runs {
    TEXT id PK
    TEXT user_id FK
    TEXT run_token UK
    TEXT mode_id
    TEXT city_id
    INTEGER score
    INTEGER distance
    INTEGER coins
    INTEGER duration_sec
    INTEGER near_misses
    INTEGER multiplier "1..50"
    INTEGER is_verified "0|1"
    INTEGER created_at
    TEXT week_key
    TEXT month_key
  }
```

---

## 2. Table Specifications & Invariants

### `users` & `sessions`
- **`users`**: Enforces case-insensitive uniqueness (`COLLATE NOCASE UNIQUE`) on `username` and `email`, alongside database-level `CHECK` guards on trimmed lengths (`username` 3–22, `email` 5–120) and `role IN ('player', 'admin')`.
- **`sessions`**: Stores only SHA-256 `token_hash` (never raw bearer tokens) with indexed lookup paths (`idx_sessions_user_id`, `idx_sessions_expires`). Session revocation sets `revoked_at` immediately without blocking auditability.

### `cloud_saves` & `save_snapshots` (Hybrid Document + History)
- **`cloud_saves`**: Holds the canonical client progression JSON along with a monotonic `version >= 1` and deterministic SHA-256 `checksum`.
- **`save_snapshots`**: Retains an immutable rollback history per `(user_id, version)`. [writeCloudSaveRecord](server/services/playerDataSync.js) executes a bounded prune query keeping only the **latest 10 snapshots** per player so storage grows O(Users) rather than O(Saves).

### `player_stats`, `user_achievements`, & `user_daily_challenges` (Normalized Projections)
Whenever `writeCloudSaveRecord()` executes inside `runInTransaction(db, ...)`, [syncNormalizedTablesFromSave](server/services/playerDataSync.js) atomically projects key counters into indexed relational tables:
- **`player_stats`**: Uses `MAX(...)` `ON CONFLICT DO UPDATE` upserts for cumulative counters (`high_score`, `player_xp`, `total_distance`, `lifetime_coins`, `runs_completed`) while preserving current spendable wallet balances (`total_coins`, `keys_balance`). All numeric columns enforce `>= 0` `CHECK` constraints.
- **`user_achievements`**: Composite primary key `(user_id, achievement_id)` prevents duplicate unlocks at the storage layer; rows are only inserted after server verification against `ACHIEVEMENTS_CATALOG`.
- **`user_daily_challenges`**: Composite primary key `(user_id, date_key, challenge_id)` constrains `challenge_type IN ('coins', 'distance', 'missions', 'nearmiss')` and ensures `progress <= goal` and monotonic `claimed IN (0, 1)`.

### `leaderboard_runs` & Index Design
Designed for period/mode-partitioned Top-N + personal rank queries via `ROW_NUMBER() OVER (ORDER BY MAX(score) DESC, MAX(distance) DESC, MIN(created_at) ASC)`:
- `idx_runs_user_score (user_id, score DESC)`: Fast per-user best score aggregation.
- `idx_runs_week_score (week_key, is_verified, score DESC)`: Covers weekly leaderboard filtering & sorting.
- `idx_runs_month_score (month_key, is_verified, score DESC)`: Covers monthly leaderboard filtering & sorting.
- `idx_runs_mode (mode_id, is_verified, score DESC)`: Covers mode-filtered global views (`classic`, `coin_rush`, `no_board`, `rooftop`).
- `run_token TEXT UNIQUE`: Guarantees idempotent retries (`POST /api/runs` deduplicates replayed network requests without double-crediting stats).

---

## 3. Transaction Boundaries & Concurrency Model

All multi-table mutations execute inside `runInTransaction(db, fn)` (`BEGIN IMMEDIATE ... COMMIT` with automatic `ROLLBACK` on throw) defined in [server/db/database.js](server/db/database.js):
- **Why `BEGIN IMMEDIATE`?** In SQLite WAL mode, acquiring a write lock immediately avoids write-upgrade deadlocks when concurrent transactions attempt to promote shared read locks.
- **Portability Path (PostgreSQL / Vercel Neon):** The schema in [schema.sql](server/db/schema.sql) uses standard ANSI/PostgreSQL-friendly DDL types and relational constraints (`PRIMARY KEY`, `REFERENCES ... ON DELETE CASCADE`, `CHECK`), needing only minor dialect adjustments (`BIGINT` millisecond timestamps, `SERIAL` instead of `INTEGER PRIMARY KEY AUTOINCREMENT`, and `ON CONFLICT` clause formatting) when extracting async repository adapters.
