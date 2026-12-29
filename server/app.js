import http from 'node:http';
import { createDatabase } from './db/database.js';
import { RateLimiter } from './middleware/rateLimit.js';
import { MAX_JSON_BODY_BYTES } from './security.js';
import {
  authenticateRequest,
  handleLogin,
  handleLogout,
  handleRegister,
  handleSession,
} from './routes/auth.js';
import {
  handleCrossDeviceSync,
  handleGetAchievements,
  handleGetCloudSave,
  handleGetDailyChallenges,
  handleGetProfile,
  handleGetStats,
  handlePutCloudSave,
  handleRestoreCloudSave,
  handleSyncAchievements,
  handleSyncDailyChallenges,
  handleUpdateProfile,
} from './routes/profileAndSync.js';
import { handleGetLeaderboard, handleSubmitRun } from './routes/leaderboard.js';

function getClientIp(req) {
  const fwd = req.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || '127.0.0.1';
}

function readJsonBody(req, maxBytes = MAX_JSON_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        const err = new Error('Payload too large.');
        err.statusCode = 413;
        err.code = 'PAYLOAD_TOO_LARGE';
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (size === 0) return resolve({});
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(text));
      } catch {
        const err = new Error('Malformed JSON body.');
        err.statusCode = 400;
        err.code = 'INVALID_JSON';
        reject(err);
      }
    });
    req.on('error', (e) => reject(e));
  });
}

/**
 * Creates the Metro Rush Online Services HTTP server + database handle.
 */
export function createMetroRushServer(options = {}) {
  const db = options.db || createDatabase(options.dbPath);
  const rateLimiter = options.rateLimiter || new RateLimiter();
  const allowedOrigins = new Set(
    (options.allowedOrigins || [process.env.CORS_ORIGIN || 'http://localhost:5173', 'http://127.0.0.1:5173']).filter(Boolean)
  );

  const server = http.createServer(async (req, res) => {
    const origin = req.headers?.origin;
    const baseHeaders = {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
    };
    if (origin && (allowedOrigins.has('*') || allowedOrigins.has(origin))) {
      baseHeaders['Access-Control-Allow-Origin'] = origin;
      baseHeaders['Access-Control-Allow-Credentials'] = 'true';
      baseHeaders['Access-Control-Allow-Headers'] = 'Content-Type, Authorization';
      baseHeaders['Access-Control-Allow-Methods'] = 'GET, POST, PUT, PATCH, OPTIONS';
      baseHeaders['Vary'] = 'Origin';
    }

    const sendJson = (statusCode, payload, extraHeaders = {}) => {
      if (res.writableEnded) return;
      res.writeHead(statusCode, { ...baseHeaders, ...extraHeaders });
      res.end(JSON.stringify(payload));
    };

    if (req.method === 'OPTIONS') {
      res.writeHead(204, baseHeaders);
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://${req.headers?.host || 'localhost'}`);
    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();

    // Per-route bucket rate limiting
    const ip = getClientIp(req);
    const isAuthRoute = pathname.startsWith('/api/auth/');
    const rateCfg = isAuthRoute
      ? options.authRateLimit || { max: 20, windowMs: 60_000 }
      : options.apiRateLimit || { max: 120, windowMs: 60_000 };
    const rate = rateLimiter.check(`${ip}:${isAuthRoute ? 'auth' : 'api'}`, rateCfg);
    baseHeaders['X-RateLimit-Limit'] = String(rate.limit);
    baseHeaders['X-RateLimit-Remaining'] = String(rate.remaining);
    if (!rate.allowed) {
      return sendJson(
        429,
        { error: 'Too many requests. Please slow down.', code: 'RATE_LIMITED', retryAfterSec: rate.retryAfterSec },
        { 'Retry-After': String(rate.retryAfterSec) }
      );
    }

    try {
      if (method === 'GET' && pathname === '/api/health') {
        const row = db.prepare('SELECT 1 AS ok').get();
        return sendJson(200, {
          status: 'ok',
          service: 'metro-rush-online',
          database: row?.ok === 1 ? 'connected' : 'error',
          timestamp: Date.now(),
        });
      }

      const needsBody = method === 'POST' || method === 'PUT' || method === 'PATCH';
      const body = needsBody ? await readJsonBody(req) : null;

      // Public / Auth endpoints
      if (method === 'POST' && pathname === '/api/auth/register') {
        return await handleRegister(db, req, body, sendJson);
      }
      if (method === 'POST' && pathname === '/api/auth/login') {
        return await handleLogin(db, req, body, sendJson);
      }
      if (method === 'POST' && pathname === '/api/auth/logout') {
        return handleLogout(db, req, sendJson);
      }
      if (method === 'GET' && pathname === '/api/auth/session') {
        return handleSession(db, req, sendJson);
      }

      const auth = authenticateRequest(db, req);

      // Leaderboard read (public + optional personalRank)
      if (method === 'GET' && pathname === '/api/leaderboard') {
        return handleGetLeaderboard(db, auth, url.searchParams, sendJson);
      }

      // Protected routes below
      if (!auth) {
        return sendJson(401, { error: 'Authentication required.', code: 'UNAUTHORIZED' });
      }

      if (method === 'GET' && pathname === '/api/profile') {
        return handleGetProfile(db, auth, sendJson);
      }
      if (method === 'PATCH' && pathname === '/api/profile') {
        return handleUpdateProfile(db, auth, body, sendJson);
      }
      if (method === 'GET' && pathname === '/api/stats') {
        return handleGetStats(db, auth, sendJson);
      }

      if (method === 'GET' && pathname === '/api/cloud-save') {
        return handleGetCloudSave(db, auth, sendJson);
      }
      if (method === 'PUT' && pathname === '/api/cloud-save') {
        return handlePutCloudSave(db, auth, body, sendJson);
      }
      if (method === 'POST' && pathname === '/api/cloud-save/restore') {
        return handleRestoreCloudSave(db, auth, body, sendJson);
      }
      if (method === 'POST' && pathname === '/api/sync') {
        return handleCrossDeviceSync(db, auth, body, sendJson);
      }

      if (method === 'GET' && pathname === '/api/achievements') {
        return handleGetAchievements(db, auth, sendJson);
      }
      if (method === 'POST' && pathname === '/api/achievements/sync') {
        return handleSyncAchievements(db, auth, body, sendJson);
      }

      if (method === 'GET' && pathname === '/api/daily-challenges') {
        return handleGetDailyChallenges(db, auth, url.searchParams, sendJson);
      }
      if (method === 'POST' && pathname === '/api/daily-challenges/sync') {
        return handleSyncDailyChallenges(db, auth, body, sendJson);
      }

      if (method === 'POST' && pathname === '/api/runs') {
        return handleSubmitRun(db, auth, body, sendJson);
      }

      return sendJson(404, { error: 'API route not found.', code: 'NOT_FOUND' });
    } catch (err) {
      if (err?.statusCode === 400 || err?.statusCode === 413) {
        return sendJson(err.statusCode, { error: err.message, code: err.code || 'BAD_REQUEST' });
      }
      console.error('[metro-rush-api] Unhandled error:', err);
      return sendJson(500, { error: 'Internal server error.', code: 'INTERNAL_ERROR' });
    }
  });

  return { server, db, rateLimiter };
}
