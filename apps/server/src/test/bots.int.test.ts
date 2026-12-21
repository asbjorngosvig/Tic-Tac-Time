import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type { PublicProfile, Snapshot } from '@ttt/shared';
import { MIN_THINK_MS, type BotServiceOptions } from '../bots/botService.js';
import { BOT_COUNT, BOT_MATCH_AFTER_MS, BOT_RETRY_MS } from '../bots/config.js';
import { seededRng } from '../bots/policy.js';
import { MATCH_JOIN_DEADLINE_MS } from '../matchmaker.js';
import type { RoomOptions } from '../room.js';
import { createHarness, type Harness, type QueueClient, type TestClient } from './helpers.js';

let h: Harness;

async function harness(bots: BotServiceOptions | false = {}, room: Partial<RoomOptions> = {}) {
  h = await createHarness(room, { bots: bots && { rng: seededRng(7), ...bots } });
  await h.app.bots?.ready;
  return h;
}

afterEach(async () => {
  await h.close();
});

/** Resolves true if `p` settles within `ms` of real time. */
async function settlesWithin(p: Promise<unknown>, ms = 150): Promise<boolean> {
  return Promise.race([
    p.then(() => true),
    new Promise<boolean>((r) => setTimeout(() => r(false), ms)),
  ]);
}

const bots = () => h.app.bots!.list();
const busyBots = () => bots().filter((b) => b.busy);

/** Waits in the queue past the bot threshold and joins the bot room; the game starts. */
async function botGame(q: QueueClient): Promise<{ roomId: string; me: TestClient }> {
  h.clock.advance(BOT_MATCH_AFTER_MS);
  const roomId = await q.matched;
  const me = await h.connect(roomId, q.token);
  await me.waitFor(
    (s) => s.phase === 'countdown' && s.players.O.profile !== null,
    'countdown with the bot seated',
  );
  h.clock.advance(3000);
  await me.waitFor((s) => s.phase === 'playing', 'playing');
  return { roomId, me };
}

/** Advances fake time in small steps until the server-side room state matches `pred`. */
function advanceUntil(roomId: string, pred: (s: Snapshot) => boolean, maxMs = 60_000): void {
  for (let t = 0; t < maxMs; t += 50) {
    const room = h.app.rooms.get(roomId);
    if (room && pred(room.snapshot())) return;
    h.clock.advance(50);
  }
  throw new Error('condition not reached');
}

async function profile(nickname: string): Promise<PublicProfile> {
  const res = await h.call('profile:get', { nickname });
  if (!res.ok) throw new Error(res.error);
  return res.profile;
}

