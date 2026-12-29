import crypto from 'node:crypto';
import { runInTransaction } from '../db/database.js';
import { getCurrentPeriodKeys, validateRunSubmission } from '../security.js';
import { formatPlayerStatsRow } from '../services/playerDataSync.js';

const VALID_PERIODS = new Set(['global', 'weekly', 'monthly']);
const VALID_MODES = new Set(['all', 'classic', 'coin_rush', 'no_board', 'rooftop']);

function getLeaderboardWindowSql(period, mode, now = new Date()) {
  const { weekKey, monthKey } = getCurrentPeriodKeys(now);
  const clauses = ['r.is_verified = 1'];
  const params = [];
  let periodKey = 'all-time';

  if (period === 'weekly') {
    clauses.push('r.week_key = ?');
    params.push(weekKey);
    periodKey = weekKey;
  } else if (period === 'monthly') {
    clauses.push('r.month_key = ?');
    params.push(monthKey);
    periodKey = monthKey;
  }

  if (mode !== 'all') {
    clauses.push('r.mode_id = ?');
    params.push(mode);
  }

  return { whereSql: clauses.join(' AND '), params, periodKey };
}

function getPersonalRank(db, userId, whereSql, params) {
  const row = db
    .prepare(
      `WITH ranked AS (
         SELECT r.user_id,
                MAX(r.score) AS best_score,
                MAX(r.distance) AS best_distance,
                COUNT(*) AS runs_count,
                ROW_NUMBER() OVER (ORDER BY MAX(r.score) DESC, MAX(r.distance) DESC, MIN(r.created_at) ASC) AS rank
         FROM leaderboard_runs r
         WHERE ${whereSql}
         GROUP BY r.user_id
       )
       SELECT rank, best_score AS bestScore, best_distance AS bestDistance, runs_count AS runsCount
       FROM ranked
       WHERE user_id = ?`
    )
    .get(...params, userId);
  return row || null;
}

export function handleSubmitRun(db, auth, body, sendJson) {
  const checked = validateRunSubmission(body);
  if (!checked.ok) {
    return sendJson(422, { error: checked.error, code: 'INVALID_RUN_TELEMETRY' });
  }

  const run = checked.run;
  const now = Date.now();
  const { weekKey, monthKey } = getCurrentPeriodKeys(new Date(now));

  const txResult = runInTransaction(db, () => {
    // Prevent replay submissions using same runToken
    if (run.runToken) {
      const existing = db
        .prepare('SELECT id, score, distance, coins, created_at AS createdAt FROM leaderboard_runs WHERE run_token = ?')
        .get(run.runToken);
      if (existing) {
        const statsRow = db.prepare('SELECT * FROM player_stats WHERE user_id = ?').get(auth.user.id);
        return {
          status: 200,
          body: {
            ok: true,
            duplicate: true,
            run: existing,
            stats: formatPlayerStatsRow(statsRow),
          },
        };
      }
    }

    const runId = `run_${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO leaderboard_runs (
         id, user_id, run_token, mode_id, city_id, score, distance, coins,
         duration_sec, near_misses, multiplier, is_verified, created_at, week_key, month_key
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    ).run(
      runId,
      auth.user.id,
      run.runToken,
      run.modeId,
      run.cityId,
      run.score,
      run.distance,
      run.coins,
      run.durationSec,
      run.nearMisses,
      run.multiplier,
      now,
      weekKey,
      monthKey
    );

    db.prepare(
      `UPDATE player_stats
       SET high_score = MAX(high_score, ?),
           best_distance = MAX(best_distance, ?),
           total_distance = total_distance + ?,
           lifetime_coins = lifetime_coins + ?,
           runs_completed = runs_completed + 1,
           near_misses = near_misses + ?,
           updated_at = ?
       WHERE user_id = ?`
    ).run(
      run.score,
      run.distance,
      run.distance,
      run.coins,
      run.nearMisses,
      now,
      auth.user.id
    );

    const statsRow = db.prepare('SELECT * FROM player_stats WHERE user_id = ?').get(auth.user.id);
    const gWin = getLeaderboardWindowSql('global', 'all', new Date(now));
    const wWin = getLeaderboardWindowSql('weekly', 'all', new Date(now));
    const mWin = getLeaderboardWindowSql('monthly', 'all', new Date(now));

    return {
      status: 201,
      body: {
        ok: true,
        duplicate: false,
        run: { id: runId, ...run, createdAt: now },
        stats: formatPlayerStatsRow(statsRow),
        personalRanks: {
          global: getPersonalRank(db, auth.user.id, gWin.whereSql, gWin.params),
          weekly: getPersonalRank(db, auth.user.id, wWin.whereSql, wWin.params),
          monthly: getPersonalRank(db, auth.user.id, mWin.whereSql, mWin.params),
        },
      },
    };
  });

  return sendJson(txResult.status, txResult.body);
}

export function handleGetLeaderboard(db, auth, query, sendJson) {
  const period = VALID_PERIODS.has(query.get('period')) ? query.get('period') : 'global';
  const mode = VALID_MODES.has(query.get('mode')) ? query.get('mode') : 'all';

  const rawPage = Number(query.get('page') || 1);
  const rawLimit = Number(query.get('limit') || 20);
  if (!Number.isFinite(rawPage) || !Number.isFinite(rawLimit)) {
    return sendJson(400, { error: 'Pagination parameters must be valid integers.' });
  }

  const page = Math.max(1, Math.min(1000, Math.floor(rawPage)));
  const limit = Math.max(1, Math.min(50, Math.floor(rawLimit)));
  const offset = (page - 1) * limit;

  const { whereSql, params, periodKey } = getLeaderboardWindowSql(period, mode);

  const countRow = db
    .prepare(
      `SELECT COUNT(DISTINCT r.user_id) AS totalPlayers
       FROM leaderboard_runs r
       WHERE ${whereSql}`
    )
    .get(...params);

  const totalPlayers = countRow?.totalPlayers || 0;
  const totalPages = Math.max(1, Math.ceil(totalPlayers / limit));

  const entries = db
    .prepare(
      `WITH ranked AS (
         SELECT r.user_id AS userId,
                MAX(r.score) AS bestScore,
                MAX(r.distance) AS bestDistance,
                MAX(r.coins) AS bestCoins,
                COUNT(*) AS runsCount,
                MAX(r.created_at) AS lastRunAt,
                ROW_NUMBER() OVER (ORDER BY MAX(r.score) DESC, MAX(r.distance) DESC, MIN(r.created_at) ASC) AS rank
         FROM leaderboard_runs r
         WHERE ${whereSql}
         GROUP BY r.user_id
       )
       SELECT rk.rank, rk.userId, u.username, u.avatar_char_id AS avatarCharId,
              COALESCE(ps.player_level, 1) AS level,
              rk.bestScore, rk.bestDistance, rk.bestCoins, rk.runsCount, rk.lastRunAt
       FROM ranked rk
       JOIN users u ON u.id = rk.userId
       LEFT JOIN player_stats ps ON ps.user_id = rk.userId
       ORDER BY rk.rank ASC
       LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset);

  const personalRank = auth ? getPersonalRank(db, auth.user.id, whereSql, params) : null;

  return sendJson(200, {
    period,
    periodKey,
    mode,
    page,
    limit,
    totalPlayers,
    totalPages,
    hasNext: page < totalPages,
    hasPrev: page > 1,
    entries,
    personalRank,
  });
}
