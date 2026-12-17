import { LOGIN_MAX_FAILURES, LOGIN_WINDOW_MS } from '@ttt/shared';
import type { Clock } from './clock.js';

export interface Limit {
  /** Events allowed per key within `windowMs`. `Infinity` turns the limit off. */
  max: number;
  windowMs: number;
}

/**
 * Sliding-window counter per key (an IP, a name, ...). Keeps at most `max` timestamps per key,
 * and drops keys whose window has passed: on every access to that key, and in a full sweep at
 * most once per window, so keys that are never seen again don't pile up.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  private lastPrune: number;

  constructor(
    private readonly clock: Clock,
    private readonly limit: Limit,
  ) {
    this.lastPrune = clock.now();
  }

  private recent(key: string): number[] {
    const since = this.clock.now() - this.limit.windowMs;
    const list = (this.hits.get(key) ?? []).filter((t) => t > since);
    if (list.length) this.hits.set(key, list);
    else this.hits.delete(key);
    return list;
  }

  private maybePrune(): void {
    const now = this.clock.now();
    if (now - this.lastPrune < this.limit.windowMs) return;
    this.lastPrune = now;
    this.prune();
  }

  /** Drops every key with no events left in the window. */
  prune(): void {
    for (const key of [...this.hits.keys()]) this.recent(key);
  }

  /** True if `key` has used up its window. */
  blocked(key: string): boolean {
    if (this.limit.max === Infinity) return false;
    this.maybePrune();
    return this.recent(key).length >= this.limit.max;
  }

  /** Counts one event for `key`. */
  hit(key: string): void {
    if (this.limit.max === Infinity) return;
    this.maybePrune();
    const list = [...this.recent(key), this.clock.now()];
    this.hits.set(key, list.slice(-this.limit.max));
  }

  /** Takes back the most recent event for `key` (an attempt that turned out fine). */
  undo(key: string): void {
    const list = this.hits.get(key);
    if (!list) return;
    list.pop();
    if (!list.length) this.hits.delete(key);
  }

  /** Counts one event unless `key` is already at the limit; false when refused. */
  take(key: string): boolean {
    if (this.blocked(key)) return false;
    this.hit(key);
    return true;
  }

  /** Keys currently tracked (for tests). */
  get size(): number {
    return this.hits.size;
  }
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Every limit the server applies. Login limits count failures; the rest count attempts. */
export interface RateLimitConfig {
  /** Failed passwords per name (and per account for changePassword). */
  loginPerName: Limit;
  /** Failed passwords per IP, across all names. */
  loginPerIp: Limit;
  /** Per IP. */
  roomCreate: Limit;
  /** `name:set`, and `session:hello` when it takes a name, per IP. */
  nameSet: Limit;
  /** `account:register` per IP. */
  register: Limit;
  /** `queue:join` per IP. */
  queueJoin: Limit;
}

export const DEFAULT_RATE_LIMITS: RateLimitConfig = {
  loginPerName: { max: LOGIN_MAX_FAILURES, windowMs: LOGIN_WINDOW_MS },
  loginPerIp: { max: 20, windowMs: LOGIN_WINDOW_MS },
  roomCreate: { max: 10, windowMs: MINUTE },
  nameSet: { max: 10, windowMs: MINUTE },
  register: { max: 3, windowMs: HOUR },
  queueJoin: { max: 30, windowMs: MINUTE },
};

export const UNLIMITED: Limit = { max: Infinity, windowMs: MINUTE };

/**
 * Load-test mode (`TTT_LOADTEST=1`): every simulated player shares the load generator's IP, so
 * the per-IP action limits are lifted. Login limits stay on (the load test never logs in).
 */
export const LOADTEST_RATE_LIMITS: Partial<RateLimitConfig> = {
  roomCreate: UNLIMITED,
  nameSet: UNLIMITED,
  register: UNLIMITED,
  queueJoin: UNLIMITED,
};

export type RateLimiters = { [K in keyof RateLimitConfig]: RateLimiter };

export function createRateLimiters(clock: Clock, config: RateLimitConfig): RateLimiters {
  return Object.fromEntries(
    Object.entries(config).map(([k, limit]) => [k, new RateLimiter(clock, limit)]),
  ) as RateLimiters;
}
