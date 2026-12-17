import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_RATE_LIMITS } from '../rateLimit.js';
import { createHarness, type Harness } from './helpers.js';

let h: Harness | undefined;

afterEach(async () => {
  await h?.close();
  h = undefined;
});

const MINUTE = 60_000;

describe('client IP behind a proxy', () => {
  const failLogins = async (headers: Record<string, string>, n: number) => {
    const b = await h!.browser(undefined, headers);
    const out: string[] = [];
    for (let i = 0; i < n; i++) {
      // Different unknown names, so only the per-IP limit can trigger.
      const res = await b.emit('account:login', {
        token: b.token,
        name: `Nobody${i}`,
        password: 'whatever1',
      });
      out.push(res.ok ? 'ok' : res.error);
    }
    return out;
  };

  it('limits failed logins per IP across all names (20/min)', async () => {
    h = await createHarness();
    const results = await failLogins({}, 21);
    expect(results.slice(0, 20).every((e) => e === 'BAD_LOGIN')).toBe(true);
    expect(results[20]).toBe('RATE_LIMITED');
    // A new connection from the same IP is still limited.
    expect((await failLogins({}, 1))[0]).toBe('RATE_LIMITED');
    h.clock.advance(MINUTE);
    expect((await failLogins({}, 1))[0]).toBe('BAD_LOGIN');
  });

  it('counts each attempt before hashing, so a parallel burst is cut off at the limit', async () => {
    h = await createHarness();
    const b = await h.browser();
    const burst = await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        b.emit('account:login', { token: b.token, name: `Burst${i}`, password: 'whatever1' }),
      ),
    );
    const errors = burst.map((r) => (r.ok ? 'ok' : r.error));
    expect(errors.filter((e) => e === 'BAD_LOGIN')).toHaveLength(20);
    expect(errors.filter((e) => e === 'RATE_LIMITED')).toHaveLength(5);
  });

  it('does not count successful logins', async () => {
    h = await createHarness();
    await h.account('Alice', 'right password');
    const b = await h.browser();
    for (let i = 0; i < 25; i++) {
      expect(
        await b.emit('account:login', {
          token: b.token,
          name: 'Alice',
          password: 'right password',
        }),
      ).toMatchObject({ ok: true });
    }
  });

  it('ignores a spoofed X-Forwarded-For when TRUST_PROXY is off', async () => {
    h = await createHarness();
    await failLogins({ 'x-forwarded-for': '198.51.100.1' }, 20);
    // A "different" client per the header is still the same socket address.
    expect((await failLogins({ 'x-forwarded-for': '198.51.100.2' }, 1))[0]).toBe('RATE_LIMITED');
  });

  it('keys clients by X-Forwarded-For when TRUST_PROXY is on', async () => {
    h = await createHarness({}, { trustProxy: 1 });
    await failLogins({ 'x-forwarded-for': '198.51.100.1' }, 20);
    expect((await failLogins({ 'x-forwarded-for': '198.51.100.1' }, 1))[0]).toBe('RATE_LIMITED');
    // Another client behind the same proxy has its own budget...
    expect((await failLogins({ 'x-forwarded-for': '198.51.100.2' }, 1))[0]).toBe('BAD_LOGIN');
    // ...and a spoofed entry to the left of the proxy's own doesn't help the limited one.
    expect((await failLogins({ 'x-forwarded-for': '6.6.6.6, 198.51.100.1' }, 1))[0]).toBe(
      'RATE_LIMITED',
    );
  });
});

