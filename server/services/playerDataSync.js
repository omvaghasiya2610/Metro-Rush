import { ACHIEVEMENTS_CATALOG, generateDailyChallenges } from '../../src/progression/progressionEngine.js';
import { getTodayDateKey } from '../../src/catalog.js';
import {
  computeSaveChecksum,
  getFavoriteCharFromSave,
  getLevelFromXp,
} from '../security.js';

/**
 * Synchronizes normalized relational tables (player_stats, user_achievements, user_daily_challenges)
 * from a validated progression save inside a DB transaction.
 */
export function syncNormalizedTablesFromSave(db, userId, save, now = Date.now()) {
  const level = getLevelFromXp(save.playerXp || 0);
  const favChar = getFavoriteCharFromSave(save);

  db.prepare(`
    INSERT INTO player_stats (
      user_id, high_score, player_xp, player_level, total_coins, keys_balance,
      total_distance, best_distance, lifetime_coins, runs_completed,
      near_misses, max_near_miss_combo, missions_completed,
      daily_challenges_completed, secret_routes_entered, favorite_character_id, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      high_score = MAX(player_stats.high_score, excluded.high_score),
      player_xp = MAX(player_stats.player_xp, excluded.player_xp),
      player_level = MAX(player_stats.player_level, excluded.player_level),
      total_coins = excluded.total_coins,
      keys_balance = excluded.keys_balance,
      total_distance = MAX(player_stats.total_distance, excluded.total_distance),
      best_distance = MAX(player_stats.best_distance, excluded.best_distance),
      lifetime_coins = MAX(player_stats.lifetime_coins, excluded.lifetime_coins),
      runs_completed = MAX(player_stats.runs_completed, excluded.runs_completed),
      near_misses = MAX(player_stats.near_misses, excluded.near_misses),
      max_near_miss_combo = MAX(player_stats.max_near_miss_combo, excluded.max_near_miss_combo),
      missions_completed = MAX(player_stats.missions_completed, excluded.missions_completed),
      daily_challenges_completed = MAX(player_stats.daily_challenges_completed, excluded.daily_challenges_completed),
      secret_routes_entered = MAX(player_stats.secret_routes_entered, excluded.secret_routes_entered),
      favorite_character_id = excluded.favorite_character_id,
      updated_at = excluded.updated_at
  `).run(
    userId,
    Math.floor(save.highScore || 0),
    Math.floor(save.playerXp || 0),
    level,
    Math.floor(save.totalCoins || 0),
    Math.floor(save.keys || 0),
    Math.floor(save.stats?.totalDistance || 0),
    Math.floor(save.stats?.bestDistance || 0),
    Math.floor(save.stats?.lifetimeCoins || 0),
    Math.floor(save.stats?.runsCompleted || 0),
    Math.floor(save.stats?.nearMisses || 0),
    Math.floor(save.stats?.maxNearMissCombo || 0),
    Math.floor(save.stats?.missionsCompleted || 0),
    Math.floor(save.stats?.dailyChallengesCompleted || 0),
    Math.floor(save.stats?.secretRoutesEntered || 0),
    favChar,
    now
  );

  // Sync validated unlocked achievements
  const insertAch = db.prepare(`
    INSERT INTO user_achievements (user_id, achievement_id, unlocked_at, synced_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, achievement_id) DO NOTHING
  `);
  const validById = new Map(ACHIEVEMENTS_CATALOG.map((a) => [a.id, a]));
  for (const achId of save.unlockedAchievements || []) {
    const def = validById.get(achId);
    if (!def) continue;
    if (def.metric(save) >= def.goal) {
      insertAch.run(userId, achId, now, now);
    }
  }

  // Sync Daily Challenges monotonically
  const dc = save.dailyChallenges;
  if (dc?.dateKey && Array.isArray(dc.items)) {
    const upsertDc = db.prepare(`
      INSERT INTO user_daily_challenges (
        user_id, date_key, challenge_id, challenge_type, goal, progress, completed, claimed, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, date_key, challenge_id) DO UPDATE SET
        progress = MIN(user_daily_challenges.goal, MAX(user_daily_challenges.progress, excluded.progress)),
        completed = MAX(user_daily_challenges.completed, excluded.completed),
        claimed = MAX(user_daily_challenges.claimed, excluded.claimed),
        updated_at = excluded.updated_at
    `);
    for (const item of dc.items) {
      const progress = Math.min(item.goal, Math.max(0, Math.floor(item.progress || 0)));
      const completed = item.completed || progress >= item.goal ? 1 : 0;
      const claimed = item.claimed ? 1 : 0;
      upsertDc.run(
        userId,
        dc.dateKey,
        item.id,
        item.type,
        Math.max(1, Math.floor(item.goal)),
        progress,
        completed,
        claimed,
        now
      );
    }
  }
}

