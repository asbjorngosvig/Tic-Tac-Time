import { describe, expect, it } from 'vitest';
import {
  RECOVERY_ALPHABET,
  formatRecoveryCode,
  nicknameKey,
  nicknameProblem,
  normalizeRecoveryCode,
} from './account.js';

describe('nicknames', () => {
  it('accepts 3–16 letters, digits, _ and -', () => {
    for (const ok of ['abc', 'Player_One', 'x-y-z', 'A1234567890123_-', 'Bob', 'Scunthorpe99']) {
      expect(nicknameProblem(ok)).toBeNull();
    }
  });

  it('rejects bad lengths and characters', () => {
    expect(nicknameProblem('ab')).toBe('length');
    expect(nicknameProblem('a'.repeat(17))).toBe('length');
    for (const bad of ['has space', 'émile', 'semi;colon', 'dot.name', 'tab\tname']) {
      expect(nicknameProblem(bad)).toBe('chars');
    }
  });

  it('blocks reserved names and slurs, including simple disguises', () => {
    for (const bad of [
      'admin',
      'ADMIN',
      'Spectator',
      'you',
      'n1gger',
      'xX_retard_Xx',
      'f4g',
      'Nazi',
    ]) {
      expect(nicknameProblem(bad)).toBe('unavailable');
    }
    // Short blocked words only match the whole name.
    expect(nicknameProblem('fagerlund')).toBeNull();
    expect(nicknameProblem('raccoon')).toBeNull();
  });

  it('compares case-insensitively', () => {
    expect(nicknameKey('Alice')).toBe(nicknameKey('aLICE'));
  });
});

describe('recovery codes', () => {
  it('normalises case, spaces and dashes', () => {
    const raw = 'ABCD2345EFGH6789';
    expect(normalizeRecoveryCode('abcd-2345 efgh-6789')).toBe(raw);
    expect(formatRecoveryCode(raw)).toBe('ABCD-2345-EFGH-6789');
  });

  it('rejects wrong lengths and look-alike characters', () => {
    expect(normalizeRecoveryCode('ABCD-2345')).toBeNull();
    expect(normalizeRecoveryCode('ABCD-2345-EFGH-678O')).toBeNull(); // letter O
    expect(normalizeRecoveryCode('ABCD-2345-EFGH-6781')).toBeNull(); // digit 1
    expect(RECOVERY_ALPHABET).not.toMatch(/[01ILOU]/);
  });
});
