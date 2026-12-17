import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MATCH_JOIN_DEADLINE_MS, MATCH_REJOIN_GRACE_MS, MATCH_RECHECK_MS } from '../matchmaker.js';
import { createHarness, type Harness } from './helpers.js';

let h: Harness;

beforeEach(async () => {
  h = await createHarness();
});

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

describe('quick match', () => {
  it('pairs two queued players into one room where the game starts', async () => {
    const a = await h.queue();
    await a.waitForStatus((s) => s.queued && s.waiting === 1);
    const b = await h.queue();
    const [roomA, roomB] = await Promise.all([a.matched, b.matched]);
    expect(roomA).toBe(roomB);
    expect(h.app.matchmaker.waiting).toBe(0);

    // The matched players join through the normal room flow with their own tokens.
    const pa = await h.connect(roomA, a.token);
    const pb = await h.connect(roomA, b.token);
    expect(pa.role).toBe('p1');
    expect(pb.role).toBe('p2');
    await pa.waitFor((s) => s.phase === 'countdown', 'countdown');
    h.clock.advance(3000);
    await pb.waitFor((s) => s.phase === 'playing', 'playing');

    // A third person with the link only gets to watch.
    const c = await h.connect(roomA);
    expect(c.role).toBe('spectator');
  });

  it('with three players, matches two and keeps the third waiting', async () => {
    const a = await h.queue();
    const b = await h.queue();
    const c = await h.queue();
    expect(await a.matched).toBe(await b.matched);
    expect(await settlesWithin(c.matched)).toBe(false);
    await c.waitForStatus((s) => s.queued && s.waiting === 1);
    expect(h.app.matchmaker.waiting).toBe(1);
  });

  it('removes a player on queue:leave', async () => {
    const a = await h.queue();
    expect(await a.socket.emitWithAck('queue:leave', {})).toEqual({ ok: true });
    await a.waitForStatus((s) => !s.queued);
    expect(h.app.matchmaker.waiting).toBe(0);
    const b = await h.queue();
    expect(await settlesWithin(Promise.race([a.matched, b.matched]))).toBe(false);
  });

  it('removes a player on disconnect', async () => {
    const a = await h.queue();
    a.close();
    await expect.poll(() => h.app.matchmaker.waiting).toBe(0);
    const b = await h.queue();
    expect(await settlesWithin(b.matched)).toBe(false);
  });

  it('removes a player who joins a room', async () => {
    const a = await h.queue();
    const roomId = await h.createRoom();
    const res = await a.socket.emitWithAck('room:join', { roomId, token: a.token });
    expect(res.ok).toBe(true);
    expect(h.app.matchmaker.waiting).toBe(0);
  });

  it('does not match a token with itself, but notifies all of its sockets', async () => {
    const token = randomUUID();
    const tab1 = await h.queue(token);
    const tab2 = await h.queue(token);
    expect(await settlesWithin(tab1.matched)).toBe(false);
    expect(h.app.matchmaker.waiting).toBe(1);

    // Closing one tab keeps the player queued through the other.
    tab1.close();
    await expect.poll(() => h.app.matchmaker.members().length).toBe(1);
    expect(h.app.matchmaker.waiting).toBe(1);

    const other = await h.queue();
    expect(await tab2.matched).toBe(await other.matched);
  });

  it('calls off the room if a matched player never connects, telling whoever came', async () => {
    const a = await h.queue();
    const b = await h.queue();
    const roomId = await a.matched;
    await b.matched;
    b.close(); // B never opens the game
    const pa = await h.connect(roomId, a.token);
    const noShow = new Promise<string>((r) =>
      pa.socket.once('queue:noshow', ({ roomId: id }) => r(id)),
    );
    h.clock.advance(MATCH_JOIN_DEADLINE_MS);
    expect(await noShow).toBe(roomId);
    expect(h.app.rooms.get(roomId)).toBeUndefined();

    // A latecomer finds nothing; A can queue again and gets a fresh match.
    await expect(h.connect(roomId, b.token)).rejects.toThrow('ROOM_NOT_FOUND');
    expect(await pa.socket.emitWithAck('queue:join', { token: a.token })).toEqual({ ok: true });
    const c = await h.queue();
    expect(await c.matched).not.toBe(roomId);
  });

  it('keeps watching a room still counting down at the deadline, and calls it off if a player stays away', async () => {
    const a = await h.queue();
    const b = await h.queue();
    const roomId = await a.matched;
    await b.matched;
    // Both turn up just before the deadline, so the room is counting down when it passes.
    h.clock.advance(MATCH_JOIN_DEADLINE_MS - 100);
    const pa = await h.connect(roomId, a.token);
    const pb = await h.connect(roomId, b.token);
    await pa.waitFor((s) => s.phase === 'countdown', 'countdown');
    const noShow = new Promise<string>((r) =>
      pa.socket.once('queue:noshow', ({ roomId: id }) => r(id)),
    );
    h.clock.advance(100);
    expect(h.app.rooms.get(roomId)).toBeDefined();

    // B drops out mid-countdown and doesn't come back: called off once the grace period is over.
    pb.close();
    await pa.waitFor((s) => s.phase === 'waiting', 'waiting');
    h.clock.advance(MATCH_REJOIN_GRACE_MS);
    expect(h.app.rooms.get(roomId)).toBeDefined();
    h.clock.advance(MATCH_RECHECK_MS);
    expect(await noShow).toBe(roomId);
    expect(h.app.rooms.get(roomId)).toBeUndefined();
  });

  it('lets a player who refreshes during a post-deadline countdown come back and play', async () => {
    const a = await h.queue();
    const b = await h.queue();
    const roomId = await a.matched;
    await b.matched;
    h.clock.advance(MATCH_JOIN_DEADLINE_MS - 100);
    const pa = await h.connect(roomId, a.token);
    const pb = await h.connect(roomId, b.token);
    await pa.waitFor((s) => s.phase === 'countdown', 'countdown');
    let noShow = false;
    pa.socket.once('queue:noshow', () => (noShow = true));
    h.clock.advance(100); // the deadline passes during the countdown

    // B refreshes: disconnects, and is back 2 s later.
    pb.close();
    await pa.waitFor((s) => s.phase === 'waiting', 'waiting');
    h.clock.advance(2000);
    expect(h.app.rooms.get(roomId)).toBeDefined();
    const pb2 = await h.connect(roomId, b.token);
    expect(pb2.role).toBe('p2');
    await pa.waitFor((s) => s.phase === 'countdown', 'countdown again');
    h.clock.advance(3000);
    await pb2.waitFor((s) => s.phase === 'playing', 'playing');
    h.clock.advance(MATCH_RECHECK_MS * 3); // re-checks pass (under the 10 s clock)
    await pa.emit('time:ping', { t0: 0 }); // a round trip, so a stray noshow would have arrived
    expect(noShow).toBe(false);
    expect(h.app.rooms.get(roomId)?.snapshot().phase).toBe('playing');
  });

  it('leaves a room alone once its game is playing, even if it started after the deadline', async () => {
    const a = await h.queue();
    const b = await h.queue();
    const roomId = await a.matched;
    await b.matched;
    h.clock.advance(MATCH_JOIN_DEADLINE_MS - 100);
    const pa = await h.connect(roomId, a.token);
    const pb = await h.connect(roomId, b.token);
    await pa.waitFor((s) => s.phase === 'countdown', 'countdown');
    let noShow = false;
    pa.socket.once('queue:noshow', () => (noShow = true));
    h.clock.advance(3000);
    await pb.waitFor((s) => s.phase === 'playing', 'playing');
    h.clock.advance(MATCH_RECHECK_MS * 5);
    await pa.emit('time:ping', { t0: 0 }); // a round trip, so a stray noshow would have arrived
    expect(noShow).toBe(false);
    expect(h.app.rooms.get(roomId)?.snapshot().phase).toBe('playing');
  });

  it('drops a queued token at pairing time if it sat down in a live game from another tab', async () => {
    const tab1 = await h.queue();
    // The same player opens a game link in tab 2 and the game starts.
    const roomId = await h.createRoom();
    const tab2 = await h.connect(roomId, tab1.token);
    await h.connect(roomId);
    await tab2.waitFor((s) => s.phase === 'countdown', 'countdown');
    h.clock.advance(3000);
    await tab2.waitFor((s) => s.phase === 'playing', 'playing');

    const c = await h.queue();
    await tab1.waitForStatus((s) => !s.queued);
    expect(await settlesWithin(Promise.race([tab1.matched, c.matched]))).toBe(false);
    await c.waitForStatus((s) => s.queued && s.waiting === 1);
    expect(h.app.matchmaker.waiting).toBe(1);
    // Tab 1 trying again is refused outright.
    expect(await tab1.socket.emitWithAck('queue:join', { token: tab1.token })).toEqual({
      ok: false,
      error: 'IN_GAME',
      roomId,
    });

    // The next free player still gets C.
    const d = await h.queue();
    expect(await d.matched).toBe(await c.matched);
  });

  it('refuses to queue a player seated in a live game (any socket with that token)', async () => {
    const { roomId, x } = await h.startGame();
    // The refusal names the game, so the client can offer a way back to it.
    expect(await x.emit('queue:join', { token: x.token })).toEqual({
      ok: false,
      error: 'IN_GAME',
      roomId,
    });
    const otherTab = await h.rawSocket();
    expect(await otherTab.emitWithAck('queue:join', { token: x.token })).toEqual({
      ok: false,
      error: 'IN_GAME',
      roomId,
    });
    expect(h.app.matchmaker.waiting).toBe(0);

    // Once the game is over, queueing is fine again.
    await x.emit('game:resign', {});
    await x.waitFor((s) => s.phase === 'ended');
    expect(await x.emit('queue:join', { token: x.token })).toEqual({ ok: true });
  });

  it('refuses room:create while the token is seated in a live game, and game:live names it', async () => {
    const { roomId, x } = await h.startGame();
    expect(await x.emit('game:live', { token: x.token })).toEqual({ ok: true, roomId });
    // A new room would have forfeited this game: the refusal names it, like queue:join's.
    expect(await x.emit('room:create', { token: x.token })).toEqual({
      ok: false,
      error: 'IN_GAME',
      roomId,
    });
    const otherTab = await h.rawSocket();
    expect(await otherTab.emitWithAck('room:create', { token: x.token })).toEqual({
      ok: false,
      error: 'IN_GAME',
      roomId,
    });
    // Someone else (or no token at all) can still create.
    expect(await otherTab.emitWithAck('room:create', { token: randomUUID() })).toMatchObject({
      ok: true,
    });
    expect(await otherTab.emitWithAck('room:create', {})).toMatchObject({ ok: true });

    await x.emit('game:resign', {});
    await x.waitFor((s) => s.phase === 'ended');
    expect(await x.emit('game:live', { token: x.token })).toEqual({ ok: true, roomId: null });
    expect(await x.emit('room:create', { token: x.token })).toMatchObject({ ok: true });
  });

  it('lets a player waiting alone in a room create another one', async () => {
    const a = await h.rawSocket();
    const token = randomUUID();
    const first = await a.emitWithAck('room:create', { token });
    if (!first.ok) throw new Error(first.error);
    await a.emitWithAck('room:join', { roomId: first.roomId, token });
    expect(await a.emitWithAck('game:live', { token })).toEqual({ ok: true, roomId: null });
    expect(await a.emitWithAck('room:create', { token })).toMatchObject({ ok: true });
  });

  it('rejects malformed payloads', async () => {
    const s = await h.rawSocket();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const emit = s.emitWithAck.bind(s) as any;
    for (const payload of [{}, { token: 'short' }, { token: randomUUID(), extra: 1 }, null]) {
      expect(await emit('queue:join', payload)).toEqual({ ok: false, error: 'INVALID_PAYLOAD' });
    }
    expect(await emit('queue:leave', { x: 1 })).toEqual({ ok: false, error: 'INVALID_PAYLOAD' });
    expect(h.app.matchmaker.waiting).toBe(0);
  });
});
