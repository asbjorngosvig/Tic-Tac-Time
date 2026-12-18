import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOGIN_WINDOW_MS, NAME_GRACE_MS } from '@ttt/shared';
import { sha256 } from '../players.js';
import { createHarness, type Harness } from './helpers.js';

let h: Harness;

beforeEach(async () => {
  h = await createHarness();
});

afterEach(async () => {
  await h.close();
});

describe('picking a name', () => {
  it('gives a browser a name with no account, and says hello with it again', async () => {
    const a = await h.browser();
    expect(await a.emit('session:hello', { token: a.token })).toEqual({
      ok: true,
      session: null,
      nameError: null,
    });
    expect(await a.emit('name:set', { token: a.token, name: 'Alice' })).toEqual({
      ok: true,
      session: { name: 'Alice', registered: false },
    });
    // A second tab of the same browser (same token) keeps it.
    const tab = await h.browser(a.token);
    expect(await tab.emit('session:hello', { token: a.token, name: 'Alice' })).toMatchObject({
      session: { name: 'Alice', registered: false },
    });
    // Nothing is stored for an unregistered name.
    expect(await h.app.store.accountByNickname('Alice')).toBeNull();
  });

  it('applies the name rules', async () => {
    const a = await h.browser();
    const set = (name: string) => a.emit('name:set', { token: a.token, name });
    expect(await set('ab')).toEqual({ ok: false, error: 'NICKNAME_INVALID' });
    expect(await set('no spaces')).toEqual({ ok: false, error: 'NICKNAME_INVALID' });
    expect(await set('Admin')).toEqual({ ok: false, error: 'NICKNAME_UNAVAILABLE' });
  });

  it('refuses names containing a word the owner blocked (admin block)', async () => {
    await h.app.store.addBlockedWord('zonk', 0);
    const a = await h.browser();
    expect(await a.emit('name:set', { token: a.token, name: 'Big_Z0nk' })).toEqual({
      ok: false,
      error: 'NICKNAME_UNAVAILABLE',
    });
    expect(await a.emit('name:set', { token: a.token, name: 'Bigzonc' })).toMatchObject({
      ok: true,
    });
  });

  it('refuses a name another connected player is using, in any case', async () => {
    await h.named('Alice');
    const b = await h.browser();
    expect(await b.emit('name:set', { token: b.token, name: 'aLiCe' })).toEqual({
      ok: false,
      error: 'NAME_IN_USE',
    });
  });

  it('keeps a name for the grace period after its last connection closes, then frees it', async () => {
    const a = await h.named('Alice');
    a.close();
    const b = await h.browser();
    await new Promise((r) => setTimeout(r, 50)); // let the disconnect arrive
    expect(await b.emit('name:set', { token: b.token, name: 'Alice' })).toMatchObject({
      error: 'NAME_IN_USE',
    });
    // The owner comes back within the grace period (e.g. a refresh): still theirs.
    const back = await h.browser(a.token);
    expect(await back.emit('session:hello', { token: a.token, name: 'Alice' })).toMatchObject({
      session: { name: 'Alice' },
    });
    back.close();
    await new Promise((r) => setTimeout(r, 50));
    h.clock.advance(NAME_GRACE_MS);
    expect(await b.emit('name:set', { token: b.token, name: 'Alice' })).toMatchObject({
      ok: true,
    });
    // The old owner's remembered name is gone now.
    const again = await h.browser(a.token);
    expect(await again.emit('session:hello', { token: a.token, name: 'Alice' })).toEqual({
      ok: true,
      session: null,
      nameError: 'NAME_IN_USE',
    });
  });

  it('frees the old name when a browser picks a new one', async () => {
    const a = await h.named('Alice');
    await a.emit('name:set', { token: a.token, name: 'Alicia' });
    const b = await h.browser();
    expect((await b.emit('name:set', { token: b.token, name: 'Alice' })).ok).toBe(true);
  });
});

