import { CHARACTERS, getTodayDateKey } from '../../src/catalog.js';
import {
  ACHIEVEMENTS_CATALOG,
  applyXpGain,
  ensureProgressionState,
  getLevelProgress,
} from '../../src/progression/progressionEngine.js';
import { mergeProgressionSaves } from '../../src/progression/syncManager.js';
import { createDefaultSave } from '../../src/ui/saveStore.js';
import { runInTransaction } from '../db/database.js';
import {
  computeSaveChecksum,
  getCurrentPeriodKeys,
  getLevelFromXp,
  validateAndSanitizeCloudSave,
  validateUsername,
} from '../security.js';
import {
  formatPlayerStatsRow,
  getOrInitDailyChallengesForUser,
  readVerifiedCloudSave,
  syncNormalizedTablesFromSave,
  writeCloudSaveRecord,
} from '../services/playerDataSync.js';

const VALID_CHAR_IDS = new Set(CHARACTERS.map((c) => c.id));

function queryPersonalRanks(db, userId) {
  const { weekKey, monthKey } = getCurrentPeriodKeys();
  const computeRank = (whereSql, params) => {
    const row = db
      .prepare(
        `WITH ranked AS (
           SELECT user_id, MAX(score) AS best_score, MAX(distance) AS best_dist, MIN(created_at) AS first_at,
                  ROW_NUMBER() OVER (ORDER BY MAX(score) DESC, MAX(distance) DESC, MIN(created_at) ASC) AS rank
           FROM leaderboard_runs
           WHERE is_verified = 1 ${whereSql}
           GROUP BY user_id
         )
         SELECT rank, best_score FROM ranked WHERE user_id = ?`
      )
      .get(...params, userId);
    return row ? { rank: row.rank, score: row.best_score } : null;
  };

  return {
    global: computeRank('', []),
    weekly: computeRank('AND week_key = ?', [weekKey]),
    monthly: computeRank('AND month_key = ?', [monthKey]),
  };
}

export function handleGetProfile(db, auth, sendJson) {
  const statsRow = db.prepare('SELECT * FROM player_stats WHERE user_id = ?').get(auth.user.id);
  const achRows = db
    .prepare('SELECT achievement_id, unlocked_at FROM user_achievements WHERE user_id = ?')
    .all(auth.user.id);
  const cloud = db
    .prepare('SELECT version, updated_at, checksum FROM cloud_saves WHERE user_id = ?')
    .get(auth.user.id);

  const stats = formatPlayerStatsRow(statsRow);
  const lp = getLevelProgress(stats?.playerXp || 0);
  const daily = getOrInitDailyChallengesForUser(db, auth.user.id, getTodayDateKey());
  const ranks = queryPersonalRanks(db, auth.user.id);

  return sendJson(200, {
    user: auth.user,
    levelProgress: lp,
    stats,
    achievementsUnlockedCount: achRows.length,
    achievementsTotalCount: ACHIEVEMENTS_CATALOG.length,
    dailyChallenges: daily,
    ranks,
    cloudMeta: cloud
      ? { version: cloud.version, checksum: cloud.checksum, updatedAt: cloud.updated_at }
      : null,
  });
}

export function handleUpdateProfile(db, auth, body, sendJson) {
  if (!body || typeof body !== 'object') {
    return sendJson(400, { error: 'Invalid profile update payload.' });
  }

  let nextUsername = auth.user.username;
  if (body.username !== undefined) {
    const uCheck = validateUsername(body.username);
    if (!uCheck.ok) return sendJson(400, { error: uCheck.error, code: 'INVALID_USERNAME' });
    nextUsername = uCheck.value;
  }

  let nextAvatar = auth.user.avatarCharId;
  if (body.avatarCharId !== undefined) {
    const cand = String(body.avatarCharId);
    if (!VALID_CHAR_IDS.has(cand)) {
      return sendJson(400, { error: 'Unknown avatar character ID.', code: 'INVALID_AVATAR' });
    }
    nextAvatar = cand;
  }

  const now = Date.now();
  try {
    runInTransaction(db, () => {
      db.prepare('UPDATE users SET username = ?, avatar_char_id = ?, updated_at = ? WHERE id = ?').run(
        nextUsername,
        nextAvatar,
        now,
        auth.user.id
      );

      const verified = readVerifiedCloudSave(db, auth.user.id);
      if (verified && !verified.corrupted) {
        const updatedSave = ensureProgressionState(verified.save);
        updatedSave.profile.username = nextUsername;
        updatedSave.profile.avatarCharId = nextAvatar;
        writeCloudSaveRecord(db, auth.user.id, updatedSave, {
          version: verified.version + 1,
          reason: 'profile_update',
          now,
        });
      }
    });
  } catch (err) {
    if (String(err?.message || '').includes('UNIQUE')) {
      return sendJson(409, { error: 'Username is already taken.', code: 'USERNAME_EXISTS' });
    }
    throw err;
  }

  return sendJson(200, {
    user: {
      ...auth.user,
      username: nextUsername,
      avatarCharId: nextAvatar,
    },
  });
}

