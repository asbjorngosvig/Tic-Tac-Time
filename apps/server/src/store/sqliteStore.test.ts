import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GLICKO2_DEFAULT, type Glicko2Rating } from '@ttt/shared';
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

const r = (rating: number, rd = 60): Glicko2Rating => ({ rating, rd, vol: 0.06 });

async function play(winnerId: number, loserId: number, w: Glicko2Rating, l: Glicko2Rating) {
  return store.saveRatedGame({
    timeControl: 'standard',
    roomId: 'room01',
    reason: 'line',
    startedAt: 1,
    endedAt: Date.now(),
    winner: { accountId: winnerId, before: GLICKO2_DEFAULT, after: w },
    loser: { accountId: loserId, before: GLICKO2_DEFAULT, after: l },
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
    await play(a.id, b.id, r(1600), r(1400));
    await play(b.id, a.id, r(1500), r(1550));
    const ra = await store.rating(a.id, 'standard');
    expect(ra).toMatchObject({ rating: 1550, games: 2, wins: 1, losses: 1 });
    expect(await store.rating(a.id, 'bullet')).toBeNull();
    const recent = await store.recentGames(a.id, 20);
    expect(recent.map((g) => g.winnerNickname)).toEqual(['Bob', 'Alice']);
    expect(recent[0]?.loser.after.rating).toBe(1550);
    expect(await store.recentGames(a.id, 1)).toHaveLength(1);
  });

  it('ranks non-provisional players with pagination, and lists provisional ones apart', async () => {
    const ids: number[] = [];
    for (const name of ['P1', 'P2', 'P3', 'P4', 'P5']) ids.push((await make(name))!.id);
    const [p1, p2, p3, p4, p5] = ids as [number, number, number, number, number];
    await play(p1, p2, r(1700), r(1300));
    await play(p3, p4, r(1600), r(1500));
    await play(p5, p4, r(1900, 200), r(1450));

    const page1 = await store.leaderboard('standard', { maxRd: 110, limit: 2, offset: 0 });
    expect(page1.total).toBe(4);
    expect(page1.rows.map((x) => x.nickname)).toEqual(['P1', 'P3']);
    const page2 = await store.leaderboard('standard', { maxRd: 110, limit: 2, offset: 2 });
    expect(page2.rows.map((x) => x.nickname)).toEqual(['P4', 'P2']);

    expect(
      (await store.provisionalBoard('standard', { maxRd: 110, limit: 10 })).map((x) => x.nickname),
    ).toEqual(['P5']);
    expect(await store.rankOf(p4, 'standard', 110)).toBe(3);
    expect(await store.rankOf(p5, 'standard', 110)).toBeNull();
    expect((await store.leaderboard('rapid', { maxRd: 110, limit: 10, offset: 0 })).total).toBe(0);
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
      const cols = (db.prepare('PRAGMA table_info(accounts)').all() as { name: string }[]).map(
        (c) => c.name,
      );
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
