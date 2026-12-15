import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  GLICKO2_DEFAULT,
  type LeaderboardPage,
  type PublicProfile,
  type Snapshot,
} from '@ttt/shared';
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
        X: { profile: { name: 'Alice', registered: true, rating: 1500, provisional: true } },
        O: { profile: { name: 'Bob', registered: true, rating: 1500, provisional: true } },
      },
    });

    await xWinsByLine(x, o);
    const s = await o.waitFor(recorded, 'rating change');
    const change = s.ratingChange!;
    expect(change.X.before).toBe(1500);
    expect(change.X.after).toBeGreaterThan(1500);
    expect(change.O.after).toBeLessThan(1500);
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
        ratingBefore: 1500,
        ratingAfter: change.X.after,
      }),
    ]);
    const bob = await profile('bob');
    expect(bob.ratings.bullet).toMatchObject({ games: 1, wins: 0, losses: 1 });
    expect(bob.recent[0]).toMatchObject({ opponent: 'Alice', result: 'loss' });
  });

  it('rates resignations, timeouts and rematches in a matched room', async () => {
    const a = await h.account('Alice');
    const b = await h.account('Bob');
    const { x, o } = await h.quickMatch(a.token, b.token);
    // Game 1: Alice (X) resigns.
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
    h.clock.advance(10_000);
    const end = await x.waitFor((s) => s.gameNumber === 2 && recorded(s), 'game 2 recorded');
    expect(end.result).toMatchObject({ winner: 'O', reason: 'timeout' });

    const alice = await profile('Alice');
    expect(alice.ratings.standard).toMatchObject({ games: 2, wins: 1, losses: 1 });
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
    o.close();
    await x.waitFor((s) => !s.players.O.connected);
    h.clock.advance(5000);
    const end = await x.waitFor(recorded, 'recorded');
    expect(end.result).toMatchObject({ winner: 'X', reason: 'abandon' });
    expect((await profile('Bob')).recent[0]).toMatchObject({ result: 'loss', reason: 'abandon' });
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
        X: { profile: { name: 'Alice', registered: true, rating: 1500 } },
        O: { profile: { name: 'Drifter', registered: false, rating: null, provisional: false } },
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
  async function seed(nickname: string, rating: number, rd: number): Promise<string> {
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
      winner: { accountId, before: GLICKO2_DEFAULT, after: { rating, rd, vol: 0.06 } },
      loser: { accountId: opp, before: GLICKO2_DEFAULT, after: GLICKO2_DEFAULT },
    });
    return token;
  }

  async function board(payload: Record<string, unknown>): Promise<LeaderboardPage> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await h.call('leaderboard:get', { timeControl: 'standard', ...payload } as any);
    if (!res.ok) throw new Error(res.error);
    return res;
  }

  it('ranks established players by rating, paginates, lists provisional ones apart', async () => {
    await seed('Mid', 1600, 80);
    const low = await seed('Low', 1400, 70);
    await seed('Top', 1800, 90);
    await seed('Fresh', 1900, 200); // provisional: not ranked
    const first = await board({ limit: 2 });
    expect(first.total).toBe(3);
    expect(first.entries.map((e) => [e.rank, e.nickname])).toEqual([
      [1, 'Top'],
      [2, 'Mid'],
    ]);
    // The seeding opponents (1500, RD 350) are provisional too, below Fresh.
    const prov = first.provisional.map((e) => e.nickname);
    expect(prov[0]).toBe('Fresh');
    expect(prov.slice(1).sort()).toEqual(['Fresh_opp', 'Low_opp', 'Mid_opp', 'Top_opp']);
    expect(first.provisional.every((e) => e.rank === null && e.provisional)).toBe(true);
    expect(first.me).toBeNull();

    const second = await board({ limit: 2, offset: 2, token: low });
    expect(second.entries.map((e) => [e.rank, e.nickname])).toEqual([[3, 'Low']]);
    expect(second.provisional).toEqual([]);
    expect(second.me).toMatchObject({ rank: 3, nickname: 'Low', rating: 1400 });

    const rapid = await board({ timeControl: 'rapid', token: low });
    expect(rapid).toMatchObject({ total: 0, entries: [], provisional: [], me: null });
  });

  it("gives a provisional player's own entry no rank", async () => {
    const fresh = await seed('Fresh', 1900, 200);
    expect((await board({ token: fresh })).me).toMatchObject({
      nickname: 'Fresh',
      rank: null,
      provisional: true,
    });
  });
});
