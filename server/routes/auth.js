import crypto from 'node:crypto';
import { runInTransaction } from '../db/database.js';
import { ensureProgressionState } from '../../src/progression/progressionEngine.js';
import { createDefaultSave } from '../../src/ui/saveStore.js';
import {
  SESSION_TTL_MS,
  generateSessionPair,
  hashPassword,
  hashToken,
  validateAndSanitizeCloudSave,
  validateEmail,
  validatePassword,
  validateUsername,
  verifyPassword,
} from '../security.js';
import {
  formatPlayerStatsRow,
  readVerifiedCloudSave,
  syncNormalizedTablesFromSave,
  writeCloudSaveRecord,
} from '../services/playerDataSync.js';

function parseCookies(cookieHeader = '') {
  const out = {};
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function extractAuthToken(req) {
  const auth = req.headers?.authorization || req.headers?.Authorization || '';
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const cookies = parseCookies(req.headers?.cookie || '');
  return cookies.metro_session || null;
}

export function buildSessionCookie(rawToken, maxAgeSec = Math.floor(SESSION_TTL_MS / 1000)) {
  const parts = [
    `metro_session=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
  ];
  if (process.env.NODE_ENV === 'production') {
    parts.push('Secure');
  }
  return parts.join('; ');
}

/**
 * Authenticates bearer or cookie session against non-revoked, unexpired rows in `sessions`.
 */
export function authenticateRequest(db, req) {
  const rawToken = extractAuthToken(req);
  if (!rawToken || rawToken.length < 16) return null;

  const tokenHash = hashToken(rawToken);
  const now = Date.now();
  const row = db
    .prepare(
      `SELECT s.id AS session_id, s.expires_at, s.device_id,
              u.id AS user_id, u.username, u.email, u.avatar_char_id, u.role, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?`
    )
    .get(tokenHash, now);

  if (!row) return null;
  return {
    sessionId: row.session_id,
    expiresAt: row.expires_at,
    deviceId: row.device_id,
    user: {
      id: row.user_id,
      username: row.username,
      email: row.email,
      avatarCharId: row.avatar_char_id,
      role: row.role,
      createdAt: row.created_at,
    },
  };
}

export async function handleRegister(db, req, body, sendJson) {
  const uCheck = validateUsername(body?.username);
  if (!uCheck.ok) return sendJson(400, { error: uCheck.error, code: 'INVALID_USERNAME' });

  const eCheck = validateEmail(body?.email);
  if (!eCheck.ok) return sendJson(400, { error: eCheck.error, code: 'INVALID_EMAIL' });

  const pCheck = validatePassword(body?.password);
  if (!pCheck.ok) return sendJson(400, { error: pCheck.error, code: 'INVALID_PASSWORD' });

  const existing = db
    .prepare('SELECT id, username, email FROM users WHERE username = ? OR email = ?')
    .get(uCheck.value, eCheck.value);
  if (existing) {
    const field = existing.email.toLowerCase() === eCheck.value ? 'Email' : 'Username';
    return sendJson(409, {
      error: `${field} is already registered.`,
      code: field === 'Email' ? 'EMAIL_EXISTS' : 'USERNAME_EXISTS',
    });
  }

  let initialSave;
  if (body?.save && typeof body.save === 'object') {
    const validated = validateAndSanitizeCloudSave(body.save);
    if (!validated.ok) return sendJson(400, { error: validated.error, code: 'INVALID_SAVE' });
    initialSave = validated.save;
  } else {
    initialSave = ensureProgressionState(createDefaultSave());
  }
  initialSave.profile.username = uCheck.value;

  const userId = `usr_${crypto.randomUUID()}`;
  const passwordHash = await hashPassword(pCheck.value);
  const { rawToken, tokenHash } = generateSessionPair();
  const sessionId = `ses_${crypto.randomUUID()}`;
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  const deviceId = typeof body?.deviceId === 'string' ? body.deviceId.slice(0, 64) : null;
  const userAgent = String(req.headers?.['user-agent'] || '').slice(0, 180) || null;
  const avatarCharId = initialSave.profile?.avatarCharId || 'jake';

  let saveMeta;
  try {
    saveMeta = runInTransaction(db, () => {
      db.prepare(
        `INSERT INTO users (id, username, email, password_hash, avatar_char_id, role, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'player', ?, ?)`
      ).run(userId, uCheck.value, eCheck.value, passwordHash, avatarCharId, now, now);

      db.prepare(
        `INSERT INTO sessions (id, user_id, token_hash, device_id, user_agent, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(sessionId, userId, tokenHash, deviceId, userAgent, expiresAt, now);

      syncNormalizedTablesFromSave(db, userId, initialSave, now);
      return writeCloudSaveRecord(db, userId, initialSave, {
        version: 1,
        deviceId,
        clientUpdatedAt: now,
        reason: 'register',
        now,
      });
    });
  } catch (err) {
    if (String(err?.message || '').includes('UNIQUE')) {
      return sendJson(409, { error: 'Account already exists.', code: 'DUPLICATE_ACCOUNT' });
    }
    throw err;
  }

  const statsRow = db.prepare('SELECT * FROM player_stats WHERE user_id = ?').get(userId);
  return sendJson(
    201,
    {
      token: rawToken,
      expiresAt,
      user: {
        id: userId,
        username: uCheck.value,
        email: eCheck.value,
        avatarCharId,
        createdAt: now,
      },
      stats: formatPlayerStatsRow(statsRow),
      cloudSave: {
        version: saveMeta.version,
        checksum: saveMeta.checksum,
        updatedAt: saveMeta.updatedAt,
        save: initialSave,
      },
    },
    { 'Set-Cookie': buildSessionCookie(rawToken) }
  );
}