describe('registering', () => {
  it('adds a password to the picked name, storing only hashes', async () => {
    const a = await h.named('Alice');
    expect(await a.emit('account:register', { token: a.token, password: 'short' })).toEqual({
      ok: false,
      error: 'PASSWORD_TOO_SHORT',
    });
    expect(
      await a.emit('account:register', { token: a.token, password: 'hunter2hunter2' }),
    ).toEqual({ ok: true, session: { name: 'Alice', registered: true } });
    const acct = (await h.app.store.accountByNickname('alice'))!;
    expect(await h.app.store.accountByTokenHash(a.token)).toBeNull();
    expect((await h.app.store.accountByTokenHash(sha256(a.token)))?.id).toBe(acct.id);
    const stored = (await h.app.store.password(acct.id))!;
    expect(stored.hash).not.toContain('hunter2');
    expect(stored.salt).toMatch(/^[0-9a-f]{32}$/);
    expect(
      await a.emit('account:register', { token: a.token, password: 'hunter2hunter2' }),
    ).toEqual({ ok: false, error: 'ALREADY_REGISTERED' });
  });

  it('needs a picked name first', async () => {
    const a = await h.browser();
    expect(await a.emit('account:register', { token: a.token, password: 'longenough' })).toEqual({
      ok: false,
      error: 'NO_NAME',
    });
  });

  it('reserves a registered name for good: picking it asks for the password', async () => {
    const a = await h.account('Alice');
    a.close();
    h.clock.advance(NAME_GRACE_MS * 10);
    const b = await h.browser();
    expect(await b.emit('name:set', { token: b.token, name: 'ALICE' })).toEqual({
      ok: false,
      error: 'NAME_REGISTERED',
    });
  });

  it('gives salted hashes: the same password hashes differently for two accounts', async () => {
    await h.account('Alice', 'same password');
    await h.account('Bobby', 'same password');
    const a = (await h.app.store.accountByNickname('Alice'))!;
    const b = (await h.app.store.accountByNickname('Bobby'))!;
    expect((await h.app.store.password(a.id))!.hash).not.toBe(
      (await h.app.store.password(b.id))!.hash,
    );
  });
});

describe('logging in and out', () => {
  it('logs a new browser in with the right password; both browsers stay logged in', async () => {
    const a = await h.account('Alice', 'right password');
    const b = await h.browser();
    expect(
      await b.emit('account:login', { token: b.token, name: 'alice', password: 'wrong one' }),
    ).toEqual({ ok: false, error: 'BAD_LOGIN' });
    expect(
      await b.emit('account:login', { token: b.token, name: 'alice', password: 'right password' }),
    ).toEqual({ ok: true, session: { name: 'Alice', registered: true } });
    for (const t of [a.token, b.token]) {
      expect(await b.emit('session:hello', { token: t })).toMatchObject({
        session: { name: 'Alice', registered: true },
      });
    }
  });

  it('answers an unknown name like a wrong password', async () => {
    const b = await h.browser();
    expect(
      await b.emit('account:login', { token: b.token, name: 'Nobody', password: 'whatever1' }),
    ).toEqual({ ok: false, error: 'BAD_LOGIN' });
  });

  it('rate-limits failed attempts per name, across connections', async () => {
    await h.account('Alice', 'right password');
    const b = await h.browser();
    const login = (name: string, password: string, who = b) =>
      who.emit('account:login', { token: who.token, name, password });
    for (let i = 0; i < 5; i++) {
      expect(await login('Alice', `wrong ${i}`)).toMatchObject({ error: 'BAD_LOGIN' });
    }
    // Even the right password is refused while limited.
    expect(await login('Alice', 'right password')).toEqual({ ok: false, error: 'RATE_LIMITED' });
    // Per name: another connection is limited for Alice too.
    const c = await h.browser();
    expect(await login('Alice', 'right password', c)).toEqual({
      ok: false,
      error: 'RATE_LIMITED',
    });
    // Only Alice is limited: other names still work from the same IP.
    await h.account('Bobby', 'bob password');
    expect(await login('Bobby', 'bob password')).toMatchObject({ ok: true });
    // Reconnecting doesn't reset the count.
    const again = await h.browser(b.token);
    expect(await login('Alice', 'right password', again)).toMatchObject({ error: 'RATE_LIMITED' });
    h.clock.advance(LOGIN_WINDOW_MS);
    expect(await login('Alice', 'right password')).toMatchObject({ ok: true });
  });

  it('logs out: the browser is back to no name, and the account is untouched', async () => {
    const a = await h.account('Alice');
    expect(await a.emit('account:logout', { token: a.token })).toEqual({
      ok: true,
      session: null,
    });
    expect(await a.emit('session:hello', { token: a.token, name: 'Alice' })).toEqual({
      ok: true,
      session: null,
      nameError: 'NAME_REGISTERED',
    });
    expect(
      await a.emit('account:login', { token: a.token, name: 'Alice', password: a.password }),
    ).toMatchObject({ ok: true });
  });

  it('logs out by picking another name', async () => {
    const a = await h.account('Alice');
    expect(await a.emit('name:set', { token: a.token, name: 'Guest42' })).toEqual({
      ok: true,
      session: { name: 'Guest42', registered: false },
    });
    expect(await a.emit('session:hello', { token: a.token })).toMatchObject({
      session: { name: 'Guest42', registered: false },
    });
  });
});

