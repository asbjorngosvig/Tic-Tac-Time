import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ELO_START } from '@ttt/shared';
import { DatabaseSync } from 'node:sqlite';
import { openSqliteStore } from './sqliteStore.js';
import type { Store } from './store.js';

let store: Store;

beforeEach(() => {
  store = openSqliteStore(':memory:');
});

afterEach(() => {
  store.close();
});

const pw = (n: string) => ({ hash: `hash-${n}`, salt: `salt-${n}` });
const make = (nickname: string, n = nickname) =>
  store.createAccount({ nickname, tokenHash: `tok-${n}`, password: pw(n), now: 1000 });

async function play(winnerId: number, loserId: number, w: number, l: number) {
  return store.saveRatedGame({
    timeControl: 'standard',
    roomId: 'room01',
    reason: 'line',
    startedAt: 1,
    endedAt: Date.now(),
    winner: { accountId: winnerId, before: ELO_START, after: w },
    loser: { accountId: loserId, before: ELO_START, after: l },
  });
}

describe('SqliteStore accounts', () => {
  it('creates accounts and finds them by token and nickname (any case)', async () => {
    const a = await make('Alice');
    expect(a).toEqual({ id: expect.any(Number), nickname: 'Alice', createdAt: 1000 });
    expect((await store.accountByTokenHash('tok-Alice'))?.id).toBe(a?.id);
    expect((await store.accountByNickname('aLiCe'))?.id).toBe(a?.id);
    expect(await store.accountByTokenHash('nope')).toBeNull();
    expect(await store.password(a!.id)).toEqual(pw('Alice'));
  });

  it('keeps nicknames unique case-insensitively', async () => {
    expect(await make('Alice')).not.toBeNull();
    expect(await make('ALICE', 'other')).toBeNull();
  });

  it('links, moves and unlinks tokens', async () => {
    const a = (await make('Alice'))!;
    const b = (await make('Bob'))!;
    await store.linkToken(a.id, 'tok-new', 2);
    expect((await store.accountByTokenHash('tok-new'))?.id).toBe(a.id);
    await store.linkToken(a.id, 'tok-Bob', 3);
    expect((await store.accountByTokenHash('tok-Bob'))?.id).toBe(a.id);
    expect((await store.accountById(b.id))?.nickname).toBe('Bob');
    await store.unlinkToken('tok-new');
    expect(await store.accountByTokenHash('tok-new')).toBeNull();
    await store.unlinkOtherTokens(a.id, 'tok-Alice');
    expect(await store.accountByTokenHash('tok-Bob')).toBeNull();
    expect((await store.accountByTokenHash('tok-Alice'))?.id).toBe(a.id);
  });

  it('replaces the password hash', async () => {
    const a = (await make('Alice'))!;
    await store.setPassword(a.id, pw('new'));
    expect(await store.password(a.id)).toEqual(pw('new'));
    expect(await store.password(999)).toBeNull();
  });
});

describe('SqliteStore ratings', () => {
  it('saves rated games, counts wins/losses and lists recent games newest first', async () => {
    const a = (await make('Alice'))!;
    const b = (await make('Bob'))!;
    await play(a.id, b.id, 516, 484);
    await play(b.id, a.id, 501, 499);
    const ra = await store.rating(a.id, 'standard');
    expect(ra).toMatchObject({ rating: 499, games: 2, wins: 1, losses: 1 });
    expect(await store.rating(a.id, 'bullet')).toBeNull();
    const recent = await store.recentGames(a.id, 20);
    expect(recent.map((g) => g.winnerNickname)).toEqual(['Bob', 'Alice']);
    expect(recent[0]?.loser).toMatchObject({ before: ELO_START, after: 499 });
    expect(await store.recentGames(a.id, 1)).toHaveLength(1);
  });

  it('ranks everyone with a rated game, best first, with pagination', async () => {
    const ids: number[] = [];
    for (const name of ['P1', 'P2', 'P3', 'P4', 'P5']) ids.push((await make(name))!.id);
    const [p1, p2, p3, p4, p5] = ids as [number, number, number, number, number];
    await play(p1, p2, 700, 300);
    await play(p3, p4, 600, 500);
    await play(p5, p4, 650, 450);

    const page1 = await store.leaderboard('standard', { limit: 2, offset: 0 });
    expect(page1.total).toBe(5);
    expect(page1.rows.map((x) => x.nickname)).toEqual(['P1', 'P5']);
    const page2 = await store.leaderboard('standard', { limit: 3, offset: 2 });
    expect(page2.rows.map((x) => x.nickname)).toEqual(['P3', 'P4', 'P2']);

    expect(await store.rankOf(p4, 'standard')).toBe(4);
    expect(await store.rankOf(p4, 'rapid')).toBeNull();
    expect((await store.leaderboard('rapid', { limit: 10, offset: 0 })).total).toBe(0);
  });
});

describe('SqliteStore file', () => {
  it('creates the directory and keeps data across reopen (migrations run once)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ttt-store-'));
    const path = join(dir, 'nested', 'ttt.sqlite');
    try {
      const first = openSqliteStore(path);
      await first.createAccount({ nickname: 'Alice', tokenHash: 't', password: pw('a'), now: 1 });
      first.close();
      const second = openSqliteStore(path);
      expect((await second.accountByNickname('alice'))?.nickname).toBe('Alice');
      second.close();
      // The final schema has passwords and no recovery codes or renames.
      const db = new DatabaseSync(path);
      const columns = (table: string) =>
        (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
      const cols = columns('accounts');
      // Elo: a whole-number rating, no deviation or volatility.
      expect(columns('ratings')).toEqual([
        'account_id',
        'time_control',
        'rating',
        'games',
        'wins',
        'losses',
        'updated_at',
      ]);
      db.close();
      expect(cols).toEqual([
        'id',
        'nickname',
        'nickname_key',
        'password_hash',
        'password_salt',
        'created_at',
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
