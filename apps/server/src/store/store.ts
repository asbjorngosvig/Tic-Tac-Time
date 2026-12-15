import type { EndReason, Glicko2Rating, TimeControlId } from '@ttt/shared';

/**
 * Persistent storage for accounts, ratings and rated games. Methods are async so a networked
 * database (e.g. the host's MySQL) can implement the same interface later; the SQLite version
 * answers synchronously under the hood.
 *
 * Secrets never reach the store in the clear: session tokens arrive as SHA-256 hex digests and
 * passwords as scrypt hashes with their salt.
 */
export interface Store {
  // --- Accounts -----------------------------------------------------------
  accountByTokenHash(tokenHash: string): Promise<AccountRow | null>;
  accountByNickname(nickname: string): Promise<AccountRow | null>;
  accountById(id: number): Promise<AccountRow | null>;
  /** Registers a name and links the token. Returns null if the name is taken. */
  createAccount(input: {
    nickname: string;
    tokenHash: string;
    password: PasswordHash;
    now: number;
  }): Promise<AccountRow | null>;
  password(accountId: number): Promise<PasswordHash | null>;
  setPassword(accountId: number, password: PasswordHash): Promise<void>;
  /** Links a token to an account, moving it off any account it was linked to before. */
  linkToken(accountId: number, tokenHash: string, now: number): Promise<void>;
  unlinkToken(tokenHash: string): Promise<void>;
  /** Unlinks every token of the account except `keepTokenHash` (logs other browsers out). */
  unlinkOtherTokens(accountId: number, keepTokenHash: string): Promise<void>;

  // --- Ratings & games ----------------------------------------------------
  /** The account's rating in `tc`, or null if it has no rated games there. */
  rating(accountId: number, tc: TimeControlId): Promise<RatingRow | null>;
  ratings(accountId: number): Promise<RatingRow[]>;
  /**
   * Atomically writes both players' new ratings (bumping games/wins/losses) and the game record.
   * Returns the game id.
   */
  saveRatedGame(game: RatedGameInput): Promise<number>;
  /** Rated games the account played, newest first. */
  recentGames(accountId: number, limit: number): Promise<GameRow[]>;

  // --- Leaderboards -------------------------------------------------------
  /** Players with RD ≤ maxRd, best first. */
  leaderboard(
    tc: TimeControlId,
    opts: { maxRd: number; limit: number; offset: number },
  ): Promise<{ total: number; rows: BoardRow[] }>;
  /** Players with RD > maxRd (still provisional), best first. */
  provisionalBoard(tc: TimeControlId, opts: { maxRd: number; limit: number }): Promise<BoardRow[]>;
  /** 1-based rank among players with RD ≤ maxRd, or null if the account isn't among them. */
  rankOf(accountId: number, tc: TimeControlId, maxRd: number): Promise<number | null>;

  close(): void;
}

export interface AccountRow {
  id: number;
  nickname: string;
  createdAt: number;
}

/** scrypt output and its per-account random salt, both hex. */
export interface PasswordHash {
  hash: string;
  salt: string;
}

export interface RatingRow extends Glicko2Rating {
  accountId: number;
  timeControl: TimeControlId;
  games: number;
  wins: number;
  losses: number;
  updatedAt: number;
}

export interface BoardRow extends RatingRow {
  nickname: string;
}

export interface RatedGameSide {
  accountId: number;
  before: Glicko2Rating;
  after: Glicko2Rating;
}

export interface RatedGameInput {
  timeControl: TimeControlId;
  roomId: string;
  reason: EndReason;
  startedAt: number;
  endedAt: number;
  winner: RatedGameSide;
  loser: RatedGameSide;
}

export interface GameRow extends RatedGameInput {
  id: number;
  winnerNickname: string;
  loserNickname: string;
}
