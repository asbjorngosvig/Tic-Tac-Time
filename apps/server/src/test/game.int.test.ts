import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { io as ioClient } from 'socket.io-client';
import { createHarness, type Harness, type TestClient } from './helpers.js';

let h: Harness;

beforeEach(async () => {
  h = await createHarness();
});

afterEach(async () => {
  await h.close();
});

/** Plays a move after `thinkMs` of (fake) time and waits for both clients to see it. */
async function move(player: TestClient, others: TestClient[], cell: number, thinkMs = 500) {
  h.clock.advance(thinkMs);
  const seq = player.last().seq;
  const res = await player.emit('game:move', { cell });
  if (res.ok) {
    await Promise.all([player, ...others].map((c) => c.waitFor((s) => s.seq > seq, 'move')));
  }
  return res;
}

describe('room setup', () => {
  it('assigns two players, then spectators, and counts down before starting', async () => {
    const roomId = await h.createRoom();
    const a = await h.connect(roomId);
    expect(a.role).toBe('p1');
    expect(a.last().phase).toBe('waiting');
    const b = await h.connect(roomId);
    expect(b.role).toBe('p2');
    const c = await h.connect(roomId);
    expect(c.role).toBe('spectator');

    const s = await c.waitFor((x) => x.phase === 'countdown');
    expect(s.countdownEndsAt).toBe(h.clock.now() + 3000);
    h.clock.advance(2999);
    expect(h.app.rooms.get(roomId)?.snapshot().phase).toBe('countdown');
    h.clock.advance(1);
    const playing = await c.waitFor((x) => x.phase === 'playing');
    expect(playing.toMove).toBe('X');
    expect(playing.players.X.seat).toBe('p1');
  });

  it('lets a watch-only join spectate without taking a free seat', async () => {
    const roomId = await h.createRoom();
    const a = await h.connect(roomId);
    const watcher = await h.rawSocket();
    const token = randomUUID();
    const watched = await watcher.emitWithAck('room:join', { roomId, token, watch: true });
    expect(watched.ok && watched.role).toBe('spectator');
    expect(h.app.rooms.get(roomId)?.holdsSeat(token)).toBe(false);
    expect(a.last().phase).toBe('waiting');

    // Joining normally afterwards takes the free seat.
    const seated = await watcher.emitWithAck('room:join', { roomId, token });
    expect(seated.ok && seated.role).toBe('p2');
    // A watch-only join still takes back a seat the token already holds.
    const again = await watcher.emitWithAck('room:join', { roomId, token, watch: true });
    expect(again.ok && again.role).toBe('p2');
    watcher.disconnect();
  });

  it('rejects joining an unknown room', async () => {
    const roomId = await h.createRoom();
    expect(roomId).toMatch(/^[\w-]{8}$/);
    await expect(h.connect('doesNotExist')).rejects.toThrow('ROOM_NOT_FOUND');
  });
});

describe('full game', () => {
  it('plays to a three-in-a-row win and broadcasts the result', async () => {
    const { x, o } = await h.startGame();
    const spectator = await h.connect(x.last().roomId);
    const all = [x, o, spectator];

    await move(x, all, 0, 1000);
    expect(x.last().players.X.remainingMs).toBe(10_000 - 1000 + 2000);
    expect(x.last().toMove).toBe('O');
    await move(o, all, 3);
    await move(x, all, 1);
    await move(o, all, 4);
    await move(x, all, 2);

    for (const c of all) {
      const s = c.last();
      expect(s.phase).toBe('ended');
      expect(s.result).toEqual({ winner: 'X', reason: 'line', line: [0, 1, 2] });
      expect(s.board.slice(0, 3)).toEqual(['X', 'X', 'X']);
    }
    // Placement order is never exposed to clients.
    expect(JSON.stringify(x.last())).not.toContain('pieces');
  });

  it('supports a rematch with colours swapped', async () => {
    const { x, o } = await h.startGame();
    await x.emit('game:resign', {});
    await o.waitFor((s) => s.phase === 'ended');
    expect(o.last().result).toEqual({ winner: 'O', reason: 'resign' });

    expect(await x.emit('rematch:request', {})).toEqual({ ok: true });
    await o.waitFor((s) => s.rematch.p1);
    expect(o.last().phase).toBe('ended');
    await o.emit('rematch:request', {});
    await o.waitFor((s) => s.phase === 'countdown');
    h.clock.advance(3000);
    const s = await o.waitFor((s) => s.phase === 'playing' && s.gameNumber === 2);
    expect(s.players.X.seat).toBe('p2');
    expect(s.board.every((c) => c === null)).toBe(true);
  });
});

