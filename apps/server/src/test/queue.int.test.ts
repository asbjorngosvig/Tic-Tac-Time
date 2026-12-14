import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MATCH_JOIN_DEADLINE_MS } from '../matchmaker.js';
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

  it('refuses to queue a player seated in a live game (any socket with that token)', async () => {
    const { x } = await h.startGame();
    expect(await x.emit('queue:join', { token: x.token })).toEqual({ ok: false, error: 'IN_GAME' });
    const otherTab = await h.rawSocket();
    expect(await otherTab.emitWithAck('queue:join', { token: x.token })).toEqual({
      ok: false,
      error: 'IN_GAME',
    });
    expect(h.app.matchmaker.waiting).toBe(0);

    // Once the game is over, queueing is fine again.
    await x.emit('game:resign', {});
    await x.waitFor((s) => s.phase === 'ended');
    expect(await x.emit('queue:join', { token: x.token })).toEqual({ ok: true });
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