/**
 * Persists a versioned cloud save + snapshot row cleanly.
 */
export function writeCloudSaveRecord(db, userId, save, { version, deviceId = null, clientUpdatedAt = Date.now(), reason = 'sync', now = Date.now() }) {
  const payloadJson = JSON.stringify(save);
  const checksum = computeSaveChecksum(save);

  db.prepare(`
    INSERT INTO cloud_saves (user_id, version, checksum, payload_json, device_id, client_updated_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      version = excluded.version,
      checksum = excluded.checksum,
      payload_json = excluded.payload_json,
      device_id = COALESCE(excluded.device_id, cloud_saves.device_id),
      client_updated_at = excluded.client_updated_at,
      updated_at = excluded.updated_at
  `).run(userId, version, checksum, payloadJson, deviceId, Math.floor(clientUpdatedAt), now);

  db.prepare(`
    INSERT OR REPLACE INTO save_snapshots (user_id, version, checksum, payload_json, reason, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(userId, version, checksum, payloadJson, reason, now);

  // Retain latest 10 snapshots per user to bound table growth
  db.prepare(`
    DELETE FROM save_snapshots
    WHERE user_id = ? AND id NOT IN (
      SELECT id FROM save_snapshots WHERE user_id = ? ORDER BY version DESC LIMIT 10
    )
  `).run(userId, userId);

  syncNormalizedTablesFromSave(db, userId, save, now);

  return { version, checksum, updatedAt: now };
}

/**
 * Reads and verifies cloud save JSON integrity via stored SHA-256 checksum.
 */
export function readVerifiedCloudSave(db, userId) {
  const row = db
    .prepare('SELECT version, checksum, payload_json, device_id, client_updated_at, updated_at FROM cloud_saves WHERE user_id = ?')
    .get(userId);
  if (!row) return null;

  let parsed = null;
  try {
    parsed = JSON.parse(row.payload_json);
  } catch {
    return { corrupted: true, version: row.version };
  }
  const actualChecksum = computeSaveChecksum(parsed);
  if (actualChecksum !== row.checksum) {
    return { corrupted: true, version: row.version };
  }
  return {
    corrupted: false,
    version: row.version,
    checksum: row.checksum,
    deviceId: row.device_id,
    clientUpdatedAt: row.client_updated_at,
    updatedAt: row.updated_at,
    save: parsed,
  };
}

/**
 * Returns deterministic Daily Challenges for `dateKey` overlaid with any server-persisted user progress.
 */
export function getOrInitDailyChallengesForUser(db, userId, dateKey = getTodayDateKey()) {
  const generated = generateDailyChallenges(dateKey);
  const rows = db
    .prepare(
      'SELECT challenge_id, goal, progress, completed, claimed FROM user_daily_challenges WHERE user_id = ? AND date_key = ?'
    )
    .all(userId, dateKey);
  const byId = new Map(rows.map((r) => [r.challenge_id, r]));

  return {
    dateKey,
    items: generated.items.map((tpl) => {
      const row = byId.get(tpl.id);
      if (!row) return tpl;
      const progress = Math.min(tpl.goal, Math.max(0, row.progress || 0));
      return {
        ...tpl,
        progress,
        completed: Boolean(row.completed || progress >= tpl.goal),
        claimed: Boolean(row.claimed),
      };
    }),
  };
}

export function formatPlayerStatsRow(row) {
  if (!row) return null;
  return {
    highScore: row.high_score,
    playerXp: row.player_xp,
    playerLevel: row.player_level,
    totalCoins: row.total_coins,
    keys: row.keys_balance,
    totalDistance: row.total_distance,
    bestDistance: row.best_distance,
    lifetimeCoins: row.lifetime_coins,
    runsCompleted: row.runs_completed,
    nearMisses: row.near_misses,
    maxNearMissCombo: row.max_near_miss_combo,
    missionsCompleted: row.missions_completed,
    dailyChallengesCompleted: row.daily_challenges_completed,
    secretRoutesEntered: row.secret_routes_entered,
    favoriteCharacterId: row.favorite_character_id,
    updatedAt: row.updated_at,
  };
}
