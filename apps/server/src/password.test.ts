import { randomBytes, scryptSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  LEGACY_SCRYPT_PARAMS,
  PasswordHasher,
  SCRYPT_CONCURRENCY,
  Semaphore,
  SCRYPT_PARAMS,
  decodeHash,
  encodeHash,
} from './password.js';

const cheap = { N: 2 ** 10, r: 8, p: 1 };

describe('password hashes', () => {
  it('uses N = 2^16, r = 8, p = 1 for new hashes', () => {
    expect(SCRYPT_PARAMS).toEqual({ N: 65536, r: 8, p: 1 });
  });

  it('stores the params with the hash and verifies it', async () => {
    const hasher = new PasswordHasher(cheap);
    const stored = await hasher.hash('correct horse');
    expect(stored.hash).toMatch(/^scrypt\$1024\$8\$1\$[0-9a-f]{128}$/);
    expect(stored.salt).toMatch(/^[0-9a-f]{32}$/);
    expect(await hasher.verify('correct horse', stored)).toBe(true);
    expect(await hasher.verify('wrong horse', stored)).toBe(false);
    expect(hasher.outdated(stored)).toBe(false);
  });

  it('salts every hash', async () => {
    const hasher = new PasswordHasher(cheap);
    const [a, b] = await Promise.all([hasher.hash('same'), hasher.hash('same')]);
    expect(a.hash).not.toBe(b.hash);
  });

  it('still verifies a legacy hash (bare hex, Node defaults) and flags it for re-hashing', async () => {
    const salt = randomBytes(16);
    const legacy = {
      hash: scryptSync('old password', salt, 64).toString('hex'),
      salt: salt.toString('hex'),
    };
    expect(decodeHash(legacy.hash)?.params).toEqual(LEGACY_SCRYPT_PARAMS);
    const hasher = new PasswordHasher(cheap);
    expect(await hasher.verify('old password', legacy)).toBe(true);
    expect(await hasher.verify('other password', legacy)).toBe(false);
    expect(hasher.outdated(legacy)).toBe(true);
  });

  it('verifies a hash made with other params, and flags it as outdated', async () => {
    const old = await new PasswordHasher({ N: 2 ** 11, r: 8, p: 1 }).hash('pw123456');
    const hasher = new PasswordHasher(cheap);
    expect(await hasher.verify('pw123456', old)).toBe(true);
    expect(hasher.outdated(old)).toBe(true);
  });

  it('rejects malformed stored hashes', async () => {
    const hasher = new PasswordHasher(cheap);
    expect(decodeHash('scrypt$x$8$1$abcd')).toBeNull();
    expect(decodeHash('bcrypt$1$2$3$abcd')).toBeNull();
    expect(await hasher.verify('pw', { hash: 'nonsense!', salt: '00' })).toBe(false);
    expect(hasher.outdated({ hash: 'nonsense!', salt: '00' })).toBe(true);
  });

  it('round-trips encode/decode', () => {
    const key = randomBytes(64);
    expect(decodeHash(encodeHash({ N: 4096, r: 8, p: 2 }, key))).toEqual({
      params: { N: 4096, r: 8, p: 2 },
      key,
    });
  });

  it('spends a hash at the current cost for unknown names (same timing as a real check)', async () => {
    // An impossible cost makes the dummy hash throw, which shows it really runs with this.params.
    const broken = new PasswordHasher({ N: 3, r: 8, p: 1 });
    await expect(broken.verify('pw', null)).rejects.toThrow();
    expect(await new PasswordHasher(cheap).verify('pw', null)).toBe(false);
  });

  it('a full-cost hash fits in memory limits and verifies', async () => {
    const hasher = new PasswordHasher();
    const stored = await hasher.hash('full cost');
    expect(stored.hash.startsWith('scrypt$65536$8$1$')).toBe(true);
    expect(await hasher.verify('full cost', stored)).toBe(true);
  });
});

describe('Semaphore', () => {
  it('runs at most max tasks at once, in order, and keeps going after a failure', async () => {
    const gate = new Semaphore(2);
    let running = 0;
    let most = 0;
    const order: number[] = [];
    const releases: (() => void)[] = [];
    const tasks = [0, 1, 2, 3, 4].map((i) =>
      gate.run(async () => {
        running++;
        most = Math.max(most, running);
        order.push(i);
        await new Promise<void>((r) => releases.push(r));
        running--;
        if (i === 1) throw new Error('boom');
        return i;
      }),
    );
    // Attach handlers now: task 1 rejects before we'd await it, which Node reports as unhandled.
    const settled = Promise.allSettled(tasks);
    const tick = () => new Promise((r) => setTimeout(r, 0));
    await tick();
    expect(order).toEqual([0, 1]);
    while (releases.length) {
      releases.shift()!();
      await tick();
    }
    const results = await settled;
    expect(results.map((r) => r.status)).toEqual([
      'fulfilled',
      'rejected',
      'fulfilled',
      'fulfilled',
      'fulfilled',
    ]);
    expect(order).toEqual([0, 1, 2, 3, 4]);
    expect(most).toBe(2);
    expect(gate.peak).toBe(2);
    // All slots are free again.
    await gate.run(async () => expect(gate.peak).toBe(2));
  });

  it('a burst of hashes and checks runs at most two scrypts at once', async () => {
    const gate = new Semaphore(2);
    const hasher = new PasswordHasher(cheap, gate);
    const stored = await hasher.hash('pw');
    const results = await Promise.all([
      ...Array.from({ length: 8 }, () => hasher.verify('wrong', stored)),
      ...Array.from({ length: 4 }, () => hasher.verify('x', null)),
      hasher.verify('pw', stored),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(gate.peak).toBe(2);
  });

  it('is shared by default: the server allows SCRYPT_CONCURRENCY = 2', () => {
    expect(SCRYPT_CONCURRENCY).toBe(2);
  });
});
