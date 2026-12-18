import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ELO_START, type LeaderboardPage, type PublicProfile, type Snapshot } from '@ttt/shared';
import { createHarness, type Harness, type TestClient } from './helpers.js';

let h: Harness;

beforeEach(async () => {
  h = await createHarness();
});

afterEach(async () => {
  await h.close();
});

/** X wins with the top row: X 0, O 3, X 1, O 4, X 2. */
async function xWinsByLine(x: TestClient, o: TestClient): Promise<void> {
  for (const [p, cell] of [
    [x, 0],
    [o, 3],
    [x, 1],
    [o, 4],
    [x, 2],
  ] as const) {
    const res = await p.emit('game:move', { cell });
    if (!res.ok) throw new Error(`move ${cell}: ${res.error}`);
  }
  await x.waitFor((s) => s.phase === 'ended', 'ended');
}

async function profile(nickname: string): Promise<PublicProfile> {
  const res = await h.call('profile:get', { nickname });
  if (!res.ok) throw new Error(res.error);
  return res.profile;
}

const recorded = (s: Snapshot) => s.ratingChange !== null;

describe('rated games', () => {
  it('rates a quick-match game between two accounts, in that control only', async () => {
    const a = await h.account('Alice');
    const b = await h.account('Bob');
    const { x, o } = await h.quickMatch(a.token, b.token, { timeControl: 'bullet' });
    expect(x.last()).toMatchObject({
      rated: true,
      players: {
        X: { profile: { name: 'Alice', registered: true, rating: 500 } },
        O: { profile: { name: 'Bob', registered: true, rating: 500 } },
      },
    });

    await xWinsByLine(x, o);
    const s = await o.waitFor(recorded, 'rating change');
    const change = s.ratingChange!;
    // Equal ratings: ±16 (Elo, K = 32).
    expect(change).toEqual({ X: { before: 500, after: 516 }, O: { before: 500, after: 484 } });
    // The faces show the new ratings.
    const after = await x.waitFor((t) => t.players.X.profile?.rating === change.X.after);
    expect(after.players.O.profile?.rating).toBe(change.O.after);

    const alice = await profile('Alice');
    expect(alice.ratings.bullet).toMatchObject({ rating: change.X.after, games: 1, wins: 1 });
    expect(alice.ratings.standard).toBeNull();
    expect(alice.ratings.rapid).toBeNull();
    expect(alice.recent).toEqual([
      expect.objectContaining({
        opponent: 'Bob',
        result: 'win',
        reason: 'line',
        timeControl: 'bullet',
        ratingBefore: 500,
        ratingAfter: 516,
      }),
    ]);
    const bob = await profile('bob');
    expect(bob.ratings.bullet).toMatchObject({ rating: 484, games: 1, wins: 0, losses: 1 });
    expect(bob.recent[0]).toMatchObject({ opponent: 'Alice', result: 'loss' });
  });

  it('rates resignations, timeouts and rematches in a matched room', async () => {
    const a = await h.account('Alice');
    const b = await h.account('Bob');
    const { x, o } = await h.quickMatch(a.token, b.token);
    // Game 1: one move each (a game with a player who never moved isn't rated), Alice resigns.
    await x.emit('game:move', { cell: 0 });
    await o.emit('game:move', { cell: 3 });
    await x.emit('game:resign', {});
    await x.waitFor(recorded, 'game 1 recorded');

    // Game 2: colours swap, Bob plays X and runs out of time.
    await x.emit('rematch:request', {});
    await o.emit('rematch:request', {});
    await x.waitFor((s) => s.phase === 'countdown' && s.rated, 'rated rematch countdown');
    h.clock.advance(3000);
    const g2 = await x.waitFor((s) => s.phase === 'playing' && s.gameNumber === 2);
    expect(g2.ratingChange).toBeNull();
    expect(g2.players.X.profile?.name).toBe('Bob');
    // Bob (X) and Alice (O) move at once; Bob then uses up his 10 s + 2 s.
    await o.emit('game:move', { cell: 0 });
    await x.emit('game:move', { cell: 3 });
    h.clock.advance(12_000);
    const end = await x.waitFor((s) => s.gameNumber === 2 && recorded(s), 'game 2 recorded');
    expect(end.result).toMatchObject({ winner: 'O', reason: 'timeout' });

    const alice = await profile('Alice');
    // Lost at 500 vs 500 (484), then beat Bob at 516: 32 · (1 − E(484, 516)) = 17.47 → 17.
    expect(alice.ratings.standard).toMatchObject({ rating: 501, games: 2, wins: 1, losses: 1 });
    expect(alice.recent.map((g) => [g.result, g.reason])).toEqual([
      ['win', 'timeout'],
      ['loss', 'resign'],
    ]);
  });

  it('rates a forfeit by abandonment', async () => {
    // Forfeit before X's own clock (10 s) runs out.
    await h.close();
    h = await createHarness({ forfeitMs: 5000 });
    const a = await h.account('Alice');
    const b = await h.account('Bob');
    const { x, o } = await h.quickMatch(a.token, b.token);
    await x.emit('game:move', { cell: 0 });
    await o.emit('game:move', { cell: 3 });
    // Bob leaves the site entirely (his account browser too).
    o.close();
    b.close();
    await x.waitFor((s) => !s.players.O.connected && s.players.O.disconnectedAt !== null);
    h.clock.advance(5000);
    const end = await x.waitFor(recorded, 'recorded');
    expect(end.result).toMatchObject({ winner: 'X', reason: 'abandon' });
    expect((await profile('Bob')).recent[0]).toMatchObject({ result: 'loss', reason: 'abandon' });
  });

  it("doesn't rate a game in which a player never moved", async () => {
    const a = await h.account('Alice');
    const b = await h.account('Bob');
    const { x, o } = await h.quickMatch(a.token, b.token, { timeControl: 'bullet' });
    // Bob (O) never moves: X moves, then O's 5 s run out.
    await x.emit('game:move', { cell: 4 });
    h.clock.advance(5000);
    const end = await o.waitFor((s) => s.phase === 'ended', 'ended');
    expect(end).toMatchObject({
      result: { winner: 'X', reason: 'timeout' },
      rated: true,
      ratingVoid: true,
      ratingChange: null,
    });
    await h.app.players.settled();
    expect((await profile('Alice')).ratings.bullet).toBeNull();
    expect((await profile('Bob')).recent).toEqual([]);

    // Each game is decided on its own: Alice resigns the rematch before anyone moves.
    await x.emit('rematch:request', {});
    await o.emit('rematch:request', {});
    h.clock.advance(3000);
    const g2 = await x.waitFor((s) => s.phase === 'playing' && s.gameNumber === 2);
    expect(g2.ratingVoid).toBe(false);
    await x.emit('game:resign', {});
    expect(await x.waitFor((s) => s.gameNumber === 2 && s.phase === 'ended')).toMatchObject({
      ratingVoid: true,
    });
    await h.app.players.settled();
    expect((await profile('Alice')).ratings.bullet).toBeNull();
  });

  it('keeps link games casual, even between two accounts', async () => {
    const a = await h.account('Alice');
    const b = await h.account('Bob');
    const roomId = await h.createRoom();
    const x = await h.connect(roomId, a.token);
    const o = await h.connect(roomId, b.token);
    await x.waitFor((s) => s.players.X.profile !== null && s.players.O.profile !== null);
    expect(x.last().rated).toBe(false);
    h.clock.advance(3000);
    await x.waitFor((s) => s.phase === 'playing');
    await xWinsByLine(x, o);
    await h.app.players.settled();
    expect(x.last().ratingChange).toBeNull();
    expect((await profile('Alice')).ratings.standard).toBeNull();
    expect((await profile('Alice')).recent).toEqual([]);
  });

  it('leaves a quick match unrated for both when one player is anonymous', async () => {
    const a = await h.account('Alice');
    const { x, o } = await h.quickMatch(a.token, randomUUID(), { accounts: [true, false] });
    expect(x.last()).toMatchObject({
      rated: false,
      players: { X: { profile: { name: 'Alice' } }, O: { profile: null } },
    });
    await xWinsByLine(x, o);
    await h.app.players.settled();
    expect(x.last().ratingChange).toBeNull();
    expect((await profile('Alice')).ratings.standard).toBeNull();
  });

  it('leaves a quick match unrated when one player has only picked a name', async () => {
    const a = await h.account('Alice');
    const guest = await h.named('Drifter');
    const { x, o } = await h.quickMatch(a.token, guest.token);
    expect(x.last()).toMatchObject({
      rated: false,
      players: {
        X: { profile: { name: 'Alice', registered: true, rating: 500 } },
        O: { profile: { name: 'Drifter', registered: false, rating: null } },
      },
    });
    await xWinsByLine(x, o);
    await h.app.players.settled();
    expect(x.last().ratingChange).toBeNull();
    expect((await profile('Alice')).ratings.standard).toBeNull();
  });

  it('shows a name change on the clock face, and a later rematch is rated once both register', async () => {
    const a = await h.account('Alice');
    const guest = await h.named('Drifter');
    const { x, o } = await h.quickMatch(a.token, guest.token);
    await x.emit('game:resign', {});
    await guest.emit('account:register', { token: guest.token, password: 'guest password' });
    await x.waitFor((s) => s.players.O.profile?.registered === true, 'registered on face');
    expect(x.last().ratingChange).toBeNull();
    await x.emit('rematch:request', {});
    await o.emit('rematch:request', {});
    const cd = await x.waitFor((s) => s.phase === 'countdown');
    expect(cd.rated).toBe(true);
  });

  it("doesn't rate one account playing itself from two devices", async () => {
    const a = await h.account('Alice');
    const second = randomUUID();
    const other = await h.browser(second);
    await other.emit('account:login', { token: second, name: 'Alice', password: a.password });
    const { x, o } = await h.quickMatch(a.token, second);
    expect(x.last().rated).toBe(false);
    await xWinsByLine(x, o);
    await h.app.players.settled();
    expect((await profile('Alice')).ratings.standard).toBeNull();
  });
});

