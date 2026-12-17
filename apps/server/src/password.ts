import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import type { PasswordHash } from './store/store.js';

/** scrypt cost parameters. Memory per hash is 128 · N · r bytes. */
export interface ScryptParams {
  N: number;
  r: number;
  p: number;
}

/**
 * Cost for new hashes. N = 2^16 takes about 250 ms and 64 MiB on the dev PC (2^17 took about
 * 450 ms there, too slow for a login on modest hosting). The params are stored with each hash, so
 * raising them later re-hashes old passwords on their next successful login.
 */
export const SCRYPT_PARAMS: ScryptParams = { N: 2 ** 16, r: 8, p: 1 };

/** What hashes stored before the params were recorded used (Node's defaults). */
export const LEGACY_SCRYPT_PARAMS: ScryptParams = { N: 2 ** 14, r: 8, p: 1 };

const KEY_LEN = 64;

/** Runs at most `max` tasks at once; the rest wait in order. */
export class Semaphore {
  private active = 0;
  private readonly waiting: (() => void)[] = [];
  /** Most tasks seen running at once (for tests). */
  peak = 0;

  constructor(readonly max: number) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((r) => this.waiting.push(r));
    else this.active++;
    // A released slot is handed straight to the next waiter, so `active` stays counted.
    this.peak = Math.max(this.peak, this.active);
    try {
      return await task();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }
}

/**
 * At most this many scrypt hashes run at once in the whole process (each takes 128·N·r bytes,
 * 64 MiB at the default cost), so a burst of logins queues instead of multiplying memory.
 */
export const SCRYPT_CONCURRENCY = 2;
const scryptGate = new Semaphore(SCRYPT_CONCURRENCY);

const PREFIX = 'scrypt';

const scryptAsync = (password: string, salt: Buffer, params: ScryptParams): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const opts: ScryptOptions = {
      N: params.N,
      r: params.r,
      p: params.p,
      // Node refuses anything over 32 MiB by default; allow this cost with some headroom.
      maxmem: 2 * 128 * params.N * params.r * params.p,
    };
    scrypt(password, salt, KEY_LEN, opts, (err, key) => (err ? reject(err) : resolve(key)));
  });

/**
 * The `hash` column: `scrypt$N$r$p$<hex>` (the salt has its own column). A bare hex string is a
 * legacy hash made with LEGACY_SCRYPT_PARAMS.
 */
export function encodeHash(params: ScryptParams, key: Buffer): string {
  return `${PREFIX}$${params.N}$${params.r}$${params.p}$${key.toString('hex')}`;
}

export function decodeHash(stored: string): { params: ScryptParams; key: Buffer } | null {
  if (/^[0-9a-f]+$/i.test(stored)) {
    return { params: LEGACY_SCRYPT_PARAMS, key: Buffer.from(stored, 'hex') };
  }
  const parts = stored.split('$');
  if (parts.length !== 5 || parts[0] !== PREFIX) return null;
  const [N, r, p] = parts.slice(1, 4).map(Number) as [number, number, number];
  const hex = parts[4] as string;
  if (![N, r, p].every((n) => Number.isInteger(n) && n > 0) || !/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  return { params: { N, r, p }, key: Buffer.from(hex, 'hex') };
}

const sameParams = (a: ScryptParams, b: ScryptParams): boolean =>
  a.N === b.N && a.r === b.r && a.p === b.p;

/**
 * Hashing and checking passwords with scrypt and a fresh random salt per password.
 * `params` is lowered in tests only (the integration tests register many accounts).
 */
export class PasswordHasher {
  // Unknown names still cost one scrypt at the current params, so the response time doesn't
  // reveal which names exist.
  private readonly dummySalt = randomBytes(16);

  constructor(
    readonly params: ScryptParams = SCRYPT_PARAMS,
    private readonly gate: Semaphore = scryptGate,
  ) {}

  private scrypt(password: string, salt: Buffer, params: ScryptParams): Promise<Buffer> {
    return this.gate.run(() => scryptAsync(password, salt, params));
  }

  async hash(password: string): Promise<PasswordHash> {
    const salt = randomBytes(16);
    const key = await this.scrypt(password, salt, this.params);
    return { hash: encodeHash(this.params, key), salt: salt.toString('hex') };
  }

  /** Whether `password` matches. `stored` null (unknown name) still spends one hash. */
  async verify(password: string, stored: PasswordHash | null): Promise<boolean> {
    const decoded = stored ? decodeHash(stored.hash) : null;
    if (!stored || !decoded) {
      await this.scrypt(password, this.dummySalt, this.params);
      return false;
    }
    const actual = await this.scrypt(password, Buffer.from(stored.salt, 'hex'), decoded.params);
    return decoded.key.length === actual.length && timingSafeEqual(decoded.key, actual);
  }

  /** True if `stored` was made with other params than the current ones (re-hash on login). */
  outdated(stored: PasswordHash): boolean {
    const decoded = decodeHash(stored.hash);
    return !decoded || !sameParams(decoded.params, this.params);
  }
}