describe('per-IP rate limits', () => {
  const limited = (key: keyof typeof DEFAULT_RATE_LIMITS) =>
    createHarness({}, { rateLimits: { [key]: DEFAULT_RATE_LIMITS[key] } });

  it('room:create: 10/min, then RATE_LIMITED until the window passes', async () => {
    h = await limited('roomCreate');
    const s = await h.rawSocket();
    for (let i = 0; i < 10; i++) {
      expect(await s.emitWithAck('room:create', {})).toMatchObject({ ok: true });
    }
    expect(await s.emitWithAck('room:create', {})).toEqual({ ok: false, error: 'RATE_LIMITED' });
    // Reconnecting doesn't help.
    expect(await h.call('room:create', {})).toEqual({ ok: false, error: 'RATE_LIMITED' });
    h.clock.advance(MINUTE);
    expect(await s.emitWithAck('room:create', {})).toMatchObject({ ok: true });
  });

  it('name:set (and session:hello taking a name): 10/min', async () => {
    h = await limited('nameSet');
    const b = await h.browser();
    for (let i = 0; i < 9; i++) {
      expect(await b.emit('name:set', { token: b.token, name: `Name${i}` })).toMatchObject({
        ok: true,
      });
    }
    // Re-setting the name you already hold is free.
    expect(await b.emit('name:set', { token: b.token, name: 'Name8' })).toMatchObject({ ok: true });
    const c = await h.browser();
    expect(await c.emit('session:hello', { token: c.token, name: 'Hello1' })).toMatchObject({
      session: { name: 'Hello1' },
    });
    expect(await b.emit('name:set', { token: b.token, name: 'OneMore' })).toEqual({
      ok: false,
      error: 'RATE_LIMITED',
    });
    expect(await c.emit('session:hello', { token: randomUUID(), name: 'Hello2' })).toEqual({
      ok: true,
      session: null,
      nameError: 'RATE_LIMITED',
    });
    h.clock.advance(MINUTE);
    expect(await b.emit('name:set', { token: b.token, name: 'OneMore' })).toMatchObject({
      ok: true,
    });
  });

  it('account:register: 3/hour', async () => {
    h = await limited('register');
    for (const name of ['Alice', 'Bobby', 'Carol']) await h.account(name);
    const d = await h.named('Dave1');
    // A too-short password is answered before the limit counts it.
    expect(await d.emit('account:register', { token: d.token, password: 'short' })).toEqual({
      ok: false,
      error: 'PASSWORD_TOO_SHORT',
    });
    expect(await d.emit('account:register', { token: d.token, password: 'long enough' })).toEqual({
      ok: false,
      error: 'RATE_LIMITED',
    });
    h.clock.advance(59 * MINUTE);
    expect(
      await d.emit('account:register', { token: d.token, password: 'long enough' }),
    ).toMatchObject({ error: 'RATE_LIMITED' });
    h.clock.advance(MINUTE);
    expect(
      await d.emit('account:register', { token: d.token, password: 'long enough' }),
    ).toMatchObject({ ok: true });
  });

  it('queue:join: 30/min', async () => {
    h = await limited('queueJoin');
    const s = await h.rawSocket();
    const token = randomUUID();
    for (let i = 0; i < 30; i++) {
      expect(await s.emitWithAck('queue:join', { token })).toEqual({ ok: true });
    }
    expect(await s.emitWithAck('queue:join', { token })).toEqual({
      ok: false,
      error: 'RATE_LIMITED',
    });
    h.clock.advance(MINUTE);
    expect(await s.emitWithAck('queue:join', { token })).toEqual({ ok: true });
  });
});

describe('room cap', () => {
  it('answers SERVER_BUSY at TTT_MAX_ROOMS, and frees up when rooms expire', async () => {
    h = await createHarness({}, { maxRooms: 3 });
    for (let i = 0; i < 3; i++) await h.createRoom();
    expect(await h.call('room:create', {})).toEqual({ ok: false, error: 'SERVER_BUSY' });
    expect(h.app.rooms.size).toBe(3);
    // Unused rooms expire after 10 min of inactivity; a full server sweeps before refusing.
    h.clock.advance(10 * MINUTE);
    expect(await h.call('room:create', {})).toMatchObject({ ok: true });
  });
});

describe('password upgrades', () => {
  it('re-hashes a legacy hash with the current params on a successful login', async () => {
    h = await createHarness();
    const a = await h.account('Alice', 'old password');
    const account = (await h.app.store.accountByNickname('Alice'))!;
    const salt = randomBytes(16);
    await h.app.store.setPassword(account.id, {
      hash: scryptSync('old password', salt, 64).toString('hex'),
      salt: salt.toString('hex'),
    });
    const b = await h.browser();
    const login = (password: string) =>
      b.emit('account:login', { token: b.token, name: 'Alice', password });
    expect(await login('wrong password')).toMatchObject({ error: 'BAD_LOGIN' });
    expect((await h.app.store.password(account.id))?.hash).toMatch(/^[0-9a-f]+$/);
    expect(await login('old password')).toMatchObject({ ok: true });
    const upgraded = await h.app.store.password(account.id);
    expect(upgraded?.hash).toMatch(/^scrypt\$1024\$8\$1\$/);
    expect(upgraded?.salt).not.toBe(salt.toString('hex'));
    // Still the same password.
    a.close();
    const c = await h.browser();
    expect(
      await c.emit('account:login', { token: c.token, name: 'Alice', password: 'old password' }),
    ).toMatchObject({ ok: true });
  });
});

describe('deleting an account mid-game', () => {
  it("doesn't record (or throw) when a rated game ends after a player was deleted", async () => {
    h = await createHarness();
    const a = await h.account('Alice');
    const b = await h.account('Bobby');
    const { x } = await h.quickMatch(a.token, b.token);
    expect(x.last().rated).toBe(true);
    const bobby = (await h.app.store.accountByNickname('Bobby'))!;
    await h.app.store.deleteAccount(bobby.id); // `admin delete Bobby --yes` meanwhile
    await x.emit('game:resign', {}); // Alice resigns: Bobby "wins"
    await x.waitFor((s) => s.phase === 'ended', 'ended');
    await h.app.players.settled();
    const alice = (await h.app.store.accountByNickname('Alice'))!;
    expect(await h.app.store.rating(alice.id, 'standard')).toBeNull();
    expect(await h.app.store.recentGames(alice.id, 10)).toEqual([]);
    expect(x.last().ratingChange).toBeNull();
  });
});
