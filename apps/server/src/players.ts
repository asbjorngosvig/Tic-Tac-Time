import { createHash } from 'node:crypto';
import {
  ELO_START,
  PASSWORD_MIN,
  TIME_CONTROL_IDS,
  nicknameKey,
  nicknameProblem,
  other,
  rateGame,
  type Ack,
  type HelloAck,
  type SessionAck,
  type SessionView,
  type LeaderboardEntry,
  type LeaderboardPage,
  type PublicProfile,
  type RatingView,
  type RecentGameView,
  type Seat,
  type TimeControlId,
} from '@ttt/shared';
import type { Clock } from './clock.js';
import type { EndedGame, Room, SeatProfile } from './room.js';
import { NameRegistry } from './names.js';
import { PasswordHasher } from './password.js';
import { DEFAULT_RATE_LIMITS, createRateLimiters, type RateLimiters } from './rateLimit.js';
import type { AccountRow, BoardRow, RatingRow, Store } from './store/store.js';

export const RECENT_GAMES = 20;
export const DEFAULT_LEADERBOARD_LIMIT = 25;

/** SHA-256 hex. Fine for session tokens: they are long random values (unlike passwords). */
export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

/** Who sent a request: the connection (socket id, holds picked names) and the client's IP. */
export interface Caller {
  member: string;
  ip: string;
}

export interface PlayerServiceOptions {
  /** Shared with the socket layer so every per-IP limit lives in one place. */
  limits?: RateLimiters;
  hasher?: PasswordHasher;
}

const ratingView = (r: RatingRow): RatingView => ({
  rating: r.rating,
  games: r.games,
  wins: r.wins,
  losses: r.losses,
});

const entry = (r: BoardRow, rank: number | null): LeaderboardEntry => ({
  ...ratingView(r),
  rank,
  nickname: r.nickname,
});

/**
 * Names (picked freely, held while in use), registered accounts (name + password + linked session
 * tokens), profiles, leaderboards, and the rating of finished quick-match games.
 * Transport-agnostic: the socket layer calls these, passing the socket id as `member`.
 */
export class PlayerService {
  /** Rated games are recorded one at a time, so two results never read the same "before". */
  private recording: Promise<void> = Promise.resolve();

  private readonly names: NameRegistry;
  private readonly limits: RateLimiters;
  private readonly hasher: PasswordHasher;

  constructor(
    private readonly store: Store,
    private readonly clock: Clock,
    opts: PlayerServiceOptions = {},
  ) {
    this.names = new NameRegistry(clock);
    this.limits = opts.limits ?? createRateLimiters(clock, DEFAULT_RATE_LIMITS);
    this.hasher = opts.hasher ?? new PasswordHasher();
  }

  // -------------------------------------------------------------------------
  // Names & accounts
  // -------------------------------------------------------------------------

  /** Called when a token's name or login changes, so rooms can show the new name. */
  onSessionChanged: (token: string) => void = () => {};
  /** Called with the token hashes another browser's password change logged out. */
  onLoggedOut: (tokenHashes: string[]) => void = () => {};

  private accountOf(token: string): Promise<AccountRow | null> {
    return this.store.accountByTokenHash(sha256(token));
  }

  /** Who `token` is: its registered (logged-in) account, else the name it holds, else null. */
  async session(token: string): Promise<SessionView | null> {
    const a = await this.accountOf(token);
    if (a) return { name: a.nickname, registered: true };
    const name = this.names.nameOf(token);
    return name ? { name, registered: false } : null;
  }

