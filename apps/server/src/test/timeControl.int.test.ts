import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness, type TestClient } from './helpers.js';

let h: Harness;

beforeEach(async () => {
  h = await createHarness();
});

afterEach(async () => {
  await h.close();
});

/** Plays a move after `thinkMs` of (fake) time and waits for both clients to see it. */
async function move(player: TestClient, others: TestClient[], cell: number, thinkMs: number) {
  h.clock.advance(thinkMs);
  const seq = player.last().seq;
  const res = await player.emit('game:move', { cell });
  expect(res).toEqual({ ok: true });
  await Promise.all([player, ...others].map((c) => c.waitFor((s) => s.seq > seq, 'move')));
}

/** Resolves true if `p` settles within `ms` of real time. */
async function settlesWithin(p: Promise<unknown>, ms = 150): Promise<boolean> {
  return Promise.race([
    p.then(() => true),
    new Promise<boolean>((r) => setTimeout(() => r(false), ms)),
  ]);
}

describe('time controls', () => {
  it('defaults to standard', async () => {
    const { x } = await h.startGame();
    expect(x.last().timeControl).toBe('standard');
    expect(x.last().players.X.remainingMs).toBe(10_000);
  });

  it('bullet: 5 s clocks, +1 s through move 10, then +0', async () => {
    const roomId = await h.createRoom('bullet');
    const a = await h.connect(roomId);
    expect(a.last().timeControl).toBe('bullet');
    expect(a.last().players.X.remainingMs).toBe(5000);
    const b = await h.connect(roomId);
    await a.waitFor((s) => s.phase === 'countdown');
    h.clock.advance(3000);
    const s0 = await b.waitFor((s) => s.phase === 'playing');
    expect(s0.players.X.remainingMs).toBe(5000);
    expect(s0.players.O.remainingMs).toBe(5000);

    // 11 moves each with no line (worked out offline; the 3-piece limit keeps cells freeing up).
    const xCells = [0, 2, 4, 7, 6, 2, 5, 0, 1, 3, 4];
    const oCells = [1, 3, 5, 0, 1, 3, 4, 6, 7, 2, 0];
    for (let i = 0; i < 11; i++) {
      await move(a, [b], xCells[i]!, 100);
      if (i < 10) await move(b, [a], oCells[i]!, 100);
    }
    // X made 11 moves of 100 ms each: 10 × +1 s, then +0.
    expect(a.last().players.X.movesMade).toBe(11);
    expect(a.last().players.X.remainingMs).toBe(5000 - 11 * 100 + 10 * 1000);
  });

  it('rapid: 30 s clocks and no increment, kept across a rematch', async () => {
    const { x, o } = await h.startGame('rapid');
    expect(x.last().players.O.remainingMs).toBe(30_000);
    await move(x, [o], 4, 2000);
    expect(o.last().players.X.remainingMs).toBe(28_000);

    await x.emit('game:resign', {});
    await o.waitFor((s) => s.phase === 'ended');
    await x.emit('rematch:request', {});
    await o.emit('rematch:request', {});
    await o.waitFor((s) => s.phase === 'countdown');
    h.clock.advance(3000);
    const s = await o.waitFor((s) => s.phase === 'playing' && s.gameNumber === 2);
    expect(s.timeControl).toBe('rapid');
    expect(s.players.X.remainingMs).toBe(30_000);
    expect(s.players.O.remainingMs).toBe(30_000);
  });

  it('rejects an unknown time control', async () => {
    const s = await h.rawSocket();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const emit = s.emitWithAck.bind(s) as any;
    for (const timeControl of ['blitz', 5, null, 'Standard']) {
      expect(await emit('room:create', { timeControl })).toEqual({
        ok: false,
        error: 'INVALID_PAYLOAD',
      });
      expect(await emit('queue:join', { token: 'a'.repeat(32), timeControl })).toEqual({
        ok: false,
        error: 'INVALID_PAYLOAD',
      });
    }
    expect(h.app.matchmaker.waiting).toBe(0);
  });
});

