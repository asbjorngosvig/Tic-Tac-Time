import type { EndReason, TimeControlId } from '@ttt/shared';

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
  /**
   * Registers a ladder bot: `is_bot` set, an unusable password hash, no token. Returns null if
   * the name is taken.
   */
  createBotAccount(nickname: string, now: number): Promise<AccountRow | null>;
  /** Every bot account, oldest first. */
  botAccounts(): Promise<AccountRow[]>;
  password(accountId: number): Promise<PasswordHash | null>;
  setPassword(accountId: number, password: PasswordHash): Promise<void>;
  /** Links a token to an account, moving it off any account it was linked to before. */
  linkToken(accountId: number, tokenHash: string, now: number): Promise<void>;
  unlinkToken(tokenHash: string): Promise<void>;
  /** Unlinks every token of the account except `keepTokenHash` (logs other browsers out). */
  /** Logs out every other token of the account; returns the token hashes it removed. */
  unlinkOtherTokens(accountId: number, keepTokenHash: string): Promise<string[]>;

  // --- Moderation (the `admin` tool) --------------------------------------
  /** Accounts whose name starts with `prefix` (any case), by name. */
  listAccounts(prefix: string): Promise<AccountRow[]>;
  /** Renames an account. False if another account has the new name (any case). */
  renameAccount(accountId: number, nickname: string): Promise<boolean>;
  /**
   * Deletes the account with its tokens, ratings and every rated game it played. Opponents keep
   * their rating, but their games/wins/losses are recounted from the games that are left (a
   * rating row left with no games is removed, so they drop off that leaderboard).
   */
  deleteAccount(accountId: number): Promise<void>;
  /** Extra blocked words (folded, see `foldNickname`), checked on top of the built-in list. */
  blockedWords(): Promise<string[]>;
  /** Adds a folded word; false if it was already there. */
  addBlockedWord(word: string, now: number): Promise<boolean>;
  /** False if it wasn't there. */
  removeBlockedWord(word: string): Promise<boolean>;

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
  /** Everyone with a rated game in `tc`, best first. */
  leaderboard(
    tc: TimeControlId,
    opts: { limit: number; offset: number },
  ): Promise<{ total: number; rows: BoardRow[] }>;
  /** 1-based rank in `tc`, or null if the account has no rated games there. */
  rankOf(accountId: number, tc: TimeControlId): Promise<number | null>;

  close(): void;
}

export interface AccountRow {
  id: number;
  nickname: string;
  createdAt: number;
  /** A ladder bot run by the server (`bots/`); nobody can log in as one. */
  isBot: boolean;
}

/** scrypt output and its per-account random salt, both hex. */
export interface PasswordHash {
  hash: string;
  salt: string;
}

export interface RatingRow {
  accountId: number;
  /** Elo, a whole number. */
  rating: number;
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
  before: number;
  after: number;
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