  /**
   * On connect: a logged-in token gets its account; otherwise it keeps (or re-takes) the name
   * the browser remembers, if that's still free. `member` is the connection (socket id).
   */
  async hello(token: string, name: string | undefined, caller: Caller): Promise<HelloAck> {
    this.names.sweep();
    const a = await this.accountOf(token);
    if (a) return { ok: true, session: { name: a.nickname, registered: true }, nameError: null };
    const held = this.names.nameOf(token);
    if (held && (!name || nicknameKey(name) === nicknameKey(held))) {
      this.names.attach(token, caller.member);
      return { ok: true, session: { name: held, registered: false }, nameError: null };
    }
    if (!name) return { ok: true, session: null, nameError: null };
    const res = await this.setName(token, name, caller);
    return res.ok
      ? { ok: true, session: res.session, nameError: null }
      : { ok: true, session: null, nameError: res.error };
  }

  /**
   * Picks a name (unregistered). Fails if it breaks the rules, is registered (log in instead),
   * or another connected player holds it. Picking a different name while logged in logs out.
   * Taking a new name counts against the caller's IP (`nameSet`).
   */
  async setName(token: string, name: string, caller: Caller): Promise<SessionAck> {
    // Read every time (a tiny table): the admin tool may change it while the server runs.
    const problem = nicknameProblem(name, await this.store.blockedWords());
    if (problem) {
      return {
        ok: false,
        error: problem === 'unavailable' ? 'NICKNAME_UNAVAILABLE' : 'NICKNAME_INVALID',
      };
    }
    const mine = await this.accountOf(token);
    const registered = await this.store.accountByNickname(name);
    if (registered) {
      if (mine?.id === registered.id) {
        return { ok: true, session: { name: mine.nickname, registered: true } };
      }
      return { ok: false, error: 'NAME_REGISTERED' };
    }
    const holder = this.names.holderOf(name);
    if (holder && holder !== token) return { ok: false, error: 'NAME_IN_USE' };
    if (holder !== token && !this.limits.nameSet.take(caller.ip)) {
      return { ok: false, error: 'RATE_LIMITED' };
    }
    // Hold the name before any await, so a concurrent setName for it sees NAME_IN_USE.
    this.names.hold(token, name, caller.member);
    if (mine) await this.store.unlinkToken(sha256(token));
    this.onSessionChanged(token);
    return { ok: true, session: { name, registered: false } };
  }

  /**
   * Adds a password to the name this token holds: the name becomes an account. Attempts that get
   * as far as hashing count against the caller's IP (`register`).
   */
  async register(token: string, password: string, caller: Caller): Promise<SessionAck> {
    if (await this.accountOf(token)) return { ok: false, error: 'ALREADY_REGISTERED' };
    const name = this.names.nameOf(token);
    if (!name) return { ok: false, error: 'NO_NAME' };
    if (password.length < PASSWORD_MIN) return { ok: false, error: 'PASSWORD_TOO_SHORT' };
    if (!this.limits.register.take(caller.ip)) return { ok: false, error: 'RATE_LIMITED' };
    const a = await this.store.createAccount({
      nickname: name,
      tokenHash: sha256(token),
      password: await this.hasher.hash(password),
      now: this.clock.now(),
    });
    if (!a) return { ok: false, error: 'NAME_REGISTERED' };
    this.names.release(token);
    this.onSessionChanged(token);
    return { ok: true, session: { name: a.nickname, registered: true } };
  }

  /** True if either the name/account key or the IP has too many recent failed passwords. */
  /**
   * Counts a password attempt BEFORE the (slow, memory-hungry) hash runs, so a burst of parallel
   * attempts is refused up front instead of all hashing at once. False if over the limit.
   * A successful attempt is taken back with `loginSucceeded`, so only failures stay counted.
   */
  private startLogin(nameKey: string, ip: string): boolean {
    if (this.limits.loginPerName.blocked(nameKey) || this.limits.loginPerIp.blocked(ip)) {
      return false;
    }
    this.limits.loginPerName.hit(nameKey);
    this.limits.loginPerIp.hit(ip);
    return true;
  }

  private loginSucceeded(nameKey: string, ip: string): void {
    this.limits.loginPerName.undo(nameKey);
    this.limits.loginPerIp.undo(ip);
  }