export function handleGetStats(db, auth, sendJson) {
  const statsRow = db.prepare('SELECT * FROM player_stats WHERE user_id = ?').get(auth.user.id);
  const recentRuns = db
    .prepare(
      `SELECT id, mode_id AS modeId, city_id AS cityId, score, distance, coins, duration_sec AS durationSec, near_misses AS nearMisses, multiplier, created_at AS createdAt
       FROM leaderboard_runs
       WHERE user_id = ? AND is_verified = 1
       ORDER BY created_at DESC
       LIMIT 10`
    )
    .all(auth.user.id);

  const stats = formatPlayerStatsRow(statsRow);
  return sendJson(200, {
    stats,
    levelProgress: getLevelProgress(stats?.playerXp || 0),
    recentRuns,
  });
}

export function handleGetCloudSave(db, auth, sendJson) {
  const cloud = readVerifiedCloudSave(db, auth.user.id);
  if (!cloud) {
    return sendJson(404, { error: 'No cloud save found for account.', code: 'CLOUD_SAVE_NOT_FOUND' });
  }
  if (cloud.corrupted) {
    return sendJson(422, { error: 'Stored cloud save failed integrity checksum.', code: 'CLOUD_SAVE_CORRUPTED' });
  }

  const snapshots = db
    .prepare(
      'SELECT version, checksum, reason, created_at AS createdAt FROM save_snapshots WHERE user_id = ? ORDER BY version DESC LIMIT 10'
    )
    .all(auth.user.id);

  return sendJson(200, {
    version: cloud.version,
    checksum: cloud.checksum,
    deviceId: cloud.deviceId,
    updatedAt: cloud.updatedAt,
    save: cloud.save,
    snapshots,
  });
}

export function handlePutCloudSave(db, auth, body, sendJson) {
  if (!body || typeof body !== 'object') {
    return sendJson(400, { error: 'Request body must be a JSON object.' });
  }

  const validated = validateAndSanitizeCloudSave(body.save, body.checksum ?? null);
  if (!validated.ok) {
    return sendJson(400, { error: validated.error, code: 'CORRUPTED_SAVE_PAYLOAD' });
  }

  const expectedVersion =
    body.expectedVersion !== undefined && body.expectedVersion !== null
      ? Math.floor(Number(body.expectedVersion))
      : undefined;
  const strategy = body.strategy === 'merge' ? 'merge' : 'strict';
  const deviceId = typeof body.deviceId === 'string' ? body.deviceId.slice(0, 64) : null;
  const now = Date.now();

  const txResult = runInTransaction(db, () => {
    const existing = readVerifiedCloudSave(db, auth.user.id);
    if (existing?.corrupted) {
      return { status: 422, body: { error: 'Existing server save corrupted.', code: 'CLOUD_SAVE_CORRUPTED' } };
    }

    if (existing && expectedVersion !== undefined && expectedVersion !== existing.version) {
      if (strategy !== 'merge') {
        return {
          status: 409,
          body: {
            error: 'Cloud save conflict: server has a newer version.',
            code: 'VERSION_CONFLICT',
            serverVersion: existing.version,
            serverChecksum: existing.checksum,
            serverUpdatedAt: existing.updatedAt,
            serverSave: existing.save,
          },
        };
      }

      const merged = mergeProgressionSaves(validated.save, existing.save);
      const revalidated = validateAndSanitizeCloudSave(merged);
      const nextVersion = existing.version + 1;
      const meta = writeCloudSaveRecord(db, auth.user.id, revalidated.save, {
        version: nextVersion,
        deviceId,
        clientUpdatedAt: Number(body.clientUpdatedAt) || now,
        reason: 'conflict_merge',
        now,
      });
      return {
        status: 200,
        body: {
          ok: true,
          conflictResolved: true,
          version: meta.version,
          checksum: meta.checksum,
          updatedAt: meta.updatedAt,
          save: revalidated.save,
        },
      };
    }

    const nextVersion = (existing?.version || 0) + 1;
    const meta = writeCloudSaveRecord(db, auth.user.id, validated.save, {
      version: nextVersion,
      deviceId,
      clientUpdatedAt: Number(body.clientUpdatedAt) || now,
      reason: 'cloud_save',
      now,
    });

    return {
      status: 200,
      body: {
        ok: true,
        conflictResolved: false,
        version: meta.version,
        checksum: meta.checksum,
        updatedAt: meta.updatedAt,
        save: validated.save,
      },
    };
  });

  return sendJson(txResult.status, txResult.body);
}

