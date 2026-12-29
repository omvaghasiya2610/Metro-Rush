import { MAX_REWARD_HISTORY, ensureProgressionState } from './progressionEngine.js';

export const SYNC_QUEUE_KEY = 'metro-rush-sync-queue-v1';
export const CLOUD_MIRROR_KEY = 'metro-rush-cloud-mirror-v1';

function unionArrays(a = [], b = []) {
  const out = [];
  const seen = new Set();
  for (const list of [a, b]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (item === undefined || item === null) continue;
      if (!seen.has(item)) {
        seen.add(item);
        out.push(item);
      }
    }
  }
  return out;
}

/**
 * Deterministic CRDT-style merge of local and remote progression saves.
 * Ensures monotonic progression, zero duplicate rewards/claims, and preserved currencies/unlocks.
 */
export function mergeProgressionSaves(localSave, remoteSave) {
  if (!remoteSave || typeof remoteSave !== 'object') {
    return ensureProgressionState(structuredClone(localSave || {}));
  }
  const local = ensureProgressionState(structuredClone(localSave || {}));
  const remote = ensureProgressionState(structuredClone(remoteSave || {}));

  const merged = structuredClone(local);

  // Monotonic progression maxima
  merged.highScore = Math.max(local.highScore || 0, remote.highScore || 0);
  merged.playerXp = Math.max(local.playerXp || 0, remote.playerXp || 0);
  merged.seasonXp = merged.playerXp;
  merged.missionTier = Math.max(local.missionTier || 1, remote.missionTier || 1);
  merged.baseMultiplier = Math.max(local.baseMultiplier || 1, remote.baseMultiplier || 1);

  // Resolve wallet & cumulative counters monotonically
  merged.totalCoins = Math.max(local.totalCoins || 0, remote.totalCoins || 0);
  merged.keys = Math.max(local.keys || 0, remote.keys || 0);

  // Stats maxima
  merged.stats = {};
  const allStatKeys = new Set([
    ...Object.keys(local.stats || {}),
    ...Object.keys(remote.stats || {}),
  ]);
  for (const k of allStatKeys) {
    merged.stats[k] = Math.max(Number(local.stats?.[k] || 0), Number(remote.stats?.[k] || 0));
  }

  // Upgrade levels, mode scores, char usage, tokens maxima
  for (const mapKey of ['upgradeLevels', 'modeBestScores', 'charUsage', 'characterTokens']) {
    merged[mapKey] = { ...(local[mapKey] || {}) };
    for (const [k, v] of Object.entries(remote[mapKey] || {})) {
      merged[mapKey][k] = Math.max(Number(merged[mapKey][k] || 0), Number(v || 0));
    }
  }

  // Union unlocked sets & claimed non-repeatable IDs
  for (const arrKey of [
    'ownedBoards',
    'ownedCharacters',
    'unlockedStickers',
    'unlockedAchievements',
    'visitedCities',
    'claimedLevelRewards',
    'claimedAlbums',
    'claimedSeasonTiers',
    'claimedEvents',
    'claimedCommunity',
    'appliedXpKeys',
  ]) {
    merged[arrKey] = unionArrays(local[arrKey], remote[arrKey]);
  }

  // Board powers & Outfits unions
  for (const nestedKey of ['unlockedBoardPowers', 'unlockedOutfits']) {
    merged[nestedKey] = { ...(local[nestedKey] || {}) };
    for (const [k, arr] of Object.entries(remote[nestedKey] || {})) {
      merged[nestedKey][k] = unionArrays(merged[nestedKey][k], arr);
    }
  }

  // Same-day Daily Challenges merge (keep max progress and OR claimed flags!)
  if (local.dailyChallenges?.dateKey === remote.dailyChallenges?.dateKey) {
    merged.dailyChallenges = {
      dateKey: local.dailyChallenges.dateKey,
      items: local.dailyChallenges.items.map((locItem) => {
        const remItem = remote.dailyChallenges.items.find((r) => r.id === locItem.id);
        if (!remItem) return locItem;
        const progress = Math.min(locItem.goal, Math.max(locItem.progress || 0, remItem.progress || 0));
        const claimed = Boolean(locItem.claimed || remItem.claimed);
        return {
          ...locItem,
          progress,
          completed: Boolean(locItem.completed || remItem.completed || progress >= locItem.goal),
          claimed,
        };
      }),
    };
  }

  // Same-week Weekly Missions merge
  if (local.weeklyWeekKey && local.weeklyWeekKey === remote.weeklyWeekKey) {
    merged.weeklyMissions = (local.weeklyMissions || []).map((locW) => {
      const remW = (remote.weeklyMissions || []).find((r) => r.id === locW.id);
      if (!remW) return locW;
      const progress = Math.min(locW.target, Math.max(locW.progress || 0, remW.progress || 0));
      return {
        ...locW,
        progress,
        completed: Boolean(locW.completed || remW.completed || progress >= locW.target),
        claimed: Boolean(locW.claimed || remW.claimed),
      };
    });
  }

  // Deduplicate rewardHistory by dedupKey or id
  const historyMap = new Map();
  for (const item of [...(local.rewardHistory || []), ...(remote.rewardHistory || [])]) {
    const key = item?.dedupKey || item?.id;
    if (!key) continue;
    if (!historyMap.has(key)) historyMap.set(key, item);
  }
  merged.rewardHistory = [...historyMap.values()]
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    .slice(0, MAX_REWARD_HISTORY);

  // Merge syncMeta
  merged.syncMeta = {
    pendingOps: 0,
    lastSyncedAt: Math.max(local.syncMeta?.lastSyncedAt || 0, remote.syncMeta?.lastSyncedAt || 0),
    revision: Math.max(local.syncMeta?.revision || 0, remote.syncMeta?.revision || 0) + 1,
    status: 'synced',
  };

  return ensureProgressionState(merged);
}

