import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nicknameProblem } from '@ttt/shared';
import { runAdmin } from './adminCommands.js';
import { openSqliteStore } from './store/sqliteStore.js';
import type { Store } from './store/store.js';

let store: Store;
let out: string[];
let err: string[];

const admin = (...args: string[]) =>
  runAdmin(args, store, { out: (l) => out.push(l), err: (l) => err.push(l), now: () => 1000 });

const make = (nickname: string) =>
  store.createAccount({
    nickname,
    tokenHash: `tok-${nickname}`,
    password: { hash: 'h', salt: 's' },
    now: 0,
  });

beforeEach(() => {
  store = openSqliteStore(':memory:');
  out = [];
  err = [];
});

afterEach(() => store.close());

describe('admin tool', () => {
  it('lists names', async () => {
    await make('Alice');
    await make('Bobby');
    expect(await admin('list')).toBe(0);
    expect(out.at(-1)).toBe('2 accounts');
    out = [];
    expect(await admin('list', 'bo')).toBe(0);
    expect(out[0]).toMatch(/^Bobby/);
    expect(out.at(-1)).toBe('1 account');
  });

  it('marks ladder bots in the list', async () => {
    await make('Alice');
    await store.createBotAccount('Mikkel_92', 0);
    expect(await admin('list')).toBe(0);
    expect(out.find((l) => l.startsWith('Mikkel_92'))).toMatch(/ bot$/);
    expect(out.find((l) => l.startsWith('Alice'))).not.toMatch(/bot/);
    expect(out.at(-1)).toBe('2 accounts (1 bot)');
  });

  it('renames, validating the new name', async () => {
    await make('Alice');
    await make('Bobby');
    expect(await admin('rename', 'alice', 'no spaces')).toBe(1);
    expect(await admin('rename', 'alice', 'Admin')).toBe(1);
    expect(await admin('rename', 'alice', 'BOBBY')).toBe(1);
    expect(err.at(-1)).toMatch(/already registered/);
    expect(await admin('rename', 'Nobody', 'Carol')).toBe(1);
    expect(await admin('rename', 'alice', 'Carol')).toBe(0);
    expect(await store.accountByNickname('Carol')).not.toBeNull();
  });

  it('deletes only with --yes', async () => {
    await make('Alice');
    expect(await admin('delete', 'Alice')).toBe(1);
    expect(err.at(-1)).toMatch(/--yes/);
    expect(await store.accountByNickname('Alice')).not.toBeNull();
    expect(await admin('delete', 'Alice', '--yes')).toBe(0);
    expect(await store.accountByNickname('Alice')).toBeNull();
  });

  it('blocks words (folded) and names the registered accounts that contain them', async () => {
    await make('Zo_nk99');
    expect(await admin('block', 'Z0NK')).toBe(0);
    expect(await store.blockedWords()).toEqual(['zonk']);
    expect(out.join('\n')).toMatch(/Zo_nk99/);
    expect(await admin('block', 'x')).toBe(1);
    // The server's name check consults the list.
    const words = await store.blockedWords();
    expect(nicknameProblem('my-zonk', words)).toBe('unavailable');
    expect(nicknameProblem('Z_0_n_k', words)).toBe('unavailable');
    expect(nicknameProblem('zonc', words)).toBeNull();
    // ...and so does rename.
    expect(await admin('rename', 'Zo_nk99', 'zonkers')).toBe(1);
    expect(await admin('blocked')).toBe(0);
    expect(await admin('unblock', 'zonk')).toBe(0);
    expect(await store.blockedWords()).toEqual([]);
    expect(await admin('unblock', 'zonk')).toBe(1);
  });

  it('prints usage for help and unknown commands', async () => {
    expect(await admin('help')).toBe(0);
    expect(out[0]).toMatch(/Usage/);
    expect(await admin('frobnicate')).toBe(1);
    expect(await admin()).toBe(1);
  });
});
