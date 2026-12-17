import { describe, expect, it } from 'vitest';
import { ManualClock } from './clock.js';
import { RateLimiter, UNLIMITED } from './rateLimit.js';

describe('RateLimiter', () => {
  it('allows max events per key in a sliding window', () => {
    const clock = new ManualClock();
    const lim = new RateLimiter(clock, { max: 3, windowMs: 1000 });
    expect([lim.take('a'), lim.take('a'), lim.take('a'), lim.take('a')]).toEqual([
      true,
      true,
      true,
      false,
    ]);
    expect(lim.take('b')).toBe(true); // keys are separate
    clock.advance(999);
    expect(lim.blocked('a')).toBe(true);
    clock.advance(1);
    expect(lim.take('a')).toBe(true);
  });

  it('slides: old events leave the window one by one', () => {
    const clock = new ManualClock();
    const lim = new RateLimiter(clock, { max: 2, windowMs: 1000 });
    lim.hit('a');
    clock.advance(600);
    lim.hit('a');
    expect(lim.blocked('a')).toBe(true);
    clock.advance(400); // the first event leaves the window
    expect(lim.blocked('a')).toBe(false);
  });

  it('forgets keys whose window has passed, even if they are never seen again', () => {
    const clock = new ManualClock();
    const lim = new RateLimiter(clock, { max: 5, windowMs: 1000 });
    for (let i = 0; i < 100; i++) lim.hit(`ip-${i}`);
    expect(lim.size).toBe(100);
    clock.advance(1000);
    lim.hit('someone-else'); // any access after a full window sweeps the map
    expect(lim.size).toBe(1);
    lim.prune();
    expect(lim.size).toBe(1);
    clock.advance(1000);
    lim.prune();
    expect(lim.size).toBe(0);
  });

  it('keeps at most max timestamps per key', () => {
    const clock = new ManualClock();
    const lim = new RateLimiter(clock, { max: 2, windowMs: 1000 });
    for (let i = 0; i < 50; i++) lim.hit('a');
    clock.advance(999);
    expect(lim.blocked('a')).toBe(true);
    clock.advance(1);
    expect(lim.blocked('a')).toBe(false);
  });

  it('UNLIMITED never blocks and stores nothing', () => {
    const lim = new RateLimiter(new ManualClock(), UNLIMITED);
    for (let i = 0; i < 1000; i++) expect(lim.take('a')).toBe(true);
    expect(lim.size).toBe(0);
  });
});
