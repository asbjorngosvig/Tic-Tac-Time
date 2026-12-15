import { describe, expect, it } from 'vitest';
import { nicknameKey, nicknameProblem } from './account.js';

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
