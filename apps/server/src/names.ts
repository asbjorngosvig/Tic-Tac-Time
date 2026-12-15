import { LOGIN_MAX_FAILURES, LOGIN_WINDOW_MS, NAME_GRACE_MS, nicknameKey } from '@ttt/shared';
import type { Clock } from './clock.js';

interface Hold {
  name: string;
  key: string;
  /** Connections (socket ids) currently using the name. */
  members: Set<string>;
  /** When the last connection closed; null while one is open. */
  releasedAt: number | null;
}

/**
 * Unregistered names, in memory. A token holds the name it picked while any of its connections
 * is open, and for `graceMs` after the last one closes (so a refresh doesn't lose it). After
 * that, anyone can take it. Registered names live in the store, not here.
 */
export class NameRegistry {
  private byToken = new Map<string, Hold>();
  private byKey = new Map<string, string>();
  private tokenOfMember = new Map<string, string>();

  constructor(
    private readonly clock: Clock,
    private readonly graceMs = NAME_GRACE_MS,
  ) {}

  private expired(h: Hold): boolean {
    return (
      h.members.size === 0 &&
      h.releasedAt !== null &&
      this.clock.now() - h.releasedAt >= this.graceMs
    );
  }

  private live(token: string): Hold | undefined {
    const h = this.byToken.get(token);
    if (h && this.expired(h)) {
      this.drop(token);
      return undefined;
    }
    return h;
  }

  /** The name `token` holds, if any. */
  nameOf(token: string): string | null {
    return this.live(token)?.name ?? null;
  }

  /** The token holding `name` (any case), if it is held. */
  holderOf(name: string): string | null {
    const token = this.byKey.get(nicknameKey(name));
    return token && this.live(token) ? token : null;
  }

  /** Gives `token` the name (caller has checked it's free) and marks `member` as using it. */
  hold(token: string, name: string, member: string): void {
    const prev = this.live(token);
    const members = prev?.members ?? new Set<string>();
    if (prev) this.byKey.delete(prev.key);
    const key = nicknameKey(name);
    this.byToken.set(token, { name, key, members, releasedAt: null });
    this.byKey.set(key, token);
    this.attach(token, member);
  }

  /** Marks `member` as a connection of `token` (keeps its name held). */
  attach(token: string, member: string): void {
    const h = this.live(token);
    if (!h) return;
    const old = this.tokenOfMember.get(member);
    if (old && old !== token) this.detach(member);
    h.members.add(member);
    h.releasedAt = null;
    this.tokenOfMember.set(member, token);
  }

  /** A connection closed; the name stays held for the grace period after the last one. */
  detach(member: string): void {
    const token = this.tokenOfMember.get(member);
    if (!token) return;
    this.tokenOfMember.delete(member);
    const h = this.byToken.get(token);
    if (!h) return;
    h.members.delete(member);
    if (h.members.size === 0) h.releasedAt = this.clock.now();
  }

  /** Drops holds whose grace period has run out. */
  sweep(): void {
    for (const [token, h] of this.byToken) if (this.expired(h)) this.drop(token);
  }

  /** Frees the token's name right away (logout, registering, logging in). */
  release(token: string): void {
    this.drop(token);
  }

  private drop(token: string): void {
    const h = this.byToken.get(token);
    if (!h) return;
    this.byToken.delete(token);
    if (this.byKey.get(h.key) === token) this.byKey.delete(h.key);
    for (const m of h.members) this.tokenOfMember.delete(m);
  }
}

/** Counts failures per key in a sliding window (failed password attempts). */
export class FailureLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly clock: Clock,
    private readonly max = LOGIN_MAX_FAILURES,
    private readonly windowMs = LOGIN_WINDOW_MS,
  ) {}

  private recent(key: string): number[] {
    const since = this.clock.now() - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((t) => t > since);
    if (list.length) this.hits.set(key, list);
    else this.hits.delete(key);
    return list;
  }

  blocked(...keys: string[]): boolean {
    return keys.some((k) => this.recent(k).length >= this.max);
  }

  fail(...keys: string[]): void {
    for (const k of keys) this.hits.set(k, [...this.recent(k), this.clock.now()]);
  }
}