export async function handleLogin(db, req, body, sendJson) {
  const rawIdentifier = String(body?.email ?? body?.identifier ?? body?.username ?? '').trim();
  const password = String(body?.password ?? '');

  if (!rawIdentifier || !password) {
    return sendJson(400, { error: 'Email/username and password are required.', code: 'MISSING_CREDENTIALS' });
  }

  const user = db
    .prepare(
      `SELECT id, username, email, password_hash, avatar_char_id, role, created_at
       FROM users
       WHERE email = ? OR username = ?`
    )
    .get(rawIdentifier.toLowerCase(), rawIdentifier);

  const valid = user ? await verifyPassword(password, user.password_hash) : false;
  if (!user || !valid) {
    return sendJson(401, { error: 'Invalid credentials.', code: 'INVALID_CREDENTIALS' });
  }

  const { rawToken, tokenHash } = generateSessionPair();
  const sessionId = `ses_${crypto.randomUUID()}`;
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  const deviceId = typeof body?.deviceId === 'string' ? body.deviceId.slice(0, 64) : null;
  const userAgent = String(req.headers?.['user-agent'] || '').slice(0, 180) || null;

  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, device_id, user_agent, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(sessionId, user.id, tokenHash, deviceId, userAgent, expiresAt, now);

  const statsRow = db.prepare('SELECT * FROM player_stats WHERE user_id = ?').get(user.id);
  const cloud = readVerifiedCloudSave(db, user.id);

  return sendJson(
    200,
    {
      token: rawToken,
      expiresAt,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        avatarCharId: user.avatar_char_id,
        createdAt: user.created_at,
      },
      stats: formatPlayerStatsRow(statsRow),
      cloudSave: cloud && !cloud.corrupted ? { version: cloud.version, checksum: cloud.checksum, updatedAt: cloud.updatedAt, save: cloud.save } : null,
    },
    { 'Set-Cookie': buildSessionCookie(rawToken) }
  );
}

export function handleLogout(db, req, sendJson) {
  const auth = authenticateRequest(db, req);
  if (auth) {
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').run(Date.now(), auth.sessionId);
  }
  return sendJson(200, { ok: true }, { 'Set-Cookie': buildSessionCookie('', 0) });
}

export function handleSession(db, req, sendJson) {
  const auth = authenticateRequest(db, req);
  if (!auth) {
    return sendJson(200, { authenticated: false, user: null });
  }
  const statsRow = db.prepare('SELECT * FROM player_stats WHERE user_id = ?').get(auth.user.id);
  return sendJson(200, {
    authenticated: true,
    expiresAt: auth.expiresAt,
    user: auth.user,
    stats: formatPlayerStatsRow(statsRow),
  });
}
