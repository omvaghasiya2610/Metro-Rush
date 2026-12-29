import crypto from 'node:crypto';
import { getWeekStartKey } from '../src/catalog.js';
import { sanitizeSaveData } from '../src/ui/saveStore.js';
import {
  ACHIEVEMENTS_CATALOG,
  ensureProgressionState,
  getLevelProgress,
} from '../src/progression/progressionEngine.js';

export const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const MAX_JSON_BODY_BYTES = 262144; // 256 KB upper limit

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keylen: 64 };

/**
 * Hashes a user password with per-user CSPRNG salt using crypto.scrypt.
 */
export async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await new Promise((resolve, reject) => {
    crypto.scrypt(
      String(password),
      salt,
      SCRYPT_PARAMS.keylen,
      { N: SCRYPT_PARAMS.N, r: SCRYPT_PARAMS.r, p: SCRYPT_PARAMS.p },
      (err, buf) => (err ? reject(err) : resolve(buf))
    );
  });
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

/**
 * Constant-time verification of plaintext password against stored scrypt digest.
 */
export async function verifyPassword(password, storedHash) {
  if (typeof storedHash !== 'string' || !storedHash.startsWith('scrypt$')) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  const [, salt, hexDigest] = parts;
  if (!salt || !hexDigest) return false;

  const derived = await new Promise((resolve, reject) => {
    crypto.scrypt(
      String(password),
      salt,
      SCRYPT_PARAMS.keylen,
      { N: SCRYPT_PARAMS.N, r: SCRYPT_PARAMS.r, p: SCRYPT_PARAMS.p },
      (err, buf) => (err ? reject(err) : resolve(buf))
    );
  });
  const storedBuf = Buffer.from(hexDigest, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

/**
 * Generates an opaque 32-byte random session token and its SHA-256 database lookup hash.
 */
export function generateSessionPair() {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  return { rawToken, tokenHash };
}

export function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

export function computeSaveChecksum(payloadObjOrString) {
  const canonical =
    typeof payloadObjOrString === 'string'
      ? payloadObjOrString
      : stableStringify(payloadObjOrString);
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function stableStringify(val) {
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map((v) => stableStringify(v)).join(',')}]`;
  const keys = Object.keys(val).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(val[k])}`).join(',')}}`;
}

export function validateUsername(username) {
  if (typeof username !== 'string') return { ok: false, error: 'Username must be text.' };
  const clean = username.trim();
  if (clean.length < 3 || clean.length > 22) {
    return { ok: false, error: 'Username must be between 3 and 22 characters.' };
  }
  if (!/^[a-zA-Z0-9 _.-]+$/.test(clean)) {
    return { ok: false, error: 'Username may only contain letters, digits, spaces, _ . -' };
  }
  return { ok: true, value: clean };
}

export function validateEmail(email) {
  if (typeof email !== 'string') return { ok: false, error: 'Email is required.' };
  const clean = email.trim().toLowerCase();
  if (clean.length < 5 || clean.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  return { ok: true, value: clean };
}

export function validatePassword(password) {
  if (typeof password !== 'string') return { ok: false, error: 'Password is required.' };
  if (password.length < 8 || password.length > 128) {
    return { ok: false, error: 'Password must be 8 to 128 characters long.' };
  }
  return { ok: true, value: password };
}

/**
 * Validates run submission payload server-side against physics/speed/scoring bounds.
 */
export function validateRunSubmission(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Invalid run payload.' };
  }

  const score = Math.floor(Number(body.score));
  const distance = Math.floor(Number(body.distance));
  const coins = Math.floor(Number(body.coins));
  const durationSec = Math.floor(Number(body.durationSec ?? 0));
  const nearMisses = Math.floor(Number(body.nearMisses ?? 0));
  const multiplier = Math.floor(Number(body.multiplier ?? 1));
  const modeId = typeof body.modeId === 'string' && /^[a-z0-9_]{2,24}$/.test(body.modeId)
    ? body.modeId
    : 'classic';
  const cityId = typeof body.cityId === 'string' && /^[a-z0-9_]{2,24}$/.test(body.cityId)
    ? body.cityId
    : 'mumbai';
  const runToken = typeof body.runToken === 'string' && body.runToken.length >= 8 && body.runToken.length <= 64
    ? body.runToken
    : null;

  if (
    !Number.isFinite(score) ||
    !Number.isFinite(distance) ||
    !Number.isFinite(coins) ||
    !Number.isFinite(durationSec) ||
    !Number.isFinite(nearMisses) ||
    !Number.isFinite(multiplier)
  ) {
    return { ok: false, error: 'Run telemetry contains non-numeric values.' };
  }

  if (score < 0 || distance < 0 || coins < 0 || durationSec < 0 || nearMisses < 0) {
    return { ok: false, error: 'Run metrics cannot be negative.' };
  }

  if (multiplier < 1 || multiplier > 50) {
    return { ok: false, error: 'Multiplier out of valid range (1..50).' };
  }

  // Physics plausibility checks (max velocity ~68 m/s + headstart allowance + 2x/5x score boosts)
  const effectiveDuration = Math.max(1, durationSec);
  if (distance > 0 && durationSec === 0 && distance > 350) {
    return { ok: false, error: 'Implausible distance for zero run duration.' };
  }
  const maxPlausibleDistance = effectiveDuration * 72 + 400;
  if (distance > maxPlausibleDistance || distance > 250000) {
    return { ok: false, error: 'Score validation failed: distance exceeds physical speed limit.' };
  }

  const maxPlausibleCoins = effectiveDuration * 42 + 200;
  if (coins > maxPlausibleCoins || coins > 120000) {
    return { ok: false, error: 'Score validation failed: coin collection rate out of bounds.' };
  }

  const maxPlausibleNearMisses = effectiveDuration * 8 + 15;
  if (nearMisses > maxPlausibleNearMisses) {
    return { ok: false, error: 'Score validation failed: implausible near-miss count.' };
  }

  // Points come from distance * multiplier + coin bonuses + near-misses + mission/gate pickups
  const maxPlausibleScore = Math.floor(
    (distance * 3.5 + 800) * multiplier + coins * 30 + nearMisses * 250 * multiplier + 25000
  );
  if (score > maxPlausibleScore) {
    return { ok: false, error: 'Score validation failed: score exceeds verifiable limit for distance/time.' };
  }

  return {
    ok: true,
    run: {
      score,
      distance,
      coins,
      durationSec,
      nearMisses,
      multiplier,
      modeId,
      cityId,
      runToken,
    },
  };
}

/**
 * Validates and sanitizes uploaded save payload, guarding against corruption & out-of-range fields.
 */
export function validateAndSanitizeCloudSave(rawSave, providedChecksum = null) {
  if (!rawSave || typeof rawSave !== 'object' || Array.isArray(rawSave)) {
    return { ok: false, error: 'Corrupted save data: payload must be a JSON object.' };
  }

  // Reject NaN/negative core numeric invariants before sanitizing
  for (const numField of ['highScore', 'totalCoins', 'keys', 'hoverboards', 'playerXp', 'seasonXp']) {
    if (numField in rawSave) {
      const val = Number(rawSave[numField]);
      if (!Number.isFinite(val) || val < 0) {
        return { ok: false, error: `Corrupted save data: invalid ${numField}.` };
      }
    }
  }
  if (rawSave.stats && typeof rawSave.stats === 'object') {
    for (const [sk, sv] of Object.entries(rawSave.stats)) {
      const num = Number(sv);
      if (!Number.isFinite(num) || num < 0) {
        return { ok: false, error: `Corrupted save data: invalid stat "${sk}".` };
      }
    }
  }

  if (providedChecksum !== null && providedChecksum !== undefined) {
    if (typeof providedChecksum !== 'string' || !/^[a-f0-9]{64}$/i.test(providedChecksum)) {
      return { ok: false, error: 'Invalid checksum format.' };
    }
    const expected = computeSaveChecksum(rawSave);
    if (expected.toLowerCase() !== providedChecksum.toLowerCase()) {
      return { ok: false, error: 'Checksum mismatch: save payload appears corrupted or tampered.' };
    }
  }

  const normalized = sanitizeSaveData({
    ...rawSave,
    highScore: Math.min(100_000_000, Math.floor(Number(rawSave.highScore) || 0)),
    totalCoins: Math.min(50_000_000, Math.floor(Number(rawSave.totalCoins) || 0)),
    keys: Math.min(1_000_000, Math.floor(Number(rawSave.keys) || 0)),
    hoverboards: Math.min(100_000, Math.floor(Number(rawSave.hoverboards) || 0)),
    baseMultiplier: Math.min(30, Math.max(1, Math.floor(Number(rawSave.baseMultiplier) || 1))),
    playerXp: Math.min(10_000_000, Math.floor(Number(rawSave.playerXp ?? rawSave.seasonXp) || 0)),
  });
  const sanitized = ensureProgressionState(normalized);
  sanitized.seasonXp = sanitized.playerXp;

  // Enforce achievement validity server-side (strip any unverified achievement IDs unless verified by stats)
  const validAchSet = new Set();
  for (const ach of ACHIEVEMENTS_CATALOG) {
    if (
      Array.isArray(sanitized.unlockedAchievements) &&
      sanitized.unlockedAchievements.includes(ach.id) &&
      ach.metric(sanitized) >= ach.goal
    ) {
      validAchSet.add(ach.id);
    }
  }
  sanitized.unlockedAchievements = [...validAchSet];

  const checksum = computeSaveChecksum(sanitized);
  return { ok: true, save: sanitized, checksum };
}

export function getCurrentPeriodKeys(date = new Date()) {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const monthKey = `${yyyy}-${mm}`;
  const weekKey = getWeekStartKey(date);
  return { weekKey, monthKey };
}

export function getFavoriteCharFromSave(save) {
  let fav = save?.equippedCharacter || 'jake';
  let top = -1;
  for (const [charId, cnt] of Object.entries(save?.charUsage || {})) {
    const n = Number(cnt) || 0;
    if (n > top) {
      top = n;
      fav = charId;
    }
  }
  return fav;
}

export function getLevelFromXp(xp) {
  return getLevelProgress(xp).level;
}