  /**
   * Logs this browser in to a registered name. Failures are rate-limited per name and per IP
   * (so reconnecting doesn't reset the count). A hash made with older scrypt params is
   * upgraded on success.
   */
  async login(token: string, name: string, password: string, caller: Caller): Promise<SessionAck> {
    const nameKey = `name:${nicknameKey(name)}`;
    if (!this.startLogin(nameKey, caller.ip)) return { ok: false, error: 'RATE_LIMITED' };
    const a = await this.store.accountByNickname(name);
    const stored = a ? await this.store.password(a.id) : null;
    if (!a || !(await this.hasher.verify(password, stored))) {
      return { ok: false, error: 'BAD_LOGIN' };
    }
    this.loginSucceeded(nameKey, caller.ip);
    if (stored && this.hasher.outdated(stored)) {
      await this.store.setPassword(a.id, await this.hasher.hash(password));
    }
    await this.store.linkToken(a.id, sha256(token), this.clock.now());
    this.names.release(token);
    this.onSessionChanged(token);
    return { ok: true, session: { name: a.nickname, registered: true } };
  }

  /** Unlinks this browser from its account (and drops any held name): back to picking a name. */
  async logout(token: string): Promise<SessionAck> {
    await this.store.unlinkToken(sha256(token));
    this.names.release(token);
    this.onSessionChanged(token);
    return { ok: true, session: null };
  }

  /** Needs the current password. Other browsers logged in to the account are logged out. */
  async changePassword(
    token: string,
    oldPassword: string,
    newPassword: string,
    caller: Caller,
  ): Promise<Ack> {
    const a = await this.accountOf(token);
    if (!a) return { ok: false, error: 'NOT_REGISTERED' };
    const nameKey = `account:${a.id}`;
    if (!this.startLogin(nameKey, caller.ip)) return { ok: false, error: 'RATE_LIMITED' };
    if (!(await this.hasher.verify(oldPassword, await this.store.password(a.id)))) {
      return { ok: false, error: 'BAD_LOGIN' };
    }
    this.loginSucceeded(nameKey, caller.ip);
    if (newPassword.length < PASSWORD_MIN) return { ok: false, error: 'PASSWORD_TOO_SHORT' };
    await this.store.setPassword(a.id, await this.hasher.hash(newPassword));
    const out = await this.store.unlinkOtherTokens(a.id, sha256(token));
    if (out.length > 0) this.onLoggedOut(out);
    return { ok: true };
  }

  /** A connection closed: its token's unregistered name enters the grace period. */
  disconnect(member: string): void {
    this.names.detach(member);
  }

  // -------------------------------------------------------------------------
  // Profiles & leaderboards
  // -------------------------------------------------------------------------

  async profile(nickname: string): Promise<Ack<{ profile: PublicProfile }>> {
    const a = await this.store.accountByNickname(nickname);
    if (!a) return { ok: false, error: 'PLAYER_NOT_FOUND' };
    const rows = await this.store.ratings(a.id);
    const ratings = Object.fromEntries(TIME_CONTROL_IDS.map((tc) => [tc, null])) as Record<
      TimeControlId,
      RatingView | null
    >;
    for (const r of rows) ratings[r.timeControl] = ratingView(r);
    const games = await this.store.recentGames(a.id, RECENT_GAMES);
    const recent = games.map((g): RecentGameView => {
      const won = g.winner.accountId === a.id;
      const me = won ? g.winner : g.loser;
      return {
        id: g.id,
        timeControl: g.timeControl,
        opponent: won ? g.loserNickname : g.winnerNickname,
        result: won ? 'win' : 'loss',
        reason: g.reason,
        ratingBefore: me.before,
        ratingAfter: me.after,
        endedAt: g.endedAt,
      };
    });
    return {
      ok: true,
      profile: { nickname: a.nickname, createdAt: a.createdAt, ratings, recent },
    };
  }