export function handleRestoreCloudSave(db, auth, body, sendJson) {
  const targetVersion =
    body?.version !== undefined && body?.version !== null ? Math.floor(Number(body.version)) : null;

  const txResult = runInTransaction(db, () => {
    const latest = readVerifiedCloudSave(db, auth.user.id);

    if (targetVersion === null) {
      if (!latest) {
        return { status: 404, body: { error: 'No cloud save exists to restore.', code: 'CLOUD_SAVE_NOT_FOUND' } };
      }
      if (latest.corrupted) {
        return { status: 422, body: { error: 'Cloud save checksum failed verification.', code: 'CLOUD_SAVE_CORRUPTED' } };
      }
      syncNormalizedTablesFromSave(db, auth.user.id, latest.save, Date.now());
      return {
        status: 200,
        body: {
          ok: true,
          restoredVersion: latest.version,
          version: latest.version,
          checksum: latest.checksum,
          updatedAt: latest.updatedAt,
          save: latest.save,
        },
      };
    }

    if (!Number.isFinite(targetVersion) || targetVersion < 1) {
      return { status: 400, body: { error: 'Invalid snapshot version.' } };
    }

    const snap = db
      .prepare('SELECT version, checksum, payload_json, created_at FROM save_snapshots WHERE user_id = ? AND version = ?')
      .get(auth.user.id, targetVersion);
    if (!snap) {
      return { status: 404, body: { error: `Snapshot version ${targetVersion} not found.`, code: 'SNAPSHOT_NOT_FOUND' } };
    }

    let parsed;
    try {
      parsed = JSON.parse(snap.payload_json);
    } catch {
      return { status: 422, body: { error: 'Snapshot JSON corrupted.', code: 'SNAPSHOT_CORRUPTED' } };
    }
    if (computeSaveChecksum(parsed) !== snap.checksum) {
      return { status: 422, body: { error: 'Snapshot checksum verification failed.', code: 'SNAPSHOT_CORRUPTED' } };
    }

    const nextVersion = Math.max(latest?.version || 0, targetVersion) + 1;
    const now = Date.now();
    const meta = writeCloudSaveRecord(db, auth.user.id, parsed, {
      version: nextVersion,
      reason: `restore_v${targetVersion}`,
      now,
    });
    return {
      status: 200,
      body: {
        ok: true,
        restoredVersion: targetVersion,
        version: meta.version,
        checksum: meta.checksum,
        updatedAt: meta.updatedAt,
        save: parsed,
      },
    };
  });

  return sendJson(txResult.status, txResult.body);
}

export function handleCrossDeviceSync(db, auth, body, sendJson) {
  const clientPayload = body?.save || body;
  const validated = validateAndSanitizeCloudSave(clientPayload, body?.checksum ?? null);
  if (!validated.ok) {
    return sendJson(400, { error: validated.error, code: 'INVALID_SYNC_PAYLOAD' });
  }

  const baseVersion =
    body?.baseVersion !== undefined && body?.baseVersion !== null
      ? Math.floor(Number(body.baseVersion))
      : undefined;
  const deviceId = typeof body?.deviceId === 'string' ? body.deviceId.slice(0, 64) : null;
  const now = Date.now();

  const res = runInTransaction(db, () => {
    const existing = readVerifiedCloudSave(db, auth.user.id);
    if (existing?.corrupted) {
      return { status: 422, body: { error: 'Server cloud save corrupted.', code: 'CLOUD_SAVE_CORRUPTED' } };
    }

    const conflictResolved = Boolean(existing && baseVersion !== undefined && baseVersion !== existing.version);
    const mergedRaw = existing ? mergeProgressionSaves(validated.save, existing.save) : validated.save;

    // Also pull any server-authoritative daily challenge claims & achievements
    const dailyKey = mergedRaw.dailyChallenges?.dateKey || getTodayDateKey();
    const serverDaily = getOrInitDailyChallengesForUser(db, auth.user.id, dailyKey);
    for (const item of mergedRaw.dailyChallenges?.items || []) {
      const srv = serverDaily.items.find((d) => d.id === item.id);
      if (srv) {
        item.progress = Math.min(item.goal, Math.max(item.progress || 0, srv.progress || 0));
        item.completed = Boolean(item.completed || srv.completed || item.progress >= item.goal);
        item.claimed = Boolean(item.claimed || srv.claimed);
      }
    }

    const cleanMerged = validateAndSanitizeCloudSave(mergedRaw).save;
    const nextVersion = (existing?.version || 0) + 1;
    const meta = writeCloudSaveRecord(db, auth.user.id, cleanMerged, {
      version: nextVersion,
      deviceId,
      clientUpdatedAt: Number(body?.clientUpdatedAt) || now,
      reason: body?.reason ? String(body.reason).slice(0, 32) : 'cross_device_sync',
      now,
    });

    const statsRow = db.prepare('SELECT * FROM player_stats WHERE user_id = ?').get(auth.user.id);
    return {
      status: 200,
      body: {
        synced: true,
        conflictResolved,
        version: meta.version,
        checksum: meta.checksum,
        updatedAt: meta.updatedAt,
        save: cleanMerged,
        stats: formatPlayerStatsRow(statsRow),
      },
    };
  });

  return sendJson(res.status, res.body);
}

