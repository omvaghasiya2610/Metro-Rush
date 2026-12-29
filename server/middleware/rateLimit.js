/**
 * Lightweight sliding-window API rate limiter for Express/Node HTTP route protection.
 * Tracks per-client IP + route bucket cleanly without external Redis requirements in local mode.
 */
export class RateLimiter {
  constructor(options = {}) {
    this.buckets = new Map();
    this.defaultWindowMs = options.windowMs || 60_000;
    this.defaultMax = options.max || 60;
    this.maxTrackedKeys = options.maxTrackedKeys || 5000;
  }

  check(key, { windowMs = this.defaultWindowMs, max = this.defaultMax, now = Date.now() } = {}) {
    if (this.buckets.size > this.maxTrackedKeys) {
      // Prune stale buckets to keep memory bounded
      for (const [k, stamps] of this.buckets.entries()) {
        if (!stamps.length || now - stamps[stamps.length - 1] > windowMs * 2) {
          this.buckets.delete(k);
        }
      }
    }

    const cutoff = now - windowMs;
    const prev = this.buckets.get(key) || [];
    const active = prev.filter((ts) => ts > cutoff);

    if (active.length >= max) {
      const oldest = active[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      this.buckets.set(key, active);
      return {
        allowed: false,
        limit: max,
        remaining: 0,
        retryAfterSec,
      };
    }

    active.push(now);
    this.buckets.set(key, active);
    return {
      allowed: true,
      limit: max,
      remaining: Math.max(0, max - active.length),
      retryAfterSec: 0,
    };
  }

  reset() {
    this.buckets.clear();
  }
}
