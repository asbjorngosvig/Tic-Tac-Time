import { describe, expect, it } from 'vitest';

import { parseTestClockMs } from './testClock.js';

describe('parseTestClockMs', () => {
  it('is off when unset or empty', () => {
    expect(parseTestClockMs(undefined)).toBeNull();
    expect(parseTestClockMs('')).toBeNull();
    expect(parseTestClockMs('  ')).toBeNull();
  });

  it('reads a positive whole number of ms', () => {
    expect(parseTestClockMs('600000')).toBe(600_000);
    expect(parseTestClockMs(' 1500 ')).toBe(1500);
  });

  it('refuses anything else', () => {
    for (const bad of ['0', '-5', '1.5', 'abc', '10s', 'true']) {
      expect(() => parseTestClockMs(bad)).toThrow(/TTT_TEST_CLOCK_MS/);
    }
  });
});