export function handleGetAchievements(db, auth, sendJson) {
  const cloud = readVerifiedCloudSave(db, auth.user.id);
  const save = cloud && !cloud.corrupted ? cloud.save : createDefaultSave();
  const rows = db
    .prepare('SELECT achievement_id, unlocked_at, synced_at FROM user_achievements WHERE user_id = ?')
    .all(auth.user.id);
  const unlockedMap = new Map(rows.map((r) => [r.achievement_id, r]));

  const items = ACHIEVEMENTS_CATALOG.map((ach) => {
    const row = unlockedMap.get(ach.id);
    const metricVal = Math.max(0, Math.floor(Number(ach.metric(save)) || 0));
    return {
      id: ach.id,
      category: ach.category,
      name: ach.name,
      desc: ach.desc,
      goal: ach.goal,
      progress: Math.min(ach.goal, metricVal),
      unlocked: Boolean(row),
      unlockedAt: row?.unlocked_at || null,
      rewardCoins: ach.rewardCoins,
      rewardKeys: ach.rewardKeys,
      rewardXp: ach.rewardXp,
      rewardCosmetic: ach.rewardCosmetic || null,
    };
  });

  return sendJson(200, {
    unlockedCount: rows.length,
    totalCount: ACHIEVEMENTS_CATALOG.length,
    achievements: items,
  });
}

export function handleSyncAchievements(db, auth, body, sendJson) {
  const saveToCheck = body?.save && typeof body.save === 'object' ? body.save : null;
  const now = Date.now();

  const res = runInTransaction(db, () => {
    const cloud = readVerifiedCloudSave(db, auth.user.id);
    let activeSave = cloud && !cloud.corrupted ? cloud.save : ensureProgressionState(createDefaultSave());
    if (saveToCheck) {
      const val = validateAndSanitizeCloudSave(saveToCheck);
      if (!val.ok) return { status: 400, body: { error: val.error, code: 'INVALID_SAVE' } };
      activeSave = mergeProgressionSaves(val.save, activeSave);
    }

    const existingRows = db
      .prepare('SELECT achievement_id FROM user_achievements WHERE user_id = ?')
      .all(auth.user.id);
    const existingSet = new Set(existingRows.map((r) => r.achievement_id));
    const newlySynced = [];

    const insertAch = db.prepare(
      'INSERT INTO user_achievements (user_id, achievement_id, unlocked_at, synced_at) VALUES (?, ?, ?, ?)'
    );

    for (const ach of ACHIEVEMENTS_CATALOG) {
      if (existingSet.has(ach.id)) continue;
      if (ach.metric(activeSave) >= ach.goal) {
        insertAch.run(auth.user.id, ach.id, now, now);
        if (!activeSave.unlockedAchievements.includes(ach.id)) {
          activeSave.unlockedAchievements.push(ach.id);
        }
        newlySynced.push(ach.id);
      }
    }

    if (newlySynced.length > 0 || saveToCheck) {
      const nextVersion = (cloud?.version || 0) + 1;
      writeCloudSaveRecord(db, auth.user.id, activeSave, {
        version: nextVersion,
        reason: 'achievement_sync',
        now,
      });
    }

    return {
      status: 200,
      body: {
        ok: true,
        newlySynced,
        totalUnlocked: existingSet.size + newlySynced.length,
      },
    };
  });

  return sendJson(res.status, res.body);
}

