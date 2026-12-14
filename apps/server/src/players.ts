import { createHash, randomInt } from 'node:crypto';
import {
  GLICKO2_DEFAULT,
  PROVISIONAL_RD,
  RECOVERY_ALPHABET,
  RECOVERY_LENGTH,
  RENAME_COOLDOWN_MS,
  TIME_CONTROL_IDS,
  formatRecoveryCode,
  isProvisional,
  nicknameProblem,
  normalizeRecoveryCode,
  other,
  rateGame,
  type AccountView,
  type Ack,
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
import type { AccountRow, BoardRow, RatingRow, Store } from './store/store.js';

export const RECENT_GAMES = 20;
export const DEFAULT_LEADERBOARD_LIMIT = 25;
export const PROVISIONAL_LIST_LIMIT = 20;

/** SHA-256 hex. Fine for session tokens and recovery codes: both are long random values. */
export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

export function generateRecoveryCode(): string {
  let s = '';
  for (let i = 0; i < RECOVERY_LENGTH; i++)
    s += RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)];
  return formatRecoveryCode(s);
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
 * Accounts (nickname + linked session tokens + recovery code), profiles, leaderboards, and the
 * rating of finished quick-match games. Transport-agnostic: the socket layer calls these.
 */
export class PlayerService {
  /** Rated games are recorded one at a time, so two results never read the same "before". */
  private recording: Promise<void> = Promise.resolve();

  constructor(
    private readonly store: Store,
    private readonly clock: Clock,
  ) {}

  // -------------------------------------------------------------------------
  // Accounts
  // -------------------------------------------------------------------------

  private accountView(a: AccountRow): AccountView {
    const next = a.renamedAt === null ? null : a.renamedAt + RENAME_COOLDOWN_MS;
    return {
      nickname: a.nickname,
      createdAt: a.createdAt,
      renameAvailableAt: next !== null && next > this.clock.now() ? next : null,
    };
  }

  private accountOf(token: string): Promise<AccountRow | null> {
    return this.store.accountByTokenHash(sha256(token));
  }

  async getAccount(token: string): Promise<Ack<{ account: AccountView | null }>> {
    const a = await this.accountOf(token);
    return { ok: true, account: a && this.accountView(a) };
  }

  private static checkNickname(nickname: string) {
    const problem = nicknameProblem(nickname);
    if (problem === null) return null;
    return {
      ok: false as const,
      error:
        problem === 'unavailable'
          ? ('NICKNAME_UNAVAILABLE' as const)
          : ('NICKNAME_INVALID' as const),
    };
  }

  async claim(
    token: string,
    nickname: string,
  ): Promise<Ack<{ account: AccountView; recoveryCode: string }>> {
    const bad = PlayerService.checkNickname(nickname);
    if (bad) return bad;
    if (await this.accountOf(token)) return { ok: false, error: 'HAS_ACCOUNT' };
    const recoveryCode = generateRecoveryCode();
    const a = await this.store.createAccount({
      nickname,
      tokenHash: sha256(token),
      recoveryHash: sha256(normalizeRecoveryCode(recoveryCode) as string),
      now: this.clock.now(),
    });
    if (!a) return { ok: false, error: 'NICKNAME_TAKEN' };
    return { ok: true, account: this.accountView(a), recoveryCode };
  }

  async rename(token: string, nickname: string): Promise<Ack<{ account: AccountView | null }>> {
    const bad = PlayerService.checkNickname(nickname);
    if (bad) return bad;
    const a = await this.accountOf(token);
    if (!a) return { ok: false, error: 'NO_ACCOUNT' };
    if (a.nickname === nickname) return { ok: true, account: this.accountView(a) };
    if (this.accountView(a).renameAvailableAt !== null)
      return { ok: false, error: 'RENAME_TOO_SOON' };
    const now = this.clock.now();
    if (!(await this.store.renameAccount(a.id, nickname, now))) {
      return { ok: false, error: 'NICKNAME_TAKEN' };
    }
    return { ok: true, account: this.accountView({ ...a, nickname, renamedAt: now }) };
  }

  /**
   * Links this browser's token to the account the code belongs to. Other tokens of that account
   * keep working. If this token had a different account, it switches over (that account stays
   * reachable through its own recovery code). The code stays valid until a new one is made.
   */
  async recover(token: string, code: string): Promise<Ack<{ account: AccountView | null }>> {
    const normalized = normalizeRecoveryCode(code);
    if (!normalized) return { ok: false, error: 'BAD_RECOVERY_CODE' };
    const a = await this.store.accountByRecoveryHash(sha256(normalized));
    if (!a) return { ok: false, error: 'BAD_RECOVERY_CODE' };
    await this.store.linkToken(a.id, sha256(token), this.clock.now());
    return { ok: true, account: this.accountView(a) };
  }

  /** Replaces the recovery code; the old one stops working. */
  async newRecoveryCode(token: string): Promise<Ack<{ recoveryCode: string }>> {
    const a = await this.accountOf(token);
    if (!a) return { ok: false, error: 'NO_ACCOUNT' };
    const recoveryCode = generateRecoveryCode();
    await this.store.setRecoveryHash(a.id, sha256(normalizeRecoveryCode(recoveryCode) as string));
    return { ok: true, recoveryCode };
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

  /** A token's account and rating in `tc`, for showing in a room; null if anonymous. */
  async identify(token: string, tc: TimeControlId): Promise<SeatProfile | null> {
    const a = await this.accountOf(token);
    if (!a) return null;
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
    // Read the stored ratings, not the room's copy: they may have changed in another room.
    const current = async (accountId: number): Promise<Glicko2Rating> => {
      const r = await this.store.rating(accountId, game.timeControl);
      return r ? { rating: r.rating, rd: r.rd, vol: r.vol } : { ...GLICKO2_DEFAULT };
    };
    const wBefore = await current(w.profile.accountId);
    const lBefore = await current(l.profile.accountId);
    const after = rateGame(wBefore, lBefore);
    await this.store.saveRatedGame({
      timeControl: game.timeControl,
      roomId: game.roomId,
      reason: game.result.reason,
      startedAt: game.startedAt,
      endedAt: game.endedAt,
      winner: { accountId: w.profile.accountId, before: wBefore, after: after.winner },
      loser: { accountId: l.profile.accountId, before: lBefore, after: after.loser },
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