  async leaderboard(
    tc: TimeControlId,
    limit = DEFAULT_LEADERBOARD_LIMIT,
    offset = 0,
    token?: string,
  ): Promise<Ack<LeaderboardPage>> {
    const { total, rows } = await this.store.leaderboard(tc, { limit, offset });
    let me: LeaderboardEntry | null = null;
    const a = token ? await this.accountOf(token) : null;
    const mine = a && (await this.store.rating(a.id, tc));
    if (a && mine) {
      me = entry({ ...mine, nickname: a.nickname }, await this.store.rankOf(a.id, tc));
    }
    return {
      ok: true,
      timeControl: tc,
      total,
      offset,
      entries: rows.map((r, i) => entry(r, offset + i + 1)),
      me,
    };
  }

  // -------------------------------------------------------------------------
  // Rooms & ratings
  // -------------------------------------------------------------------------

  /** A token's name, and account + rating in `tc` if registered; null if it has no name. */
  async identify(token: string, tc: TimeControlId): Promise<SeatProfile | null> {
    const a = await this.accountOf(token);
    if (!a) {
      const name = this.names.nameOf(token);
      return name ? { accountId: null, nickname: name, rating: 0 } : null;
    }
    const r = await this.store.rating(a.id, tc);
    return { accountId: a.id, nickname: a.nickname, rating: r?.rating ?? ELO_START };
  }

  /** Looks up who sits in `seat` and shows it in the room (fire and forget). */
  refreshSeat(room: Room, seat: Seat): Promise<void> {
    const token = room.tokenOf(seat);
    if (!token) return Promise.resolve();
    return this.identify(token, room.timeControl).then(
      (p) => room.setProfile(seat, p),
      (err: unknown) => console.error('identify failed', err),
    );
  }

  /** Records the room's rated games as they end. */
  attachRoom(room: Room): void {
    room.onGameEnded = (game) => {
      if (!game.rated) return;
      this.recording = this.recording
        .then(() => this.recordRated(room, game))
        .catch((err: unknown) => console.error('recording rated game failed', err));
    };
  }

  /** Resolves once every rated game ended so far has been recorded (for tests). */
  settled(): Promise<void> {
    return this.recording;
  }

  private async recordRated(room: Room, game: EndedGame): Promise<void> {
    const winMark = game.result.winner;
    const w = game.players[winMark];
    const l = game.players[other(winMark)];
    if (!w.profile || !l.profile) return;
    if (w.profile.accountId === null || l.profile.accountId === null) return;
    const wId = w.profile.accountId;
    const lId = l.profile.accountId;
    // An account deleted with the admin tool mid-game: nothing to record.
    if (!(await this.store.accountById(wId)) || !(await this.store.accountById(lId))) {
      console.log(`rated game in room ${game.roomId} not recorded: a player's account was deleted`);
      return;
    }
    // Read the stored ratings, not the room's copy: they may have changed in another room.
    const current = async (accountId: number): Promise<number> =>
      (await this.store.rating(accountId, game.timeControl))?.rating ?? ELO_START;
    const wBefore = await current(wId);
    const lBefore = await current(lId);
    const after = rateGame(wBefore, lBefore);
    await this.store.saveRatedGame({
      timeControl: game.timeControl,
      roomId: game.roomId,
      reason: game.result.reason,
      startedAt: game.startedAt,
      endedAt: game.endedAt,
      winner: { accountId: wId, before: wBefore, after: after.winner },
      loser: { accountId: lId, before: lBefore, after: after.loser },
    });
    const byMark = {
      [winMark]: { before: wBefore, after: after.winner },
      [other(winMark)]: { before: lBefore, after: after.loser },
    } as Record<typeof winMark, { before: number; after: number }>;
    room.setRatingChange(game.gameNumber, byMark);
    room.setProfile(w.seat, { ...w.profile, rating: after.winner });
    room.setProfile(l.seat, { ...l.profile, rating: after.loser });
  }
}