export function handleGetDailyChallenges(db, auth, query, sendJson) {
  const dateKey = query.get('date') || getTodayDateKey();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    return sendJson(400, { error: 'Invalid date parameter. Expected YYYY-MM-DD.' });
  }
  const daily = getOrInitDailyChallengesForUser(db, auth.user.id, dateKey);
  return sendJson(200, daily);
}

export function handleSyncDailyChallenges(db, auth, body, sendJson) {
  if (!body || typeof body !== 'object') {
    return sendJson(400, { error: 'Invalid daily challenge sync body.' });
  }
  const dateKey = typeof body.dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.dateKey)
    ? body.dateKey
    : getTodayDateKey();
  const progressByType = body.progressByType && typeof body.progressByType === 'object' ? body.progressByType : {};
  const claimId = typeof body.claimChallengeId === 'string' ? body.claimChallengeId : null;
  const now = Date.now();

  const tx = runInTransaction(db, () => {
    const daily = getOrInitDailyChallengesForUser(db, auth.user.id, dateKey);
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

    for (const item of daily.items) {
      const submitted = Math.max(0, Math.floor(Number(progressByType[item.id] ?? progressByType[item.type] ?? item.progress) || 0));
      item.progress = Math.min(item.goal, Math.max(item.progress, submitted));
      item.completed = Boolean(item.completed || item.progress >= item.goal);
      upsertDc.run(
        auth.user.id,
        dateKey,
        item.id,
        item.type,
        item.goal,
        item.progress,
        item.completed ? 1 : 0,
        item.claimed ? 1 : 0,
        now
      );
    }

    let claimedChallenge = null;
    if (claimId) {
      const target = daily.items.find((i) => i.id === claimId || i.type === claimId);
      if (!target) {
        return { status: 404, body: { error: 'Daily challenge not found.', code: 'CHALLENGE_NOT_FOUND' } };
      }
      if (target.claimed) {
        return { status: 409, body: { error: 'Daily challenge reward already claimed.', code: 'ALREADY_CLAIMED' } };
      }
      if (target.progress < target.goal) {
        return { status: 400, body: { error: 'Daily challenge is not complete yet.', code: 'CHALLENGE_INCOMPLETE' } };
      }

      target.claimed = true;
      upsertDc.run(auth.user.id, dateKey, target.id, target.type, target.goal, target.progress, 1, 1, now);

      const cloud = readVerifiedCloudSave(db, auth.user.id);
      if (cloud && !cloud.corrupted) {
        const nextSave = ensureProgressionState(cloud.save, dateKey);
        nextSave.totalCoins += target.rewardCoins;
        nextSave.keys += target.rewardKeys;
        nextSave.stats.dailyChallengesCompleted = (nextSave.stats.dailyChallengesCompleted || 0) + 1;
        applyXpGain(nextSave, target.rewardXp, 'daily', `srv-daily:${dateKey}:${target.id}`);
        const dcItem = nextSave.dailyChallenges?.items?.find((x) => x.id === target.id);
        if (dcItem) {
          dcItem.progress = target.progress;
          dcItem.completed = true;
          dcItem.claimed = true;
        }
        writeCloudSaveRecord(db, auth.user.id, nextSave, {
          version: cloud.version + 1,
          reason: `daily_claim_${target.id}`,
          now,
        });
      } else {
        const currentStats = db.prepare('SELECT player_xp FROM player_stats WHERE user_id = ?').get(auth.user.id);
        const nextXp = (currentStats?.player_xp || 0) + target.rewardXp;
        db.prepare(
          `UPDATE player_stats
           SET total_coins = total_coins + ?,
               keys_balance = keys_balance + ?,
               player_xp = ?,
               player_level = ?,
               daily_challenges_completed = daily_challenges_completed + 1,
               updated_at = ?
           WHERE user_id = ?`
        ).run(target.rewardCoins, target.rewardKeys, nextXp, getLevelFromXp(nextXp), now, auth.user.id);
      }
      claimedChallenge = target;
    }

    const statsRow = db.prepare('SELECT * FROM player_stats WHERE user_id = ?').get(auth.user.id);
    return {
      status: 200,
      body: {
        ok: true,
        dateKey,
        items: daily.items,
        claimedChallenge,
        stats: formatPlayerStatsRow(statsRow),
      },
    };
  });

  return sendJson(tx.status, tx.body);
}