describe('leaderboards', () => {
  async function seed(nickname: string, rating: number): Promise<string> {
    const { token } = await h.account(nickname);
    const accountId = (await h.app.players.identify(token, 'standard'))!.accountId as number;
    const dummy = await h.account(`${nickname}_opp`);
    const opp = (await h.app.players.identify(dummy.token, 'standard'))!.accountId as number;
    await h.app.store.saveRatedGame({
      timeControl: 'standard',
      roomId: 'seed01',
      reason: 'line',
      startedAt: 0,
      endedAt: 1,
      winner: { accountId, before: ELO_START, after: rating },
      loser: { accountId: opp, before: ELO_START, after: 100 },
    });
    return token;
  }

  async function board(payload: Record<string, unknown>): Promise<LeaderboardPage> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await h.call('leaderboard:get', { timeControl: 'standard', ...payload } as any);
    if (!res.ok) throw new Error(res.error);
    return res;
  }

  it('ranks every player with a rated game by Elo, paginates, and finds your own row', async () => {
    await seed('Mid', 600);
    const low = await seed('Low', 520);
    await seed('Top', 700);
    const first = await board({ limit: 2 });
    // Three seeded players and their three opponents (all at the floor, 100).
    expect(first.total).toBe(6);
    expect(first.entries.map((e) => [e.rank, e.nickname, e.rating])).toEqual([
      [1, 'Top', 700],
      [2, 'Mid', 600],
    ]);
    expect(first.me).toBeNull();
    expect(first).not.toHaveProperty('provisional');

    const second = await board({ limit: 2, offset: 2, token: low });
    expect(second.entries.map((e) => e.rank)).toEqual([3, 4]);
    expect(second.entries[0]).toMatchObject({ nickname: 'Low', rating: 520 });
    expect(second.me).toMatchObject({ rank: 3, nickname: 'Low', rating: 520 });

    const rapid = await board({ timeControl: 'rapid', token: low });
    expect(rapid).toMatchObject({ total: 0, entries: [], me: null });
  });

  it('leaves registered players without rated games off the board', async () => {
    const { token } = await h.account('Newbie');
    expect(await board({ token })).toMatchObject({ total: 0, entries: [], me: null });
  });
});