describe('quick match by time control', () => {
  it('does not match players in different controls', async () => {
    const a = await h.queue(undefined, 'bullet');
    const b = await h.queue(undefined, 'standard');
    expect(await settlesWithin(Promise.race([a.matched, b.matched]))).toBe(false);
    await a.waitForStatus((s) => s.queued && s.waiting === 1);
    await b.waitForStatus((s) => s.queued && s.waiting === 1);
    expect(h.app.matchmaker.waitingIn('bullet')).toBe(1);
    expect(h.app.matchmaker.waitingIn('standard')).toBe(1);
  });

  it('matches two bullet players into a bullet room', async () => {
    const lone = await h.queue(); // standard, stays waiting
    const a = await h.queue(undefined, 'bullet');
    const b = await h.queue(undefined, 'bullet');
    const roomId = await a.matched;
    expect(await b.matched).toBe(roomId);
    expect(await settlesWithin(lone.matched)).toBe(false);
    expect(h.app.rooms.get(roomId)?.timeControl).toBe('bullet');

    const pa = await h.connect(roomId, a.token);
    expect(pa.last().timeControl).toBe('bullet');
    expect(pa.last().players.X.remainingMs).toBe(5000);
  });

  it('moves a player to the control they queued for last', async () => {
    const tab1 = await h.queue(undefined, 'bullet');
    const tab2 = await h.queue(tab1.token, 'rapid');
    expect(h.app.matchmaker.waitingIn('bullet')).toBe(0);
    expect(h.app.matchmaker.waitingIn('rapid')).toBe(1);
    const other = await h.queue(undefined, 'rapid');
    const roomId = await other.matched;
    expect(await tab1.matched).toBe(roomId);
    expect(await tab2.matched).toBe(roomId);
  });
});

describe('changing the time control before the game', () => {
  it('lets the creator switch while waiting, and the game uses the new control', async () => {
    const roomId = await h.createRoom();
    const creator = await h.connect(roomId);
    expect(await creator.emit('room:timeControl', { timeControl: 'rapid' })).toEqual({ ok: true });
    const s = await creator.waitFor((x) => x.timeControl === 'rapid');
    expect(s.players.X.remainingMs).toBe(30_000);

    const guest = await h.connect(roomId);
    h.clock.advance(3000);
    const started = await guest.waitFor((x) => x.phase === 'playing');
    expect(started.timeControl).toBe('rapid');
    expect(started.players.O.remainingMs).toBe(30_000);
  });

  it('locks once the opponent has joined, and for the guest', async () => {
    const roomId = await h.createRoom();
    const creator = await h.connect(roomId);
    const guest = await h.connect(roomId);
    expect(await creator.emit('room:timeControl', { timeControl: 'bullet' })).toEqual({
      ok: false,
      error: 'LOCKED',
    });
    expect(await guest.emit('room:timeControl', { timeControl: 'bullet' })).toEqual({
      ok: false,
      error: 'LOCKED',
    });
    expect(creator.last().timeControl).toBe('standard');
  });

  it('is locked in quick-match rooms and refused for spectators and bad payloads', async () => {
    const a = await h.queue();
    const b = await h.queue();
    const roomId = await a.matched;
    await b.matched;
    const p = await h.connect(roomId, a.token);
    expect(await p.emit('room:timeControl', { timeControl: 'rapid' })).toEqual({
      ok: false,
      error: 'LOCKED',
    });

    const open = await h.createRoom();
    await h.connect(open);
    await h.connect(open);
    const watcher = await h.connect(open);
    expect(await watcher.emit('room:timeControl', { timeControl: 'rapid' })).toEqual({
      ok: false,
      error: 'NOT_A_PLAYER',
    });
    expect(await watcher.emit('room:timeControl', { timeControl: 'blitz' } as never)).toEqual({
      ok: false,
      error: 'INVALID_PAYLOAD',
    });
  });
});
