import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import {
  GLICKO2_DEFAULT,
  PROVISIONAL_RD,
  PASSWORD_MIN,
  TIME_CONTROL_IDS,
  isProvisional,
  nicknameKey,
  nicknameProblem,
  other,
  rateGame,
  type Ack,
  type HelloAck,
  type SessionAck,
  type SessionView,
  type Glicko2Rating,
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
import { FailureLimiter, NameRegistry } from './names.js';
import type { AccountRow, BoardRow, PasswordHash, RatingRow, Store } from './store/store.js';

export const RECENT_GAMES = 20;
export const DEFAULT_LEADERBOARD_LIMIT = 25;
export const PROVISIONAL_LIST_LIMIT = 20;

/** SHA-256 hex. Fine for session tokens: they are long random values (unlike passwords). */
export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>;
const KEY_LEN = 64;

/** scrypt with a fresh random salt per password. */
export async function hashPassword(password: string): Promise<PasswordHash> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, KEY_LEN);
  return { hash: hash.toString('hex'), salt: salt.toString('hex') };
}

// Unknown names still cost one scrypt, so response time doesn't reveal which names exist.
const DUMMY_SALT = randomBytes(16);

export async function verifyPassword(
  password: string,
  stored: PasswordHash | null,
): Promise<boolean> {
  if (!stored) {
    await scryptAsync(password, DUMMY_SALT, KEY_LEN);
    return false;
  }
  const expected = Buffer.from(stored.hash, 'hex');
  const actual = await scryptAsync(password, Buffer.from(stored.salt, 'hex'), KEY_LEN);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

const ratingView = (r: RatingRow): RatingView => ({
  rating: Math.round(r.rating),
  rd: Math.round(r.rd),
  provisional: isProvisional(r.rd),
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
  private readonly failures: FailureLimiter;

  constructor(
    private readonly store: Store,
    private readonly clock: Clock,
  ) {
    this.names = new NameRegistry(clock);
    this.failures = new FailureLimiter(clock);
  }

  // -------------------------------------------------------------------------
  // Names & accounts
  // -------------------------------------------------------------------------

  /** Called when a token's name or login changes, so rooms can show the new name. */
  onSessionChanged: (token: string) => void = () => {};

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
  async hello(token: string, name: string | undefined, member: string): Promise<HelloAck> {
    this.names.sweep();
    const a = await this.accountOf(token);
    if (a) return { ok: true, session: { name: a.nickname, registered: true }, nameError: null };
    const held = this.names.nameOf(token);
    if (held && (!name || nicknameKey(name) === nicknameKey(held))) {
      this.names.attach(token, member);
      return { ok: true, session: { name: held, registered: false }, nameError: null };
    }
    if (!name) return { ok: true, session: null, nameError: null };
    const res = await this.setName(token, name, member);
    return res.ok
      ? { ok: true, session: res.session, nameError: null }
      : { ok: true, session: null, nameError: res.error };
  }

  /**
   * Picks a name (unregistered). Fails if it breaks the rules, is registered (log in instead),
   * or another connected player holds it. Picking a different name while logged in logs out.
   */
  async setName(token: string, name: string, member: string): Promise<SessionAck> {
    const problem = nicknameProblem(name);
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
    if (mine) await this.store.unlinkToken(sha256(token));
    this.names.hold(token, name, member);
    this.onSessionChanged(token);
    return { ok: true, session: { name, registered: false } };
  }

  /** Adds a password to the name this token holds: the name becomes an account. */
  async register(token: string, password: string): Promise<SessionAck> {
    if (await this.accountOf(token)) return { ok: false, error: 'ALREADY_REGISTERED' };
    const name = this.names.nameOf(token);
    if (!name) return { ok: false, error: 'NO_NAME' };
    if (password.length < PASSWORD_MIN) return { ok: false, error: 'PASSWORD_TOO_SHORT' };
    const a = await this.store.createAccount({
      nickname: name,
      tokenHash: sha256(token),
      password: await hashPassword(password),
      now: this.clock.now(),
    });
    if (!a) return { ok: false, error: 'NAME_REGISTERED' };
    this.names.release(token);
    this.onSessionChanged(token);
    return { ok: true, session: { name: a.nickname, registered: true } };
  }

  /** Logs this browser in to a registered name. Failures are rate-limited per name and member. */
  async login(token: string, name: string, password: string, member: string): Promise<SessionAck> {
    const keys = [`name:${nicknameKey(name)}`, `member:${member}`];
    if (this.failures.blocked(...keys)) return { ok: false, error: 'RATE_LIMITED' };
    const a = await this.store.accountByNickname(name);
    const stored = a ? await this.store.password(a.id) : null;
    if (!a || !(await verifyPassword(password, stored))) {
      this.failures.fail(...keys);
      return { ok: false, error: 'BAD_LOGIN' };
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
    member: string,
  ): Promise<Ack> {
    const a = await this.accountOf(token);
    if (!a) return { ok: false, error: 'NOT_REGISTERED' };
    const keys = [`account:${a.id}`, `member:${member}`];
    if (this.failures.blocked(...keys)) return { ok: false, error: 'RATE_LIMITED' };
    if (!(await verifyPassword(oldPassword, await this.store.password(a.id)))) {
      this.failures.fail(...keys);
      return { ok: false, error: 'BAD_LOGIN' };
    }
    if (newPassword.length < PASSWORD_MIN) return { ok: false, error: 'PASSWORD_TOO_SHORT' };
    await this.store.setPassword(a.id, await hashPassword(newPassword));
    await this.store.unlinkOtherTokens(a.id, sha256(token));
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
        ratingBefore: Math.round(me.before.rating),
        ratingAfter: Math.round(me.after.rating),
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
    const maxRd = PROVISIONAL_RD;
    const { total, rows } = await this.store.leaderboard(tc, { maxRd, limit, offset });
    const provisional =
      offset === 0
        ? (await this.store.provisionalBoard(tc, { maxRd, limit: PROVISIONAL_LIST_LIMIT })).map(
            (r) => entry(r, null),
          )
        : [];
    let me: LeaderboardEntry | null = null;
    const a = token ? await this.accountOf(token) : null;
    const mine = a && (await this.store.rating(a.id, tc));
    if (a && mine) {
      me = entry({ ...mine, nickname: a.nickname }, await this.store.rankOf(a.id, tc, maxRd));
    }
    return {
      ok: true,
      timeControl: tc,
      total,
      offset,
      entries: rows.map((r, i) => entry(r, offset + i + 1)),
      provisional,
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
      return name ? { accountId: null, nickname: name, rating: 0, rd: 0 } : null;
    }
    const r = await this.store.rating(a.id, tc);
    const { rating, rd } = r ?? GLICKO2_DEFAULT;
    return { accountId: a.id, nickname: a.nickname, rating, rd };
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
    // Read the stored ratings, not the room's copy: they may have changed in another room.
    const current = async (accountId: number): Promise<Glicko2Rating> => {
      const r = await this.store.rating(accountId, game.timeControl);
      return r ? { rating: r.rating, rd: r.rd, vol: r.vol } : { ...GLICKO2_DEFAULT };
    };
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
    const change = (before: Glicko2Rating, next: Glicko2Rating) => ({
      before: Math.round(before.rating),
      after: Math.round(next.rating),
    });
    const byMark = {
      [winMark]: change(wBefore, after.winner),
      [other(winMark)]: change(lBefore, after.loser),
    } as Record<typeof winMark, { before: number; after: number }>;
    room.setRatingChange(game.gameNumber, byMark);
    room.setProfile(w.seat, { ...w.profile, rating: after.winner.rating, rd: after.winner.rd });
    room.setProfile(l.seat, { ...l.profile, rating: after.loser.rating, rd: after.loser.rd });
  }
}
