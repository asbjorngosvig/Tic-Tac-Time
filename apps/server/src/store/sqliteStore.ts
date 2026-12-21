import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import { nicknameKey, type TimeControlId } from '@ttt/shared';
import type { AccountRow, BoardRow, GameRow, RatedGameInput, RatingRow, Store } from './store.js';

/**
 * Schema migrations, applied in order. `PRAGMA user_version` records how many have run, so
 * add new steps at the end and never edit an applied one.
 */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE accounts (
    id            INTEGER PRIMARY KEY,
    nickname      TEXT NOT NULL,
    nickname_key  TEXT NOT NULL UNIQUE,
    recovery_hash TEXT NOT NULL UNIQUE,
    created_at    INTEGER NOT NULL,
    renamed_at    INTEGER
  );
  CREATE TABLE account_tokens (
    token_hash TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id),
    created_at INTEGER NOT NULL
  );
  CREATE INDEX account_tokens_account ON account_tokens(account_id);
  CREATE TABLE ratings (
    account_id   INTEGER NOT NULL REFERENCES accounts(id),
    time_control TEXT NOT NULL,
    rating       REAL NOT NULL,
    rd           REAL NOT NULL,
    vol          REAL NOT NULL,
    games        INTEGER NOT NULL,
    wins         INTEGER NOT NULL,
    losses       INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    PRIMARY KEY (account_id, time_control)
  );
  CREATE INDEX ratings_board ON ratings(time_control, rating DESC);
  CREATE TABLE games (
    id            INTEGER PRIMARY KEY,
    time_control  TEXT NOT NULL,
    room_id       TEXT NOT NULL,
    reason        TEXT NOT NULL,
    started_at    INTEGER NOT NULL,
    ended_at      INTEGER NOT NULL,
    winner_id     INTEGER NOT NULL REFERENCES accounts(id),
    loser_id      INTEGER NOT NULL REFERENCES accounts(id),
    winner_before TEXT NOT NULL,
    winner_after  TEXT NOT NULL,
    loser_before  TEXT NOT NULL,
    loser_after   TEXT NOT NULL
  );
  CREATE INDEX games_winner ON games(winner_id, ended_at DESC);
  CREATE INDEX games_loser ON games(loser_id, ended_at DESC);
  `,
  // v2: accounts are registered names with a password; recovery codes and renames are gone.
  // Nothing was deployed with v1, so its tables are dropped rather than converted.
  `
  DROP TABLE games;
  DROP TABLE ratings;
  DROP TABLE account_tokens;
  DROP TABLE accounts;
  CREATE TABLE accounts (
    id            INTEGER PRIMARY KEY,
    nickname      TEXT NOT NULL,
    nickname_key  TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    created_at    INTEGER NOT NULL
  );
  CREATE TABLE account_tokens (
    token_hash TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id),
    created_at INTEGER NOT NULL
  );
  CREATE INDEX account_tokens_account ON account_tokens(account_id);
  CREATE TABLE ratings (
    account_id   INTEGER NOT NULL REFERENCES accounts(id),
    time_control TEXT NOT NULL,
    rating       REAL NOT NULL,
    rd           REAL NOT NULL,
    vol          REAL NOT NULL,
    games        INTEGER NOT NULL,
    wins         INTEGER NOT NULL,
    losses       INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    PRIMARY KEY (account_id, time_control)
  );
  CREATE INDEX ratings_board ON ratings(time_control, rating DESC);
  CREATE TABLE games (
    id            INTEGER PRIMARY KEY,
    time_control  TEXT NOT NULL,
    room_id       TEXT NOT NULL,
    reason        TEXT NOT NULL,
    started_at    INTEGER NOT NULL,
    ended_at      INTEGER NOT NULL,
    winner_id     INTEGER NOT NULL REFERENCES accounts(id),
    loser_id      INTEGER NOT NULL REFERENCES accounts(id),
    winner_before TEXT NOT NULL,
    winner_after  TEXT NOT NULL,
    loser_before  TEXT NOT NULL,
    loser_after   TEXT NOT NULL
  );
  CREATE INDEX games_winner ON games(winner_id, ended_at DESC);
  CREATE INDEX games_loser ON games(loser_id, ended_at DESC);
  `,
  // v3: basic Elo (whole numbers, start 500) replaces Glicko-2. Ratings and games start over;
  // accounts are kept.
  `
  DROP TABLE games;
  DROP TABLE ratings;
  CREATE TABLE ratings (
    account_id   INTEGER NOT NULL REFERENCES accounts(id),
    time_control TEXT NOT NULL,
    rating       INTEGER NOT NULL,
    games        INTEGER NOT NULL,
    wins         INTEGER NOT NULL,
    losses       INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    PRIMARY KEY (account_id, time_control)
  );
  CREATE INDEX ratings_board ON ratings(time_control, rating DESC);
  CREATE TABLE games (
    id            INTEGER PRIMARY KEY,
    time_control  TEXT NOT NULL,
    room_id       TEXT NOT NULL,
    reason        TEXT NOT NULL,
    started_at    INTEGER NOT NULL,
    ended_at      INTEGER NOT NULL,
    winner_id     INTEGER NOT NULL REFERENCES accounts(id),
    loser_id      INTEGER NOT NULL REFERENCES accounts(id),
    winner_before INTEGER NOT NULL,
    winner_after  INTEGER NOT NULL,
    loser_before  INTEGER NOT NULL,
    loser_after   INTEGER NOT NULL
  );
  CREATE INDEX games_winner ON games(winner_id, ended_at DESC);
  CREATE INDEX games_loser ON games(loser_id, ended_at DESC);
  `,
  // v4: words the owner blocked with `pnpm admin block` (folded: lowercase, no _ or -, digits
  // swapped for letters). New names containing one are refused.
  `
  CREATE TABLE blocked_words (
    word       TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL
  );
  `,
  // v5: ladder bots (`bots/`). A bot account's password hash is BOT_PASSWORD, which never
  // decodes as a hash, so nobody can log in as a bot; the server links its own random token.
  `
  ALTER TABLE accounts ADD COLUMN is_bot INTEGER NOT NULL DEFAULT 0;
  `,
];

/** The password hash stored for bot accounts: not a valid hash, so every login attempt fails. */
export const BOT_PASSWORD = { hash: '!bot', salt: '' };

// Loaded with require() when first used, not with a static import: a bundler would hoist a static
// import to the top of the bundle, and node:sqlite would print its ExperimentalWarning before
// quietSqlite.ts can filter it.
let DatabaseSync: typeof DatabaseSyncType | undefined;
function loadSqlite(): typeof DatabaseSyncType {
  DatabaseSync ??= (createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite'))
    .DatabaseSync;
  return DatabaseSync;
}

/** Leaderboard order; also the tie-break for ranks. */
const BOARD_ORDER = 'r.rating DESC, r.games DESC, r.account_id ASC';

type Row = Record<string, unknown>;

const toAccount = (r: Row): AccountRow => ({
  id: Number(r.id),
  nickname: String(r.nickname),
  createdAt: Number(r.created_at),
  isBot: Number(r.is_bot) === 1,
});

const toRating = (r: Row): RatingRow => ({
  accountId: Number(r.account_id),
  timeControl: r.time_control as TimeControlId,
  rating: Number(r.rating),
  games: Number(r.games),
  wins: Number(r.wins),
  losses: Number(r.losses),
  updatedAt: Number(r.updated_at),
});

const toBoard = (r: Row): BoardRow => ({ ...toRating(r), nickname: String(r.nickname) });

/** Opens (creating and migrating if needed) a SQLite database; ':memory:' for tests. */
export function openSqliteStore(path: string): Store {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new (loadSqlite())(path);
  db.exec('PRAGMA foreign_keys = ON');
  // The admin tool may write while the server runs (a separate process): wait for the other
  // writer's lock instead of failing with SQLITE_BUSY.
  db.exec('PRAGMA busy_timeout = 5000');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  migrate(db);

  const q = <T extends Row>(sql: string) => {
    const st = db.prepare(sql);
    return {
      get: (...params: (string | number | null)[]): T | undefined =>
        st.get(...params) as T | undefined,
      all: (...params: (string | number | null)[]): T[] => st.all(...params) as T[],
      run: (...params: (string | number | null)[]) => st.run(...params),
    };
  };

  const transaction = <T>(fn: () => T): T => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      db.exec('COMMIT');
      return out;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  };

  const isUniqueViolation = (err: unknown): boolean =>
    err instanceof Error && /UNIQUE constraint failed/i.test(err.message);

  const s = {
    accountByToken: q(
      `SELECT a.* FROM accounts a JOIN account_tokens t ON t.account_id = a.id
       WHERE t.token_hash = ?`,
    ),
    accountByKey: q('SELECT * FROM accounts WHERE nickname_key = ?'),
    accountById: q('SELECT * FROM accounts WHERE id = ?'),
    insertAccount: q(
      `INSERT INTO accounts (nickname, nickname_key, password_hash, password_salt, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ),
    insertBot: q(
      `INSERT INTO accounts
         (nickname, nickname_key, password_hash, password_salt, created_at, is_bot)
       VALUES (?, ?, ?, ?, ?, 1)`,
    ),
    bots: q('SELECT * FROM accounts WHERE is_bot = 1 ORDER BY id'),
    password: q('SELECT password_hash, password_salt FROM accounts WHERE id = ?'),
    setPassword: q('UPDATE accounts SET password_hash = ?, password_salt = ? WHERE id = ?'),
    unlinkToken: q('DELETE FROM account_tokens WHERE token_hash = ?'),
    unlinkOthers: q<{ token_hash: string }>(
      'DELETE FROM account_tokens WHERE account_id = ? AND token_hash <> ? RETURNING token_hash',
    ),
    linkToken: q(
      `INSERT INTO account_tokens (token_hash, account_id, created_at) VALUES (?, ?, ?)
       ON CONFLICT(token_hash) DO UPDATE SET account_id = excluded.account_id,
         created_at = excluded.created_at`,
    ),
    listAccounts: q(
      `SELECT * FROM accounts WHERE substr(nickname_key, 1, length(?)) = ?
       ORDER BY nickname_key`,
    ),
    rename: q('UPDATE accounts SET nickname = ?, nickname_key = ? WHERE id = ?'),
    deleteTokens: q('DELETE FROM account_tokens WHERE account_id = ?'),
    deleteRatings: q('DELETE FROM ratings WHERE account_id = ?'),
    deleteGames: q('DELETE FROM games WHERE winner_id = ? OR loser_id = ?'),
    deleteAccount: q('DELETE FROM accounts WHERE id = ?'),
    opponents: q<{ id: number }>(
      `SELECT loser_id AS id FROM games WHERE winner_id = ?
       UNION SELECT winner_id AS id FROM games WHERE loser_id = ?`,
    ),
    // Totals from the games that are left (a rating row's counts always match its games).
    recount: q(
      `UPDATE ratings SET
         wins = (SELECT COUNT(*) FROM games g
                 WHERE g.winner_id = ratings.account_id AND g.time_control = ratings.time_control),
         losses = (SELECT COUNT(*) FROM games g
                   WHERE g.loser_id = ratings.account_id AND g.time_control = ratings.time_control),
         games = (SELECT COUNT(*) FROM games g
                  WHERE (g.winner_id = ratings.account_id OR g.loser_id = ratings.account_id)
                    AND g.time_control = ratings.time_control)
       WHERE account_id = ?`,
    ),
    dropEmptyRatings: q('DELETE FROM ratings WHERE account_id = ? AND games = 0'),
    blockedWords: q('SELECT word FROM blocked_words ORDER BY word'),
    addBlocked: q(
      'INSERT INTO blocked_words (word, created_at) VALUES (?, ?) ON CONFLICT DO NOTHING',
    ),
    removeBlocked: q('DELETE FROM blocked_words WHERE word = ?'),
    rating: q('SELECT * FROM ratings WHERE account_id = ? AND time_control = ?'),
    ratings: q('SELECT * FROM ratings WHERE account_id = ?'),
    upsertRating: q(
      `INSERT INTO ratings
         (account_id, time_control, rating, games, wins, losses, updated_at)
       VALUES (?, ?, ?, 1, ?, ?, ?)
       ON CONFLICT(account_id, time_control) DO UPDATE SET
         rating = excluded.rating,
         games = games + 1, wins = wins + excluded.wins, losses = losses + excluded.losses,
         updated_at = excluded.updated_at`,
    ),
    insertGame: q(
      `INSERT INTO games (time_control, room_id, reason, started_at, ended_at, winner_id,
         loser_id, winner_before, winner_after, loser_before, loser_after)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    recent: q(
      `SELECT g.*, w.nickname AS winner_nickname, l.nickname AS loser_nickname
       FROM games g
       JOIN accounts w ON w.id = g.winner_id
       JOIN accounts l ON l.id = g.loser_id
       WHERE g.id IN (
         SELECT id FROM (SELECT id, ended_at FROM games WHERE winner_id = ?
                         UNION ALL SELECT id, ended_at FROM games WHERE loser_id = ?)
         ORDER BY ended_at DESC, id DESC LIMIT ?)
       ORDER BY g.ended_at DESC, g.id DESC`,
    ),
    boardCount: q<{ n: number }>('SELECT COUNT(*) AS n FROM ratings WHERE time_control = ?'),
    board: q(
      `SELECT r.*, a.nickname FROM ratings r JOIN accounts a ON a.id = r.account_id
       WHERE r.time_control = ?
       ORDER BY ${BOARD_ORDER} LIMIT ? OFFSET ?`,
    ),
    rank: q<{ rank: number }>(
      `SELECT rank FROM (
         SELECT r.account_id, ROW_NUMBER() OVER (ORDER BY ${BOARD_ORDER}) AS rank
         FROM ratings r WHERE r.time_control = ?)
       WHERE account_id = ?`,
    ),
  };

  const store: Store = {
    accountByTokenHash: async (h) => {
      const r = s.accountByToken.get(h);
      return r ? toAccount(r) : null;
    },
    accountByNickname: async (nickname) => {
      const r = s.accountByKey.get(nicknameKey(nickname));
      return r ? toAccount(r) : null;
    },
    accountById: async (id) => {
      const r = s.accountById.get(id);
      return r ? toAccount(r) : null;
    },
    createAccount: async ({ nickname, tokenHash, password, now }) => {
      try {
        return transaction(() => {
          const res = s.insertAccount.run(
            nickname,
            nicknameKey(nickname),
            password.hash,
            password.salt,
            now,
          );
          const id = Number(res.lastInsertRowid);
          s.linkToken.run(tokenHash, id, now);
          return toAccount(s.accountById.get(id) as Row);
        });
      } catch (err) {
        if (isUniqueViolation(err)) return null;
        throw err;
      }
    },
    createBotAccount: async (nickname, now) => {
      try {
        const res = s.insertBot.run(
          nickname,
          nicknameKey(nickname),
          BOT_PASSWORD.hash,
          BOT_PASSWORD.salt,
          now,
        );
        return toAccount(s.accountById.get(Number(res.lastInsertRowid)) as Row);
      } catch (err) {
        if (isUniqueViolation(err)) return null;
        throw err;
      }
    },
    botAccounts: async () => s.bots.all().map(toAccount),
    password: async (id) => {
      const r = s.password.get(id);
      return r ? { hash: String(r.password_hash), salt: String(r.password_salt) } : null;
    },
    setPassword: async (id, { hash, salt }) => {
      s.setPassword.run(hash, salt, id);
    },
    linkToken: async (accountId, tokenHash, now) => {
      s.linkToken.run(tokenHash, accountId, now);
    },
    unlinkToken: async (tokenHash) => {
      s.unlinkToken.run(tokenHash);
    },
    unlinkOtherTokens: async (accountId, keep) =>
      s.unlinkOthers.all(accountId, keep).map((r) => r.token_hash),
    listAccounts: async (prefix) => {
      const p = nicknameKey(prefix);
      return s.listAccounts.all(p, p).map(toAccount);
    },
    renameAccount: async (id, nickname) => {
      try {
        s.rename.run(nickname, nicknameKey(nickname), id);
        return true;
      } catch (err) {
        if (isUniqueViolation(err)) return false;
        throw err;
      }
    },
    deleteAccount: async (id) =>
      transaction(() => {
        const opponents = s.opponents.all(id, id).map((r) => Number(r.id));
        s.deleteGames.run(id, id);
        for (const o of opponents) {
          s.recount.run(o);
          s.dropEmptyRatings.run(o);
        }
        s.deleteRatings.run(id);
        s.deleteTokens.run(id);
        s.deleteAccount.run(id);
      }),
    blockedWords: async () => s.blockedWords.all().map((r) => String(r.word)),
    addBlockedWord: async (word, now) => Number(s.addBlocked.run(word, now).changes) > 0,
    removeBlockedWord: async (word) => Number(s.removeBlocked.run(word).changes) > 0,
    rating: async (accountId, tc) => {
      const r = s.rating.get(accountId, tc);
      return r ? toRating(r) : null;
    },
    ratings: async (accountId) => s.ratings.all(accountId).map(toRating),
    saveRatedGame: async (g: RatedGameInput) =>
      transaction(() => {
        for (const [side, won] of [
          [g.winner, 1],
          [g.loser, 0],
        ] as const) {
          s.upsertRating.run(side.accountId, g.timeControl, side.after, won, 1 - won, g.endedAt);
        }
        const res = s.insertGame.run(
          g.timeControl,
          g.roomId,
          g.reason,
          g.startedAt,
          g.endedAt,
          g.winner.accountId,
          g.loser.accountId,
          g.winner.before,
          g.winner.after,
          g.loser.before,
          g.loser.after,
        );
        return Number(res.lastInsertRowid);
      }),
    recentGames: async (accountId, limit) =>
      s.recent.all(accountId, accountId, limit).map((r): GameRow => ({
        id: Number(r.id),
        timeControl: r.time_control as TimeControlId,
        roomId: String(r.room_id),
        reason: r.reason as GameRow['reason'],
        startedAt: Number(r.started_at),
        endedAt: Number(r.ended_at),
        winner: {
          accountId: Number(r.winner_id),
          before: Number(r.winner_before),
          after: Number(r.winner_after),
        },
        loser: {
          accountId: Number(r.loser_id),
          before: Number(r.loser_before),
          after: Number(r.loser_after),
        },
        winnerNickname: String(r.winner_nickname),
        loserNickname: String(r.loser_nickname),
      })),
    leaderboard: async (tc, { limit, offset }) => ({
      total: Number(s.boardCount.get(tc)?.n ?? 0),
      rows: s.board.all(tc, limit, offset).map(toBoard),
    }),
    rankOf: async (accountId, tc) => {
      const r = s.rank.get(tc, accountId);
      return r ? Number(r.rank) : null;
    },
    close: () => db.close(),
  };
  return store;
}

function migrate(db: DatabaseSyncType): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let v = row.user_version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v] as string);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}
