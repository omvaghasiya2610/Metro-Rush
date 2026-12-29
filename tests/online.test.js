import test from 'node:test';
import assert from 'node:assert/strict';

import { createMetroRushServer } from '../server/app.js';
import { computeSaveChecksum } from '../server/security.js';
import { ensureProgressionState } from '../src/progression/progressionEngine.js';
import { createDefaultSave } from '../src/ui/saveStore.js';
import { OnlineServicesClient } from '../src/api/onlineClient.js';

async function startTestServer(extraOpts = {}) {
  const { server, db, rateLimiter } = createMetroRushServer({
    dbPath: ':memory:',
    allowedOrigins: ['*'],
    ...extraOpts,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}/api`;

  return {
    baseUrl,
    db,
    rateLimiter,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
      db.close();
    },
  };
}

async function apiJson(baseUrl, path, { method = 'GET', token = null, body = undefined } = {}) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, headers: res.headers, data };
}

test('Auth: register, duplicate rejection, scrypt login, protected session & logout revocation', async () => {
  const srv = await startTestServer();
  try {
    // Protected route rejects anonymous call
    const unauth = await apiJson(srv.baseUrl, '/profile');
    assert.equal(unauth.status, 401);

    // Health check passes
    const health = await apiJson(srv.baseUrl, '/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.database, 'connected');

    // Invalid inputs fail validation
    const badReg = await apiJson(srv.baseUrl, '/auth/register', {
      method: 'POST',
      body: { username: 'x', email: 'not-an-email', password: '123' },
    });
    assert.equal(badReg.status, 400);

    // Valid registration returns token, sets HttpOnly cookie, hashes password securely
    const regRes = await apiJson(srv.baseUrl, '/auth/register', {
      method: 'POST',
      body: { username: 'DashKing', email: 'dash@metro.dev', password: 'StrongPassword99!' },
    });
    assert.equal(regRes.status, 201);
    assert.ok(regRes.data.token && regRes.data.token.length >= 32);
    assert.equal(regRes.data.user.username, 'DashKing');
    assert.match(regRes.headers.get('set-cookie') || '', /metro_session=.*HttpOnly/i);

    const dbUser = srv.db.prepare('SELECT password_hash FROM users WHERE email = ?').get('dash@metro.dev');
    assert.ok(dbUser.password_hash.startsWith('scrypt$'));
    assert.ok(!dbUser.password_hash.includes('StrongPassword99!'));

    // Duplicate email rejected with 409
    const dup = await apiJson(srv.baseUrl, '/auth/register', {
      method: 'POST',
      body: { username: 'OtherName', email: 'DASH@METRO.DEV', password: 'AnotherPassword1!' },
    });
    assert.equal(dup.status, 409);

    // Wrong password rejected cleanly
    const badLogin = await apiJson(srv.baseUrl, '/auth/login', {
      method: 'POST',
      body: { identifier: 'dash@metro.dev', password: 'WrongPassword!' },
    });
    assert.equal(badLogin.status, 401);

    // Username login succeeds
    const okLogin = await apiJson(srv.baseUrl, '/auth/login', {
      method: 'POST',
      body: { identifier: 'DashKing', password: 'StrongPassword99!' },
    });
    assert.equal(okLogin.status, 200);
    const tok = okLogin.data.token;

    // Session endpoint returns authenticated profile
    const sess = await apiJson(srv.baseUrl, '/auth/session', { token: tok });
    assert.equal(sess.status, 200);
    assert.equal(sess.data.authenticated, true);
    assert.equal(sess.data.user.username, 'DashKing');

    // Logout revokes token immediately
    const out = await apiJson(srv.baseUrl, '/auth/logout', { method: 'POST', token: tok, body: {} });
    assert.equal(out.status, 200);
    const afterLogout = await apiJson(srv.baseUrl, '/profile', { token: tok });
    assert.equal(afterLogout.status, 401);
  } finally {
    await srv.close();
  }
});

test('Runs & Leaderboard: server-side score validation, global/weekly/monthly windows, pagination & personal rank', async () => {
  const srv = await startTestServer();
  try {
    const tokens = [];
    const scores = [1200, 9500, 4800, 15200];
    for (let i = 0; i < 4; i++) {
      const reg = await apiJson(srv.baseUrl, '/auth/register', {
        method: 'POST',
        body: {
          username: `Runner_${i + 1}`,
          email: `r${i + 1}@metro.dev`,
          password: 'Password123!',
        },
      });
      tokens.push(reg.data.token);
    }

    // Tampered impossible scores rejected with 422
    const cheatDist = await apiJson(srv.baseUrl, '/runs', {
      method: 'POST',
      token: tokens[0],
      body: { score: 50000, distance: 8000, coins: 100, durationSec: 4, multiplier: 2 },
    });
    assert.equal(cheatDist.status, 422);

    const cheatScore = await apiJson(srv.baseUrl, '/runs', {
      method: 'POST',
      token: tokens[0],
      body: { score: 9000000, distance: 120, coins: 15, durationSec: 12, multiplier: 1 },
    });
    assert.equal(cheatScore.status, 422);

    // Submit valid runs + verify idempotent runToken deduplication
    for (let i = 0; i < 4; i++) {
      const runRes = await apiJson(srv.baseUrl, '/runs', {
        method: 'POST',
        token: tokens[i],
        body: {
          score: scores[i],
          distance: 400 + i * 250,
          coins: 50 + i * 20,
          durationSec: 45 + i * 15,
          nearMisses: 2,
          multiplier: 5,
          modeId: 'classic',
          cityId: 'mumbai',
          runToken: `tok_run_${i}_abc12345`,
        },
      });
      assert.equal(runRes.status, 201);
    }

    // Replay same runToken -> returns idempotent duplicate without double-incrementing runsCompleted
    const replay = await apiJson(srv.baseUrl, '/runs', {
      method: 'POST',
      token: tokens[0],
      body: {
        score: scores[0],
        distance: 400,
        coins: 50,
        durationSec: 45,
        nearMisses: 2,
        multiplier: 5,
        runToken: 'tok_run_0_abc12345',
      },
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.data.duplicate, true);
    assert.equal(replay.data.stats.runsCompleted, 1);

    // Leaderboard page 1 (limit=2) -> Runner_4 (#1: 15200), Runner_2 (#2: 9500)
    // Authenticated as Runner_1 (scores[0]=1200 -> rank #4 even when querying page 1!)
    const page1 = await apiJson(srv.baseUrl, '/leaderboard?period=global&page=1&limit=2', {
      token: tokens[0],
    });
    assert.equal(page1.status, 200);
    assert.equal(page1.data.totalPlayers, 4);
    assert.equal(page1.data.totalPages, 2);
    assert.equal(page1.data.hasNext, true);
    assert.equal(page1.data.entries[0].username, 'Runner_4');
    assert.equal(page1.data.entries[0].rank, 1);
    assert.equal(page1.data.entries[1].username, 'Runner_2');
    assert.equal(page1.data.personalRank.rank, 4);
    assert.equal(page1.data.personalRank.bestScore, 1200);

    // Leaderboard page 2 + weekly + monthly queries
    const page2 = await apiJson(srv.baseUrl, '/leaderboard?period=weekly&page=2&limit=2');
    assert.equal(page2.status, 200);
    assert.equal(page2.data.entries.length, 2);
    assert.equal(page2.data.entries[1].username, 'Runner_1');

    const monthly = await apiJson(srv.baseUrl, '/leaderboard?period=monthly&mode=classic&page=1&limit=10');
    assert.equal(monthly.status, 200);
    assert.equal(monthly.data.entries.length, 4);
  } finally {
    await srv.close();
  }
});

test('Cloud Save, Restore, Conflict Resolution, Corrupted Data Guard & Cross-Device Sync', async () => {
  const srv = await startTestServer();
  try {
    const reg = await apiJson(srv.baseUrl, '/auth/register', {
      method: 'POST',
      body: { username: 'CloudTester', email: 'cloud@metro.dev', password: 'CloudPass99!' },
    });
    const tok = reg.data.token;
    const baseSave = ensureProgressionState(reg.data.cloudSave.save);

    // Corrupt payload (negative high score / invalid checksum) rejected
    const badChecksumSave = structuredClone(baseSave);
    badChecksumSave.highScore = 500;
    const corruptedRes = await apiJson(srv.baseUrl, '/cloud-save', {
      method: 'PUT',
      token: tok,
      body: {
        save: badChecksumSave,
        checksum: '0'.repeat(64),
        expectedVersion: 1,
      },
    });
    assert.equal(corruptedRes.status, 400);

    // Valid upload from Device A bumps v1 -> v2
    const devASave = structuredClone(baseSave);
    devASave.highScore = 3000;
    devASave.totalCoins = 950;
    devASave.ownedBoards = ['starboard', 'freestyler'];
    const putA = await apiJson(srv.baseUrl, '/cloud-save', {
      method: 'PUT',
      token: tok,
      body: {
        save: devASave,
        checksum: computeSaveChecksum(devASave),
        expectedVersion: 1,
        deviceId: 'mac-desktop',
      },
    });
    assert.equal(putA.status, 200);
    assert.equal(putA.data.version, 2);

    // Stale Device B tries strict write with expectedVersion: 1 -> receives 409 Conflict
    const devBSave = structuredClone(baseSave);
    devBSave.highScore = 2200;
    devBSave.stats.totalDistance = 1500;
    devBSave.ownedCharacters = ['jake', 'tricky'];
    const conflictRes = await apiJson(srv.baseUrl, '/cloud-save', {
      method: 'PUT',
      token: tok,
      body: {
        save: devBSave,
        expectedVersion: 1,
        strategy: 'strict',
        deviceId: 'mobile-iphone',
      },
    });
    assert.equal(conflictRes.status, 409);
    assert.equal(conflictRes.data.code, 'VERSION_CONFLICT');
    assert.equal(conflictRes.data.serverVersion, 2);

    // Device B resolves conflict via merge strategy or /api/sync -> v3 merges both sets monotonically!
    const syncRes = await apiJson(srv.baseUrl, '/sync', {
      method: 'POST',
      token: tok,
      body: {
        save: devBSave,
        baseVersion: 1,
        deviceId: 'mobile-iphone',
      },
    });
    assert.equal(syncRes.status, 200);
    assert.equal(syncRes.data.conflictResolved, true);
    assert.equal(syncRes.data.version, 3);
    assert.equal(syncRes.data.save.highScore, 3000);
    assert.equal(syncRes.data.save.stats.totalDistance, 1500);
    assert.ok(syncRes.data.save.ownedBoards.includes('freestyler'));
    assert.ok(syncRes.data.save.ownedCharacters.includes('tricky'));

    // Snapshot restore back to v2 creates v4 with v2 contents
    const restoreV2 = await apiJson(srv.baseUrl, '/cloud-save/restore', {
      method: 'POST',
      token: tok,
      body: { version: 2 },
    });
    assert.equal(restoreV2.status, 200);
    assert.equal(restoreV2.data.restoredVersion, 2);
    assert.equal(restoreV2.data.version, 4);
    assert.equal(restoreV2.data.save.highScore, 3000);
  } finally {
    await srv.close();
  }
});

test('Achievements Sync, Daily Challenges API, Profile Update, Rate Limiting & Offline Client Fallback', async () => {
  const srv = await startTestServer({
    authRateLimit: { max: 5, windowMs: 60_000 },
  });
  try {
    const client = new OnlineServicesClient({ apiBase: srv.baseUrl });
    const reg = await client.register({
      username: 'ProtoRunner',
      email: 'proto@metro.dev',
      password: 'Password456!',
      save: ensureProgressionState(createDefaultSave()),
    });
    assert.equal(reg.ok, true);

    // Update profile handle & avatar
    const profPatch = await client.updateProfile({ username: 'ProtoLegend', avatarCharId: 'tricky' });
    assert.equal(profPatch.ok, true);
    assert.equal(profPatch.data.user.username, 'ProtoLegend');

    // Forged achievement with zero stats must NOT unlock server-side
    const forgedSave = ensureProgressionState(createDefaultSave());
    forgedSave.unlockedAchievements = ['ach_dist_3']; // claims 20,000m with 0m stats!
    const forgedAchRes = await client.syncAchievements(forgedSave);
    assert.equal(forgedAchRes.ok, true);
    assert.deepEqual(forgedAchRes.data.newlySynced, []);

    // Verified stats unlock qualifying achievement
    forgedSave.stats.totalDistance = 600;
    const validAchRes = await client.syncAchievements(forgedSave);
    assert.ok(validAchRes.data.newlySynced.includes('ach_dist_1'));

    // Daily challenges fetch -> progress -> single claim -> duplicate claim blocked (409)
    const dailyRes = await client.getDailyChallenges('2026-12-29');
    assert.equal(dailyRes.ok, true);
    assert.equal(dailyRes.data.items.length, 4);
    const goalCoins = dailyRes.data.items.find((x) => x.id === 'coins').goal;

    const claim1 = await client.syncDailyChallenges({
      dateKey: '2026-12-29',
      progressByType: { coins: goalCoins },
      claimChallengeId: 'coins',
    });
    assert.equal(claim1.ok, true);
    assert.equal(claim1.data.claimedChallenge.claimed, true);

    const claimDup = await client.syncDailyChallenges({
      dateKey: '2026-12-29',
      claimChallengeId: 'coins',
    });
    assert.equal(claimDup.status, 409);
    assert.equal(claimDup.code, 'ALREADY_CLAIMED');

    // Auth rate limit triggers 429 after 5 total auth calls
    let limitedRes = null;
    for (let i = 0; i < 6; i++) {
      limitedRes = await apiJson(srv.baseUrl, '/auth/session');
    }
    assert.equal(limitedRes.status, 429);
    assert.ok(Number(limitedRes.headers.get('retry-after')) >= 1);

    // Offline client fallback against unreachable port handles outage without throwing
    const deadClient = new OnlineServicesClient({ apiBase: 'http://127.0.0.1:1/api', timeoutMs: 300 });
    const offlineHealth = await deadClient.getLeaderboard();
    assert.equal(offlineHealth.ok, false);
    assert.equal(offlineHealth.unreachable, true);
  } finally {
    await srv.close();
  }
});