describe('changing the password', () => {
  it('needs the old password, then logs other browsers out', async () => {
    const a = await h.account('Alice', 'old password');
    const other = await h.browser();
    await other.emit('account:login', {
      token: other.token,
      name: 'Alice',
      password: 'old password',
    });
    const change = (oldPassword: string, newPassword: string) =>
      a.emit('account:changePassword', { token: a.token, oldPassword, newPassword });
    expect(await change('not it at all', 'new password')).toEqual({
      ok: false,
      error: 'BAD_LOGIN',
    });
    expect(await change('old password', 'short')).toEqual({
      ok: false,
      error: 'PASSWORD_TOO_SHORT',
    });
    expect(await change('old password', 'new password')).toEqual({ ok: true });
    expect(await a.emit('session:hello', { token: a.token })).toMatchObject({
      session: { name: 'Alice', registered: true },
    });
    expect(await other.emit('session:hello', { token: other.token })).toMatchObject({
      session: null,
    });
    const login = (password: string) =>
      other.emit('account:login', { token: other.token, name: 'Alice', password });
    expect(await login('old password')).toMatchObject({ error: 'BAD_LOGIN' });
    expect(await login('new password')).toMatchObject({ ok: true });
  });

  it('tells the logged-out browsers and shows their seats without the account', async () => {
    const a = await h.account('Alice', 'old password');
    const other = await h.browser();
    await other.emit('account:login', {
      token: other.token,
      name: 'Alice',
      password: 'old password',
    });
    const ended = new Promise((resolve) => other.socket.once('session:ended', resolve));
    let mineEnded = false;
    a.socket.once('session:ended', () => (mineEnded = true));
    // The other browser is seated in a game, shown as Alice.
    const roomId = await h.createRoom();
    const seated = await h.connect(roomId, other.token);
    await seated.waitFor((s) => s.players.X.profile?.name === 'Alice', 'profile');

    await a.emit('account:changePassword', {
      token: a.token,
      oldPassword: 'old password',
      newPassword: 'new password',
    });
    expect(await ended).toEqual({ reason: 'passwordChanged' });
    await seated.waitFor((s) => s.players.X.profile === null, 'profile cleared');
    expect(mineEnded).toBe(false);
  });

  it('is only for registered names', async () => {
    const a = await h.named('Alice');
    expect(
      await a.emit('account:changePassword', {
        token: a.token,
        oldPassword: 'whatever1',
        newPassword: 'whatever2',
      }),
    ).toEqual({ ok: false, error: 'NOT_REGISTERED' });
  });
});

describe('profiles and payloads', () => {
  it('serves public profiles for registered names only', async () => {
    await h.account('Alice');
    await h.named('Drifter');
    expect(await h.call('profile:get', { nickname: 'ALICE' })).toMatchObject({
      ok: true,
      profile: {
        nickname: 'Alice',
        ratings: { bullet: null, standard: null, rapid: null },
        recent: [],
      },
    });
    expect(await h.call('profile:get', { nickname: 'Drifter' })).toEqual({
      ok: false,
      error: 'PLAYER_NOT_FOUND',
    });
  });

  it('has no recovery-code events left', async () => {
    const s = await h.browser();
    for (const event of ['account:recover', 'account:newRecoveryCode', 'account:claim']) {
      const reply = await Promise.race([
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (s.socket.emitWithAck as any)(event, { token: s.token, code: 'ABCD-EFGH-JKMN-PQRS' }),
        new Promise((r) => setTimeout(() => r('no handler'), 150)),
      ]);
      expect(reply).toBe('no handler');
    }
  });

  it('answers malformed payloads with INVALID_PAYLOAD', async () => {
    const token = randomUUID();
    type Event = Parameters<Harness['call']>[0];
    const cases: [Event, unknown][] = [
      ['session:hello', {}],
      ['session:hello', { token: 'short' }],
      ['name:set', { token }],
      ['name:set', { token, name: 42 }],
      ['name:set', { token, name: 'Alice', extra: 1 }],
      ['account:register', { token, password: '' }],
      ['account:register', { token, password: 'x'.repeat(129) }],
      ['account:login', { token, name: 'Alice' }],
      ['account:logout', null],
      ['account:changePassword', { token, oldPassword: 'abcdefgh' }],
      ['profile:get', { nickname: '' }],
      ['leaderboard:get', { timeControl: 'blitz' }],
      ['leaderboard:get', { timeControl: 'standard', limit: 0 }],
      ['leaderboard:get', { timeControl: 'standard', limit: 101 }],
      ['leaderboard:get', { timeControl: 'standard', offset: -1 }],
      ['leaderboard:get', { timeControl: 'standard', offset: 1.5 }],
    ];
    for (const [event, payload] of cases) {
      expect(await h.call(event, payload as never), `${event} ${JSON.stringify(payload)}`).toEqual({
        ok: false,
        error: 'INVALID_PAYLOAD',
      });
    }
  });
});