/**
 * Offline-first Progression Synchronization Manager.
 * Safely queues progress changes while offline and reconciles automatically when back online.
 */
export class ProgressionSyncManager {
  constructor(options = {}) {
    this.getSave = options.getSave;
    this.applyMergedSave = options.applyMergedSave;
    this.onStatusChange = options.onStatusChange || null;
    this.onlineClient = options.onlineClient || null;
    this.endpoint = options.endpoint || null;
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    this.navigatorObj = options.navigatorObj || (typeof navigator !== 'undefined' ? navigator : null);
    this.windowObj = options.windowObj || (typeof window !== 'undefined' ? window : null);
    this.storage = options.storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    this.queue = this._loadQueue();
    this._syncing = false;
    this._abort = typeof AbortController !== 'undefined' ? new AbortController() : null;

    if (this.windowObj?.addEventListener) {
      const opt = this._abort ? { signal: this._abort.signal } : undefined;
      this.windowObj.addEventListener(
        'online',
        () => {
          this.syncNow().catch(() => {});
        },
        opt
      );
      this.windowObj.addEventListener(
        'offline',
        () => {
          this.onStatusChange?.(this.getStatus());
        },
        opt
      );
    }
  }

  _loadQueue() {
    try {
      const raw = this.storage?.getItem(SYNC_QUEUE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  _saveQueue() {
    try {
      this.storage?.setItem(SYNC_QUEUE_KEY, JSON.stringify(this.queue.slice(-30)));
    } catch {
      // Ignore quota errors cleanly
    }
  }

  isOnline() {
    if (!this.navigatorObj || typeof this.navigatorObj.onLine !== 'boolean') return true;
    return this.navigatorObj.onLine;
  }

  getStatus() {
    const save = this.getSave?.();
    const pendingCount = this.queue.length || save?.syncMeta?.pendingOps || 0;
    const online = this.isOnline();
    const signedIn = Boolean(this.onlineClient?.isSignedIn?.());
    return {
      online,
      signedIn,
      pendingCount,
      cloudVersion: this.onlineClient?.getCloudVersion?.() || null,
      lastSyncedAt: save?.syncMeta?.lastSyncedAt || 0,
      mode: !online
        ? 'offline'
        : pendingCount > 0
          ? 'pending'
          : signedIn || this.endpoint
            ? 'cloud-synced'
            : 'ready',
    };
  }

  enqueueChange(reason = 'save') {
    const save = this.getSave?.();
    this.queue.push({
      reason,
      at: Date.now(),
    });
    if (this.queue.length > 30) this.queue = this.queue.slice(-30);
    this._saveQueue();

    if (save) {
      if (!save.syncMeta) save.syncMeta = {};
      save.syncMeta.pendingOps = this.queue.length;
      save.syncMeta.status = this.isOnline() ? 'pending' : 'offline-queued';
    }
    this.onStatusChange?.(this.getStatus());
  }

  async syncNow() {
    if (this._syncing) return { synced: false, busy: true };
    const save = this.getSave?.();
    if (!save) return { synced: false, reason: 'no_save' };

    if (!this.isOnline()) {
      this.onStatusChange?.(this.getStatus());
      return { synced: false, offline: true, queued: this.queue.length };
    }

    this._syncing = true;
    try {
      let remoteSave = null;
      let usedServerDirect = false;

      if (this.onlineClient?.isSignedIn?.()) {
        const res = await this.onlineClient.syncCrossDevice({ save, reason: 'auto_sync' });
        if (res.unreachable) {
          this.onStatusChange?.(this.getStatus());
          return { synced: false, offline: true, unreachable: true, queued: this.queue.length };
        }
        if (!res.ok) {
          throw new Error(res.error || `Sync HTTP ${res.status}`);
        }
        remoteSave = res.data?.save || null;
        usedServerDirect = true;
      } else if (this.endpoint && typeof this.fetchImpl === 'function') {
        const res = await this.fetchImpl(this.endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ save, queuedEvents: this.queue }),
        });
        if (!res || !res.ok) {
          throw new Error(`Sync HTTP ${res?.status || 'error'}`);
        }
        const payload = await res.json().catch(() => null);
        remoteSave = payload?.save || payload || null;
      } else {
        // Local cross-session mirror fallback when playing standalone/static build
        try {
          const rawMirror = this.storage?.getItem(CLOUD_MIRROR_KEY);
          if (rawMirror) remoteSave = JSON.parse(rawMirror);
        } catch {
          remoteSave = null;
        }
      }

      const merged = usedServerDirect && remoteSave
        ? ensureProgressionState(remoteSave)
        : mergeProgressionSaves(save, remoteSave);
      merged.syncMeta.lastSyncedAt = Date.now();
      merged.syncMeta.pendingOps = 0;
      merged.syncMeta.status = usedServerDirect || this.endpoint ? 'synced' : 'local-synced';

      if (!this.endpoint) {
        try {
          this.storage?.setItem(CLOUD_MIRROR_KEY, JSON.stringify(merged));
        } catch {
          // Ignore quota errors
        }
      }

      this.queue = [];
      this._saveQueue();
      this.applyMergedSave?.(merged);
      this.onStatusChange?.(this.getStatus());
      return { synced: true, merged, offline: false };
    } catch (err) {
      this.onStatusChange?.(this.getStatus());
      return { synced: false, offline: false, error: err?.message || 'sync_failed' };
    } finally {
      this._syncing = false;
    }
  }

  dispose() {
    this._abort?.abort();
  }
}
