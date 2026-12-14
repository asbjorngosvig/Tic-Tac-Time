import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RENAME_COOLDOWN_MS } from '@ttt/shared';
import { sha256 } from '../players.js';
import { createHarness, type Harness } from './helpers.js';

let h: Harness;

beforeEach(async () => {
  h = await createHarness();
});

afterEach(async () => {
  await h.close();
});

describe('accounts', () => {
  it('claims a nickname and returns it for the same token only', async () => {
    const token = randomUUID();
    expect(await h.call('account:get', { token })).toEqual({ ok: true, account: null });
    const res = await h.call('account:claim', { token, nickname: 'Alice' });
    expect(res).toMatchObject({
      ok: true,
      account: { nickname: 'Alice', renameAvailableAt: null },
    });
    if (!res.ok) throw new Error();
    expect(res.recoveryCode).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);
    expect(await h.call('account:get', { token })).toMatchObject({
      ok: true,
      account: { nickname: 'Alice' },
    });
    expect(await h.call('account:get', { token: randomUUID() })).toEqual({
      ok: true,
      account: null,
    });
  });

  it('stores only a hash of the session token', async () => {
    const { token } = await h.account('Alice');
    expect(await h.app.store.accountByTokenHash(token)).toBeNull();
    expect((await h.app.store.accountByTokenHash(sha256(token)))?.nickname).toBe('Alice');
  });

  it('rejects invalid, unavailable, taken and second nicknames', async () => {
    const token = randomUUID();
    const claim = (nickname: string, t = token) => h.call('account:claim', { token: t, nickname });
    expect(await claim('ab')).toEqual({ ok: false, error: 'NICKNAME_INVALID' });
    expect(await claim('no spaces')).toEqual({ ok: false, error: 'NICKNAME_INVALID' });
    expect(await claim('Admin')).toEqual({ ok: false, error: 'NICKNAME_UNAVAILABLE' });
    expect((await claim('Alice')).ok).toBe(true);
    expect(await claim('aLICE', randomUUID())).toEqual({ ok: false, error: 'NICKNAME_TAKEN' });
    expect(await claim('Another')).toEqual({ ok: false, error: 'HAS_ACCOUNT' });
  });

  it('renames once per cooldown and frees the old name', async () => {
    const { token } = await h.account('Alice');
    const other = await h.account('Bob');
    const rename = (nickname: string, t = token) =>
      h.call('account:rename', { token: t, nickname });
    expect(await rename('Bob')).toEqual({ ok: false, error: 'NICKNAME_TAKEN' });
    const res = await rename('Alicia');
    expect(res).toMatchObject({ ok: true, account: { nickname: 'Alicia' } });
    if (!res.ok || !res.account) throw new Error();
    expect(res.account.renameAvailableAt).toBe(h.clock.now() + RENAME_COOLDOWN_MS);
    expect(await rename('Alison')).toEqual({ ok: false, error: 'RENAME_TOO_SOON' });
    // The old name is free again.
    expect((await rename('Alice', other.token)).ok).toBe(true);
    h.clock.advance(RENAME_COOLDOWN_MS);
    expect(await rename('Alison')).toMatchObject({ ok: true, account: { nickname: 'Alison' } });
    expect(await rename('Carol', randomUUID())).toEqual({ ok: false, error: 'NO_ACCOUNT' });
  });

  it('recovers an account on a second token; both tokens keep working', async () => {
    const { token, recoveryCode } = await h.account('Alice');
    const second = randomUUID();
    // Codes are accepted in any case, with or without dashes.
    const code = recoveryCode.toLowerCase().replace(/-/g, ' ');
    expect(await h.call('account:recover', { token: second, code })).toMatchObject({
      ok: true,
      account: { nickname: 'Alice' },
    });
    for (const t of [token, second]) {
      expect(await h.call('account:get', { token: t })).toMatchObject({
        account: { nickname: 'Alice' },
      });
    }
  });

  it('rejects wrong codes, and a new code replaces the old one', async () => {
    const { token, recoveryCode } = await h.account('Alice');
    const t2 = randomUUID();
    expect(await h.call('account:recover', { token: t2, code: 'nope' })).toEqual({
      ok: false,
      error: 'BAD_RECOVERY_CODE',
    });
    expect(await h.call('account:recover', { token: t2, code: 'AAAA-AAAA-AAAA-AAAA' })).toEqual({
      ok: false,
      error: 'BAD_RECOVERY_CODE',
    });

    const fresh = await h.call('account:newRecoveryCode', { token });
    if (!fresh.ok) throw new Error(fresh.error);
    expect(fresh.recoveryCode).not.toBe(recoveryCode);
    expect(await h.call('account:recover', { token: t2, code: recoveryCode })).toEqual({
      ok: false,
      error: 'BAD_RECOVERY_CODE',
    });
    expect((await h.call('account:recover', { token: t2, code: fresh.recoveryCode })).ok).toBe(
      true,
    );
    expect(await h.call('account:newRecoveryCode', { token: randomUUID() })).toEqual({
      ok: false,
      error: 'NO_ACCOUNT',
    });
  });

  it('switches a token that already has an account over to the recovered one', async () => {
    const alice = await h.account('Alice');
    const bob = await h.account('Bob');
    await h.call('account:recover', { token: bob.token, code: alice.recoveryCode });
    expect(await h.call('account:get', { token: bob.token })).toMatchObject({
      account: { nickname: 'Alice' },
    });
    // Bob's account still exists and can be recovered with its own code.
    const t = randomUUID();
    expect(await h.call('account:recover', { token: t, code: bob.recoveryCode })).toMatchObject({
      account: { nickname: 'Bob' },
    });
  });

  it('serves public profiles by nickname, case-insensitively', async () => {
    await h.account('Alice');
    const res = await h.call('profile:get', { nickname: 'ALICE' });
    expect(res).toMatchObject({
      ok: true,
      profile: {
        nickname: 'Alice',
        ratings: { bullet: null, standard: null, rapid: null },
        recent: [],
      },
    });
    expect(await h.call('profile:get', { nickname: 'nobody' })).toEqual({
      ok: false,
      error: 'PLAYER_NOT_FOUND',
    });
  });

  it('answers malformed payloads with INVALID_PAYLOAD', async () => {
    const token = randomUUID();
    type Event = Parameters<Harness['call']>[0];
    const cases: [Event, unknown][] = [
      ['account:get', {}],
      ['account:get', { token: 'short' }],
      ['account:claim', { token }],
      ['account:claim', { token, nickname: 42 }],
      ['account:claim', { token, nickname: 'Alice', extra: 1 }],
      ['account:rename', { token, nickname: 'x'.repeat(65) }],
      ['account:recover', { token, code: '' }],
      ['account:newRecoveryCode', null],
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