describe('illegal moves', () => {
  it('rejects out-of-turn, occupied, spectator, post-game and malformed moves', async () => {
    const { x, o } = await h.startGame();
    const spectator = await h.connect(x.last().roomId);

    expect(await o.emit('game:move', { cell: 4 })).toEqual({ ok: false, error: 'NOT_YOUR_TURN' });
    expect(await spectator.emit('game:move', { cell: 4 })).toEqual({
      ok: false,
      error: 'NOT_A_PLAYER',
    });

    await move(x, [o], 4);
    expect(await o.emit('game:move', { cell: 4 })).toEqual({ ok: false, error: 'OCCUPIED' });

    for (const bad of [
      { cell: 9 },
      { cell: '1' },
      { cell: 1.5 },
      null,
      'x',
      { cell: 1, extra: 1 },
    ]) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect(await o.emit('game:move', bad as any)).toEqual({
        ok: false,
        error: 'INVALID_PAYLOAD',
      });
    }
    // A message with no ack callback is ignored without crashing the server.
    (o.socket as unknown as { emit: (e: string, p: unknown) => void }).emit('game:move', {
      cell: 0,
    });

    expect(o.last().board[4]).toBe('X');
    expect(o.last().toMove).toBe('O');

    await o.emit('game:resign', {});
    await x.waitFor((s) => s.phase === 'ended');
    expect(await x.emit('game:move', { cell: 0 })).toEqual({ ok: false, error: 'GAME_OVER' });
  });

  it('rejects moves before joining a room', async () => {
    const s = ioClient(h.url, { transports: ['websocket'], forceNew: true, reconnection: false });
    await new Promise((r) => s.once('connect', () => r(null)));
    expect(await s.emitWithAck('game:move', { cell: 0 })).toEqual({
      ok: false,
      error: 'NOT_IN_ROOM',
    });
    s.disconnect();
  });
});

describe('timeout', () => {
  it('ends the game when the player to move runs out of time, without any message', async () => {
    const { x, o } = await h.startGame();
    await move(x, [o], 4, 1000); // X: 11 s left. O: 10 s and running.
    h.clock.advance(9999);
    expect(h.app.rooms.get(x.last().roomId)?.snapshot().phase).toBe('playing');
    h.clock.advance(1);
    const s = await x.waitFor((s) => s.phase === 'ended');
    expect(s.result).toEqual({ winner: 'X', reason: 'timeout' });
    expect(s.players.O.remainingMs).toBe(0);
    expect(s.players.X.remainingMs).toBe(11_000);
  });

  it('rejects moves after the flag', async () => {
    const { x, o } = await h.startGame();
    h.clock.advance(10_000);
    expect(await x.emit('game:move', { cell: 0 })).toEqual({ ok: false, error: 'GAME_OVER' });
    expect((await o.waitFor((s) => s.phase === 'ended')).result?.reason).toBe('timeout');
  });
});

