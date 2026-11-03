import { describe, expect, it } from 'vitest';
import { joinRoomSchema, moveSchema, pingSchema } from './protocol.js';

describe('protocol schemas', () => {
  it('accepts valid moves and rejects malformed ones', () => {
    expect(moveSchema.safeParse({ cell: 4 }).success).toBe(true);
    for (const bad of [
      { cell: 9 },
      { cell: -1 },
      { cell: 1.5 },
      { cell: '4' },
      {},
      null,
      4,
      { cell: 4, x: 1 },
    ]) {
      expect(moveSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('validates join payloads', () => {
    const token = 'a'.repeat(32);
    expect(joinRoomSchema.safeParse({ roomId: 'abc123XY', token }).success).toBe(true);
    expect(joinRoomSchema.safeParse({ roomId: '../etc', token }).success).toBe(false);
    expect(joinRoomSchema.safeParse({ roomId: 'abc123XY', token: 'short' }).success).toBe(false);
  });

  it('validates pings', () => {
    expect(pingSchema.safeParse({ t0: 123.4 }).success).toBe(true);
    expect(pingSchema.safeParse({ t0: Infinity }).success).toBe(false);
  });
});
