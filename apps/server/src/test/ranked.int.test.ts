import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PublicProfile, Snapshot } from '@ttt/shared';
import { createHarness, type Browser, type Harness, type TestClient } from './helpers.js';

let h: Harness;

beforeEach(async () => {
  h = await createHarness();
});

afterEach(async () => {
  await h.close();
});

async function createRanked(creator: Browser, ranked = true): Promise<string> {
  const res = await creator.emit('room:create', { token: creator.token, ranked });
  if (!res.ok) throw new Error(res.error);
  return res.roomId;
}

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

const bothLoaded = (s: Snapshot) =>
  s.players.X.profile?.registered === true && s.players.O.profile?.registered === true;

/** Joins a ranked room as two accounts and starts the game. */
async function startRanked(): Promise<{ roomId: string; x: TestClient; o: TestClient }> {
  const a = await h.account('Alice');
  const b = await h.account('Bob');
  const roomId = await createRanked(a);
  const x = await h.connect(roomId, a.token);
  const o = await h.connect(roomId, b.token);
  await x.waitFor((s) => s.phase === 'countdown' && bothLoaded(s), 'countdown');
  h.clock.advance(3000);
  await x.waitFor((s) => s.phase === 'playing', 'playing');
  return { roomId, x, o };
}

async function join(roomId: string, token: string, watch?: boolean) {
  const s = await h.rawSocket();
  return s.emitWithAck('room:join', { roomId, token, ...(watch ? { watch } : {}) });
}

describe('creating ranked and casual games', () => {
  it('is casual by default', async () => {
    const roomId = await h.createRoom();
    const x = await h.connect(roomId);
    expect(x.last()).toMatchObject({ ranked: false, rated: false });
  });

  it('creates a ranked room for an account', async () => {
    const a = await h.account('Alice');
    const roomId = await createRanked(a);
    const x = await h.connect(roomId, a.token);
    expect(x.role).toBe('p1');
    expect(x.last().ranked).toBe(true);
  });

  it('refuses a ranked room to a guest or a browser without a token', async () => {
    const guest = await h.named('Drifter');
    expect(await guest.emit('room:create', { token: guest.token, ranked: true })).toEqual({
      ok: false,
      error: 'ACCOUNT_REQUIRED',
    });
    expect(await h.call('room:create', { ranked: true })).toEqual({
      ok: false,
      error: 'ACCOUNT_REQUIRED',
    });
    // Casual is fine for a guest.
    expect(await guest.emit('room:create', { token: guest.token, ranked: false })).toMatchObject({
      ok: true,
    });
  });
});

describe('room:ranked', () => {
  it('lets the creator switch until the opponent joins, then locks', async () => {
    const a = await h.account('Alice');
    const roomId = await h.createRoom();
    const x = await h.connect(roomId, a.token);
    expect(await x.emit('room:ranked', { ranked: true })).toEqual({ ok: true });
    await x.waitFor((s) => s.ranked, 'ranked');
    expect(await x.emit('room:ranked', { ranked: false })).toEqual({ ok: true });
    await x.waitFor((s) => !s.ranked, 'casual');

    const watcher = await join(roomId, randomUUID(), true);
    expect(watcher).toMatchObject({ ok: true, role: 'spectator' });

    const o = await h.connect(roomId);
    expect(await o.emit('room:ranked', { ranked: true })).toEqual({ ok: false, error: 'LOCKED' });
    expect(await x.emit('room:ranked', { ranked: true })).toEqual({ ok: false, error: 'LOCKED' });
  });

  it('needs an account to switch to ranked', async () => {
    const guest = await h.named('Drifter');
    const roomId = await h.createRoom();
    const x = await h.connect(roomId, guest.token);
    expect(await x.emit('room:ranked', { ranked: true })).toEqual({
      ok: false,
      error: 'ACCOUNT_REQUIRED',
    });
    expect(x.last().ranked).toBe(false);
  });

  it("can't make a quick-match room ranked", async () => {
    const { x } = await h.quickMatch(randomUUID(), randomUUID(), { accounts: [false, false] });
    expect(await x.emit('room:ranked', { ranked: false })).toEqual({
      ok: false,
      error: 'LOCKED',
    });
  });
});

