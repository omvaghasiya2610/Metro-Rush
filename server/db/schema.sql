-- Normalized relational schema for Metro Rush Online Services (SQLite 3 / PostgreSQL compatible types)
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL,
  avatar_char_id TEXT NOT NULL DEFAULT 'jake',
  role TEXT NOT NULL DEFAULT 'player' CHECK (role IN ('player', 'admin')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (length(trim(username)) BETWEEN 3 AND 22),
  CHECK (length(trim(email)) BETWEEN 5 AND 120)
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  device_id TEXT,
  user_agent TEXT,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS player_stats (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  high_score INTEGER NOT NULL DEFAULT 0 CHECK (high_score >= 0),
  player_xp INTEGER NOT NULL DEFAULT 0 CHECK (player_xp >= 0),
  player_level INTEGER NOT NULL DEFAULT 1 CHECK (player_level >= 1),
  total_coins INTEGER NOT NULL DEFAULT 0 CHECK (total_coins >= 0),
  keys_balance INTEGER NOT NULL DEFAULT 0 CHECK (keys_balance >= 0),
  total_distance INTEGER NOT NULL DEFAULT 0 CHECK (total_distance >= 0),
  best_distance INTEGER NOT NULL DEFAULT 0 CHECK (best_distance >= 0),
  lifetime_coins INTEGER NOT NULL DEFAULT 0 CHECK (lifetime_coins >= 0),
  runs_completed INTEGER NOT NULL DEFAULT 0 CHECK (runs_completed >= 0),
  near_misses INTEGER NOT NULL DEFAULT 0 CHECK (near_misses >= 0),
  max_near_miss_combo INTEGER NOT NULL DEFAULT 0 CHECK (max_near_miss_combo >= 0),
  missions_completed INTEGER NOT NULL DEFAULT 0 CHECK (missions_completed >= 0),
  daily_challenges_completed INTEGER NOT NULL DEFAULT 0 CHECK (daily_challenges_completed >= 0),
  secret_routes_entered INTEGER NOT NULL DEFAULT 0 CHECK (secret_routes_entered >= 0),
  favorite_character_id TEXT NOT NULL DEFAULT 'jake',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS cloud_saves (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  checksum TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  device_id TEXT,
  client_updated_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS save_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version >= 1),
  checksum TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT 'sync',
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, version)
);

CREATE INDEX IF NOT EXISTS idx_save_snapshots_user_ver ON save_snapshots(user_id, version DESC);

CREATE TABLE IF NOT EXISTS user_achievements (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  achievement_id TEXT NOT NULL,
  unlocked_at INTEGER NOT NULL,
  synced_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, achievement_id)
);

CREATE TABLE IF NOT EXISTS user_daily_challenges (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date_key TEXT NOT NULL,
  challenge_id TEXT NOT NULL,
  challenge_type TEXT NOT NULL CHECK (challenge_type IN ('coins', 'distance', 'missions', 'nearmiss')),
  goal INTEGER NOT NULL CHECK (goal >= 1),
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0),
  completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
  claimed INTEGER NOT NULL DEFAULT 0 CHECK (claimed IN (0, 1)),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, date_key, challenge_id)
);

CREATE TABLE IF NOT EXISTS leaderboard_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  run_token TEXT UNIQUE,
  mode_id TEXT NOT NULL DEFAULT 'classic',
  city_id TEXT NOT NULL DEFAULT 'mumbai',
  score INTEGER NOT NULL CHECK (score >= 0),
  distance INTEGER NOT NULL CHECK (distance >= 0),
  coins INTEGER NOT NULL CHECK (coins >= 0),
  duration_sec INTEGER NOT NULL CHECK (duration_sec >= 0),
  near_misses INTEGER NOT NULL DEFAULT 0 CHECK (near_misses >= 0),
  multiplier INTEGER NOT NULL DEFAULT 1 CHECK (multiplier BETWEEN 1 AND 50),
  is_verified INTEGER NOT NULL DEFAULT 1 CHECK (is_verified IN (0, 1)),
  created_at INTEGER NOT NULL,
  week_key TEXT NOT NULL,
  month_key TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_runs_user_score ON leaderboard_runs(user_id, score DESC);
CREATE INDEX IF NOT EXISTS idx_runs_week_score ON leaderboard_runs(week_key, is_verified, score DESC);
CREATE INDEX IF NOT EXISTS idx_runs_month_score ON leaderboard_runs(month_key, is_verified, score DESC);
CREATE INDEX IF NOT EXISTS idx_runs_mode ON leaderboard_runs(mode_id, is_verified, score DESC);