describe('ladder bots', () => {
  it('creates registered bot accounts nobody can log in to', async () => {
    await harness();
    expect(bots()).toHaveLength(BOT_COUNT);
    const name = bots()[0]!.nickname;
    expect((await profile(name)).nickname).toBe(name);
    const b = await h.browser();
    expect(await b.emit('name:set', { token: b.token, name })).toMatchObject({
      ok: false,
      error: 'NAME_REGISTERED',
    });
    for (const password of ['', '!bot', 'correct horse']) {
      expect(await b.emit('account:login', { token: b.token, name, password })).toMatchObject({
        ok: false,
      });
    }
  });

  it('skips a bot name a human already registered, keeping the pool size', async () => {
    await harness(false);
    await h.account('LunaPlays');
    const store = h.app.store;
    const { BotService } = await import('../bots/botService.js');
    const svc = new BotService(store, h.app.players, h.app.rooms, h.app.matchmaker, h.clock, {
      names: ['mikkel_92', 'LunaPlays', 'tobiasR', 'Freja-K'],
      count: 3,
    });
    await svc.ready;
    expect(svc.list().map((b) => b.nickname)).toEqual(['mikkel_92', 'tobiasR', 'Freja-K']);
    expect((await store.botAccounts()).map((a) => a.nickname)).not.toContain('LunaPlays');
    svc.close();
  });

  it('matches a lone player with a bot only after 15 s in the queue', async () => {
    await harness();
    const q = await h.queue();
    await q.waitForStatus((s) => s.queued);
    h.clock.advance(BOT_MATCH_AFTER_MS - 1);
    expect(await settlesWithin(q.matched)).toBe(false);
    expect(busyBots()).toHaveLength(0);

    h.clock.advance(1);
    const roomId = await q.matched;
    expect(busyBots()).toHaveLength(1);
    expect(h.app.matchmaker.waiting).toBe(0);
    const me = await h.connect(roomId, q.token);
    expect(me.role).toBe('p1');
    // The bot is already seated: the countdown starts as soon as the player arrives.
    const s = await me.waitFor((t) => t.phase === 'countdown' && t.players.O.profile !== null);
    expect(s.matched).toBe(true);
    expect(s.players.O).toMatchObject({
      connected: true,
      profile: { name: busyBots()[0]!.nickname, registered: true, rating: 500 },
    });
    // An anonymous player (no name): casual.
    expect(s.rated).toBe(false);
  });

  it('restarts the wait when the player switches control', async () => {
    await harness();
    const q = await h.queue(randomUUID(), 'bullet');
    h.clock.advance(10_000);
    expect(
      await q.socket.emitWithAck('queue:join', { token: q.token, timeControl: 'rapid' }),
    ).toEqual({ ok: true });
    h.clock.advance(10_000);
    expect(await settlesWithin(q.matched)).toBe(false);
    h.clock.advance(5_000);
    const roomId = await q.matched;
    expect(h.app.rooms.get(roomId)?.timeControl).toBe('rapid');
  });

  it('pairs two humans with each other rather than with a bot', async () => {
    await harness();
    const a = await h.queue();
    h.clock.advance(BOT_MATCH_AFTER_MS - 1000);
    const b = await h.queue();
    expect(await a.matched).toBe(await b.matched);
    const room = h.app.rooms.get(await a.matched)!;
    expect(room.tokenOf('p1')).toBe(a.token);
    expect(room.tokenOf('p2')).toBe(b.token);
    // A's old bot timer is gone with the match.
    h.clock.advance(BOT_MATCH_AFTER_MS * 2);
    expect(busyBots()).toHaveLength(0);
  });

  it('a guest plays a casual game against the bot; the bot moves on its own clock', async () => {
    await harness();
    const guest = await h.named('Guest1');
    const q = await h.queue(guest.token, 'standard');
    const { roomId, me } = await botGame(q);
    expect(me.last().rated).toBe(false);
    expect(me.last().players.X.profile).toMatchObject({ name: 'Guest1', registered: false });

    // Play the whole game: the human (X) plays a fixed sequence of free cells; the bot answers.
    for (let i = 0; i < 400; i++) {
      const room = h.app.rooms.get(roomId)!;
      const s = room.snapshot();
      if (s.phase !== 'playing') break;
      if (s.toMove === 'X') {
        const cell = s.board.findIndex((c) => c === null);
        expect((await me.emit('game:move', { cell })).ok).toBe(true);
      } else {
        const before = s.players.O.movesMade;
        const t0 = h.clock.now();
        advanceUntil(roomId, (t) => t.players.O.movesMade > before || t.phase !== 'playing');
        // Never instant.
        expect(h.clock.now() - t0).toBeGreaterThanOrEqual(MIN_THINK_MS);
      }
    }
    const end = await me.waitFor((s) => s.phase === 'ended', 'ended');
    expect(end.result).not.toBeNull();
    // The board never says which piece is oldest: only marks.
    expect(end.board.every((c) => c === null || c === 'X' || c === 'O')).toBe(true);

    // The bot then asks for a rematch or leaves; either way it is free again within the wait.
    h.clock.advance(31_000);
    const room = h.app.rooms.get(roomId)!;
    const after = room.snapshot();
    if (after.phase === 'ended') {
      expect(after.players.O.connected).toBe(false);
      expect(busyBots()).toHaveLength(0);
    }
  });

  it('rates a game between an account and a bot', async () => {
    await harness();
    const alice = await h.account('Alice');
    const q = await h.queue(alice.token, 'bullet');
    const { roomId, me } = await botGame(q);
    expect(me.last().rated).toBe(true);
    const botName = me.last().players.O.profile!.name;

    // Alice moves, the bot answers (both moved, so it counts), then Alice resigns.
    expect((await me.emit('game:move', { cell: 4 })).ok).toBe(true);
    advanceUntil(roomId, (s) => s.players.O.movesMade === 1 || s.phase === 'ended');
    if (h.app.rooms.get(roomId)!.snapshot().phase === 'playing') {
      expect((await me.emit('game:resign', {})).ok).toBe(true);
    }
    const s = await me.waitFor((t) => t.ratingChange !== null, 'rating change');
    expect(s.result?.winner).toBe('O');
    expect(s.ratingChange).toEqual({
      X: { before: 500, after: 484 },
      O: { before: 500, after: 516 },
    });
    await h.app.players.settled();
    expect((await profile('Alice')).ratings.bullet).toMatchObject({ rating: 484, losses: 1 });
    expect((await profile(botName)).ratings.bullet).toMatchObject({ rating: 516, wins: 1 });

    // Bots are on the leaderboard like everyone else.
    const board = await h.call('leaderboard:get', { timeControl: 'bullet' });
    if (!board.ok) throw new Error(board.error);
    expect(board.entries.map((e) => e.nickname)).toEqual([botName, 'Alice']);
  });

  it('picks the free bot closest to the player rating', async () => {
    await harness({ names: ['botLow', 'botMid', 'botHigh'], count: 3 });
    const [low, mid, high] = bots();
    const now = h.clock.now();
    const alice = await h.account('Alice');
    const aliceId = (await h.app.store.accountByNickname('Alice'))!.id;
    // Give the bots and Alice ratings in rapid: 300, 700, 1100; Alice 1000.
    const save = (w: number, wb: number, wa: number, l: number) =>
      h.app.store.saveRatedGame({
        timeControl: 'rapid',
        roomId: 'r',
        reason: 'line',
        startedAt: now,
        endedAt: now,
        winner: { accountId: w, before: wb, after: wa },
        loser: { accountId: l, before: 500, after: 300 },
      });
    await save(mid!.accountId, 500, 700, low!.accountId);
    await save(high!.accountId, 500, 1100, aliceId);
    await save(aliceId, 300, 1000, low!.accountId);
    const q = await h.queue(alice.token, 'rapid');
    h.clock.advance(BOT_MATCH_AFTER_MS);
    const room = h.app.rooms.get(await q.matched)!;
    expect(room.tokenOf('p2')).toBe(high!.token);
  });

  it('never puts a bot in two games: the next player waits until it is free', async () => {
    await harness({ names: ['onlyBot'], count: 1 });
    const a = await h.queue(randomUUID(), 'bullet');
    const b = await h.queue(randomUUID(), 'rapid');
    h.clock.advance(BOT_MATCH_AFTER_MS);
    const roomA = await a.matched;
    expect(busyBots()).toHaveLength(1);
    // B keeps waiting (and is asked about again every few seconds) while the bot is busy.
    h.clock.advance(BOT_RETRY_MS * 3);
    expect(await settlesWithin(b.matched)).toBe(false);
    await b.waitForStatus((s) => s.queued);

    // A never shows up: the room is called off, the bot is free, and B gets it.
    h.clock.advance(MATCH_JOIN_DEADLINE_MS);
    expect(h.app.rooms.get(roomA)).toBeUndefined();
    h.clock.advance(BOT_RETRY_MS);
    const roomB = await b.matched;
    expect(roomB).not.toBe(roomA);
    expect(h.app.rooms.get(roomB)?.tokenOf('p2')).toBe(bots()[0]!.token);
    expect(busyBots()).toHaveLength(1);
  });

  it('leaves the bot free again after a finished game, and plays the next one', async () => {
    await harness({ names: ['onlyBot'], count: 1, rng: () => 0.99 });
    const q = await h.queue(randomUUID(), 'rapid');
    const { roomId, me } = await botGame(q);
    expect((await me.emit('game:move', { cell: 0 })).ok).toBe(true);
    advanceUntil(roomId, (s) => s.players.O.movesMade === 1);
    expect((await me.emit('game:resign', {})).ok).toBe(true);
    // rng 0.99: no rematch, so it leaves within a few seconds.
    h.clock.advance(6_000);
    expect(h.app.rooms.get(roomId)!.snapshot().players.O.connected).toBe(false);
    expect(busyBots()).toHaveLength(0);
    me.close();

    const next = await h.queue(randomUUID(), 'rapid');
    h.clock.advance(BOT_MATCH_AFTER_MS);
    expect(await next.matched).not.toBe(roomId);
  });

  it('accepts a rematch sometimes', async () => {
    await harness({ names: ['onlyBot'], count: 1, rng: () => 0.01 });
    const q = await h.queue(randomUUID(), 'rapid');
    const { roomId, me } = await botGame(q);
    expect((await me.emit('game:move', { cell: 0 })).ok).toBe(true);
    advanceUntil(roomId, (s) => s.players.O.movesMade === 1);
    expect((await me.emit('game:resign', {})).ok).toBe(true);
    advanceUntil(roomId, (s) => s.rematch.p2);
    expect((await me.emit('rematch:request', {})).ok).toBe(true);
    const s = await me.waitFor((t) => t.phase === 'countdown', 'rematch countdown');
    // Colours swap: the bot (p2) plays X now.
    expect(s.players.X.seat).toBe('p2');
    h.clock.advance(3000);
    advanceUntil(roomId, (t) => t.gameNumber === 2 && t.players.X.movesMade === 1);
  });

  it('is flagged by the server clock when it thinks too long', async () => {
    // A 200 ms clock is shorter than any bot think (MIN_THINK_MS).
    await harness({ names: ['onlyBot'], count: 1 }, { initialClockMs: 200 });
    const q = await h.queue(randomUUID(), 'standard');
    const { roomId, me } = await botGame(q);
    expect((await me.emit('game:move', { cell: 4 })).ok).toBe(true);
    h.clock.advance(200);
    const end = await me.waitFor((s) => s.phase === 'ended', 'ended');
    expect(end.result).toMatchObject({ winner: 'X', reason: 'timeout' });
    expect(end.players.O.movesMade).toBe(0);
    // Its pending move does nothing once the game is over.
    h.clock.advance(5_000);
    expect(h.app.rooms.get(roomId)!.snapshot().players.O.movesMade).toBe(0);
  });

  it('with TTT_BOTS=0 nobody gets a bot', async () => {
    await harness(false);
    expect(h.app.bots).toBeNull();
    const q = await h.queue();
    h.clock.advance(BOT_MATCH_AFTER_MS * 4);
    expect(await settlesWithin(q.matched)).toBe(false);
    await q.waitForStatus((s) => s.queued);
    expect(h.app.matchmaker.waiting).toBe(1);
  });

  it('frees its bot and timers when the server closes mid-game', async () => {
    await harness({ names: ['onlyBot'], count: 1 });
    const q = await h.queue(randomUUID(), 'standard');
    await botGame(q);
    expect(busyBots()).toHaveLength(1);
    h.app.rooms.close();
    expect(busyBots()).toHaveLength(0);
  });
});