describe('seats in a ranked room', () => {
  it('refuses a guest or nameless seat, but lets them watch', async () => {
    const a = await h.account('Alice');
    const roomId = await createRanked(a);
    await h.connect(roomId, a.token);
    const guest = await h.named('Drifter');
    expect(await join(roomId, guest.token)).toEqual({ ok: false, error: 'ACCOUNT_REQUIRED' });
    expect(await join(roomId, randomUUID())).toEqual({ ok: false, error: 'ACCOUNT_REQUIRED' });
    expect(await join(roomId, guest.token, true)).toMatchObject({ ok: true, role: 'spectator' });

    // After creating an account the same browser takes the seat.
    await guest.emit('account:register', { token: guest.token, password: 'guest password' });
    expect(await join(roomId, guest.token)).toMatchObject({ ok: true, role: 'p2' });
  });

  it('refuses the same account from a second browser', async () => {
    const a = await h.account('Alice');
    const roomId = await createRanked(a);
    await h.connect(roomId, a.token);
    const second = await h.browser();
    await second.emit('account:login', {
      token: second.token,
      name: 'Alice',
      password: a.password,
    });
    expect(await join(roomId, second.token)).toEqual({ ok: false, error: 'SAME_ACCOUNT' });
  });

  it("doesn't start while a seated player has logged out, and starts once they log back in", async () => {
    const a = await h.account('Alice');
    const b = await h.account('Bob');
    const roomId = await createRanked(a);
    const x = await h.connect(roomId, a.token);
    await x.waitFor((s) => s.players.X.profile?.registered === true, 'creator loaded');
    await a.emit('account:logout', { token: a.token });
    await x.waitFor((s) => s.players.X.profile === null, 'logged out');

    const o = await h.connect(roomId, b.token);
    expect(o.role).toBe('p2');
    await x.waitFor((s) => s.players.O.profile?.registered === true, 'opponent loaded');
    expect(x.last().phase).toBe('waiting');

    await a.emit('account:login', { token: a.token, name: 'Alice', password: a.password });
    const cd = await x.waitFor((s) => s.phase === 'countdown', 'countdown');
    expect(cd.rated).toBe(true);
  });

  it('stops the countdown if a player logs out during it', async () => {
    const a = await h.account('Alice');
    const b = await h.account('Bob');
    const roomId = await createRanked(a);
    const x = await h.connect(roomId, a.token);
    await h.connect(roomId, b.token);
    await x.waitFor((s) => s.phase === 'countdown' && bothLoaded(s), 'countdown');
    await b.emit('account:logout', { token: b.token });
    await x.waitFor((s) => s.phase === 'waiting', 'back to waiting');
    h.clock.advance(5000);
    expect(x.last().phase).toBe('waiting');
  });
});

describe('rated private games', () => {
  it('rates a ranked link game like a quick match, rematches included', async () => {
    const { x, o } = await startRanked();
    expect(x.last()).toMatchObject({ ranked: true, rated: true, matched: false });
    await xWinsByLine(x, o);
    const s = await o.waitFor((t) => t.ratingChange !== null, 'rating change');
    expect(s.ratingChange).toEqual({
      X: { before: 500, after: 516 },
      O: { before: 500, after: 484 },
    });

    await x.emit('rematch:request', {});
    await o.emit('rematch:request', {});
    const cd = await x.waitFor((t) => t.phase === 'countdown', 'rematch countdown');
    expect(cd).toMatchObject({ ranked: true, rated: true });
    h.clock.advance(3000);
    await x.waitFor((t) => t.phase === 'playing' && t.gameNumber === 2, 'game 2');
    // Colours swapped: Bob (p2) is X now and wins.
    await xWinsByLine(o, x);
    await h.app.players.settled();
    expect((await profile('Alice')).ratings.standard).toMatchObject({ games: 2, wins: 1 });
    expect((await profile('Bob')).ratings.standard).toMatchObject({ games: 2, wins: 1 });
  });

  it("doesn't rate a ranked game in which a player never moved", async () => {
    const { x } = await startRanked();
    await x.emit('game:resign', {});
    const s = await x.waitFor((t) => t.phase === 'ended', 'ended');
    expect(s.ratingVoid).toBe(true);
    await h.app.players.settled();
    expect((await profile('Alice')).ratings.standard).toBeNull();
  });

  it('keeps a casual link game between two accounts unrated', async () => {
    const a = await h.account('Alice');
    const b = await h.account('Bob');
    const roomId = await createRanked(a, false);
    const x = await h.connect(roomId, a.token);
    const o = await h.connect(roomId, b.token);
    await x.waitFor((s) => s.phase === 'countdown' && bothLoaded(s), 'countdown');
    expect(x.last()).toMatchObject({ ranked: false, rated: false });
    h.clock.advance(3000);
    await x.waitFor((s) => s.phase === 'playing');
    await xWinsByLine(x, o);
    await h.app.players.settled();
    expect(x.last().ratingChange).toBeNull();
    expect((await profile('Alice')).ratings.standard).toBeNull();
  });
});
