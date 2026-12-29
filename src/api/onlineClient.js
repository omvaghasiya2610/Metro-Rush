const AUTH_TOKEN_KEY = 'metro-rush-auth-token';
const CLOUD_VERSION_KEY = 'metro-rush-cloud-version';
const DEVICE_ID_KEY = 'metro-rush-device-id';

function resolveApiBase() {
  try {
    if (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE) {
      return String(import.meta.env.VITE_API_BASE).replace(/\/+$/, '');
    }
  } catch {
    // Ignore in Node unit tests
  }
  return '/api';
}

function getStorageSafe(key) {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function setStorageSafe(key, val) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (val === null || val === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, String(val));
  } catch {
    // Ignore storage failures
  }
}

export function getOrCreateDeviceId() {
  let id = getStorageSafe(DEVICE_ID_KEY);
  if (!id) {
    id =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? `dev_${crypto.randomUUID()}`
        : `dev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    setStorageSafe(DEVICE_ID_KEY, id);
  }
  return id;
}

/**
 * Browser & Node-safe Online Services API client.
 * Degrades cleanly when offline or when the backend server is unreachable.
 */
export class OnlineServicesClient {
  constructor(options = {}) {
    this.apiBase = options.apiBase || resolveApiBase();
    this.fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    this.timeoutMs = options.timeoutMs || 5000;
    this.token = options.token ?? getStorageSafe(AUTH_TOKEN_KEY);
    this.cloudVersion = Number(getStorageSafe(CLOUD_VERSION_KEY) || 0) || null;
    this.backendReachable = null;
    this.currentUser = null;
  }

  getAuthToken() {
    return this.token || null;
  }

  setAuthToken(token) {
    this.token = token || null;
    setStorageSafe(AUTH_TOKEN_KEY, this.token);
  }

  getCloudVersion() {
    return this.cloudVersion;
  }

  setCloudVersion(ver) {
    const n = Number(ver);
    this.cloudVersion = Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
    setStorageSafe(CLOUD_VERSION_KEY, this.cloudVersion);
  }

  isSignedIn() {
    return Boolean(this.token && this.currentUser);
  }

  async request(path, { method = 'GET', body = undefined, timeoutMs = this.timeoutMs } = {}) {
    if (
      !this.fetchImpl ||
      (typeof navigator !== 'undefined' && navigator.onLine === false) ||
      (this.apiBase.startsWith('/') && (typeof window === 'undefined' || !window.location?.origin))
    ) {
      return {
        ok: false,
        status: 0,
        unreachable: true,
        error: 'Offline mode — playing locally.',
      };
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    const headers = { Accept: 'application/json' };
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    try {
      const res = await this.fetchImpl(`${this.apiBase}${path}`, {
        method,
        headers,
        credentials: 'include',
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller?.signal,
      });

      const contentType = res.headers?.get?.('content-type') || '';
      const isJson = contentType.includes('application/json');
      const data = isJson ? await res.json().catch(() => null) : null;

      // Vite/Nginx/CDN gateway errors (502/503/504) or non-JSON 5xx indicate backend is unreachable
      if (res.status === 502 || res.status === 503 || res.status === 504 || (!isJson && res.status >= 500)) {
        this.backendReachable = false;
        return {
          ok: false,
          status: res.status,
          unreachable: true,
          error: 'Backend unreachable — offline mode active.',
        };
      }

      this.backendReachable = true;
      if (res.status === 401) {
        if (path !== '/auth/login' && path !== '/auth/register') {
          this.setAuthToken(null);
          this.currentUser = null;
        }
      }

      return {
        ok: res.ok,
        status: res.status,
        unreachable: false,
        data,
        error: !res.ok ? data?.error || `Request failed (${res.status})` : null,
        code: data?.code || null,
      };
    } catch {
      this.backendReachable = false;
      return {
        ok: false,
        status: 0,
        unreachable: true,
        error: 'Backend unreachable — continuing offline.',
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async checkHealth() {
    const res = await this.request('/health', { timeoutMs: 2200 });
    return Boolean(res.ok && res.data?.status === 'ok');
  }

  async restoreSession() {
    const res = await this.request('/auth/session', { timeoutMs: 2800 });
    if (res.ok && res.data?.authenticated) {
      this.currentUser = res.data.user;
      return { authenticated: true, user: res.data.user, stats: res.data.stats, unreachable: false };
    }
    if (!res.unreachable) {
      this.currentUser = null;
      if (res.ok && !res.data?.authenticated) this.setAuthToken(null);
    }
    return {
      authenticated: false,
      user: null,
      unreachable: Boolean(res.unreachable),
    };
  }

  async register({ username, email, password, save }) {
    const res = await this.request('/auth/register', {
      method: 'POST',
      body: {
        username,
        email,
        password,
        deviceId: getOrCreateDeviceId(),
        save,
      },
    });
    if (res.ok && res.data?.token) {
      this.setAuthToken(res.data.token);
      this.currentUser = res.data.user;
      if (res.data.cloudSave?.version) this.setCloudVersion(res.data.cloudSave.version);
    }
    return res;
  }

  async login({ identifier, password }) {
    const res = await this.request('/auth/login', {
      method: 'POST',
      body: {
        identifier,
        password,
        deviceId: getOrCreateDeviceId(),
      },
    });
    if (res.ok && res.data?.token) {
      this.setAuthToken(res.data.token);
      this.currentUser = res.data.user;
      if (res.data.cloudSave?.version) this.setCloudVersion(res.data.cloudSave.version);
    }
    return res;
  }

  async logout() {
    const res = await this.request('/auth/logout', { method: 'POST', body: {} });
    this.setAuthToken(null);
    this.setCloudVersion(null);
    this.currentUser = null;
    return res;
  }

  async getProfile() {
    return this.request('/profile');
  }

  async updateProfile({ username, avatarCharId }) {
    const res = await this.request('/profile', {
      method: 'PATCH',
      body: { username, avatarCharId },
    });
    if (res.ok && res.data?.user) {
      this.currentUser = res.data.user;
    }
    return res;
  }

  async getStats() {
    return this.request('/stats');
  }

  async getCloudSave() {
    const res = await this.request('/cloud-save');
    if (res.ok && res.data?.version) {
      this.setCloudVersion(res.data.version);
    }
    return res;
  }

  async saveToCloud({ save, expectedVersion = this.cloudVersion, strategy = 'strict' }) {
    const res = await this.request('/cloud-save', {
      method: 'PUT',
      body: {
        save,
        expectedVersion: expectedVersion ?? undefined,
        strategy,
        deviceId: getOrCreateDeviceId(),
        clientUpdatedAt: Date.now(),
      },
    });
    if (res.ok && res.data?.version) {
      this.setCloudVersion(res.data.version);
    }
    return res;
  }

  async restoreCloudSave(version = null) {
    const res = await this.request('/cloud-save/restore', {
      method: 'POST',
      body: version ? { version } : {},
    });
    if (res.ok && res.data?.version) {
      this.setCloudVersion(res.data.version);
    }
    return res;
  }

  async syncCrossDevice({ save, reason = 'sync' }) {
    const res = await this.request('/sync', {
      method: 'POST',
      body: {
        save,
        baseVersion: this.cloudVersion ?? undefined,
        deviceId: getOrCreateDeviceId(),
        clientUpdatedAt: Date.now(),
        reason,
      },
    });
    if (res.ok && res.data?.version) {
      this.setCloudVersion(res.data.version);
    }
    return res;
  }

  async getAchievements() {
    return this.request('/achievements');
  }

  async syncAchievements(save) {
    return this.request('/achievements/sync', {
      method: 'POST',
      body: { save },
    });
  }

  async getDailyChallenges(dateKey) {
    const qs = dateKey ? `?date=${encodeURIComponent(dateKey)}` : '';
    return this.request(`/daily-challenges${qs}`);
  }

  async syncDailyChallenges({ dateKey, progressByType, claimChallengeId }) {
    return this.request('/daily-challenges/sync', {
      method: 'POST',
      body: { dateKey, progressByType, claimChallengeId },
    });
  }

  async submitRun(runPayload) {
    return this.request('/runs', {
      method: 'POST',
      body: runPayload,
    });
  }

  async getLeaderboard({ period = 'global', mode = 'all', page = 1, limit = 15 } = {}) {
    const params = new URLSearchParams({
      period,
      mode,
      page: String(page),
      limit: String(limit),
    });
    return this.request(`/leaderboard?${params.toString()}`);
  }
}