describe('reconnection', () => {
  it('rejoins the same seat with the same token while the clock keeps running', async () => {
    const { roomId, x, o } = await h.startGame();
    x.close();
    await o.waitFor((s) => !s.players.X.connected, 'X disconnected');

    h.clock.advance(4000);
    const back = await h.connect(roomId, x.token);
    expect(back.role).toBe('p1');
    const s = await back.waitFor((s) => s.players.X.connected);
    expect(s.phase).toBe('playing');
    // X's clock ran during the absence: 10 s − 4 s.
    expect(s.players.X.remainingMs - (s.serverNow - (s.turnStartedAt ?? 0))).toBe(6000);

    expect(await back.emit('game:move', { cell: 4 })).toEqual({ ok: true });
    await o.waitFor((s) => s.board[4] === 'X');
  });

  it('forfeits a player who stays away for 30 s', async () => {
    // With 10 s clocks the absent player usually flags first; use long clocks to reach 30 s.
    await h.close();
    h = await createHarness({ initialClockMs: 60_000 });
    const { x, o } = await h.startGame();
    await move(x, [o], 4, 100); // O to move, then X disconnects
    x.close();
    await o.waitFor((s) => !s.players.X.connected);
    h.clock.advance(5000); // O thinks
    await move(o, [], 0, 0);
    h.clock.advance(24_999);
    expect(o.last().phase).toBe('playing');
    h.clock.advance(1);
    const s = await o.waitFor((s) => s.phase === 'ended');
    expect(s.result).toEqual({ winner: 'O', reason: 'abandon' });
  });
});

describe('presence', () => {
  // Long clocks, so only the 30 s forfeit can end the game.
  beforeEach(async () => {
    await h.close();
    h = await createHarness({ initialClockMs: 120_000 });
  });

  it("doesn't forfeit a player who is back on the site on another page", async () => {
    const { x, o } = await h.startGame();
    x.close();
    await o.waitFor((s) => s.players.X.disconnectedAt !== null, 'forfeit countdown');
    h.clock.advance(5000);
    // Back on the front page: the client asks about its live game (any event with the token).
    const front = await h.browser(x.token);
    expect(await front.emit('game:live', { token: x.token })).toEqual({
      ok: true,
      roomId: o.last().roomId,
    });
    const s = await o.waitFor((s) => s.players.X.disconnectedAt === null, 'countdown stopped');
    expect(s.players.X.connected).toBe(false); // not looking at the game
    h.clock.advance(60_000);
    expect(o.last().phase).toBe('playing');

    // Gone from the site entirely: the countdown starts again.
    front.close();
    await o.waitFor((s) => s.players.X.disconnectedAt !== null, 'countdown again');
    h.clock.advance(30_000);
    expect(await o.waitFor((s) => s.phase === 'ended')).toMatchObject({
      result: { winner: 'O', reason: 'abandon' },
    });
  });

  it("doesn't forfeit a player who goes to watch another game", async () => {
    const { x, o } = await h.startGame();
    const other = await h.createRoom();
    expect(await x.emit('room:join', { roomId: other, token: x.token, watch: true })).toMatchObject(
      { ok: true, role: 'spectator' },
    );
    const s = await o.waitFor((s) => !s.players.X.connected, 'X left the room');
    expect(s.players.X.disconnectedAt).toBeNull();
    h.clock.advance(60_000);
    expect(o.last().phase).toBe('playing');
  });
});

describe('room cleanup', () => {
  it('deletes a finished room after both players leave', async () => {
    const { roomId, x, o } = await h.startGame();
    await x.emit('game:resign', {});
    await o.waitFor((s) => s.phase === 'ended');
    x.close();
    o.close();
    await new Promise((r) => setTimeout(r, 50));
    h.clock.advance(90_000);
    expect(h.app.rooms.get(roomId)).toBeUndefined();
  });

  it('deletes an untouched room after the inactivity window', async () => {
    const roomId = await h.createRoom();
    h.clock.advance(60_000);
    expect(h.app.rooms.get(roomId)).toBeDefined();
    h.clock.advance(10 * 60_000);
    expect(h.app.rooms.get(roomId)).toBeUndefined();
  });
});
