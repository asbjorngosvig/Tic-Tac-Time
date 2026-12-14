import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ManualClock } from './clock.js';
import { Matchmaker, type Match } from './matchmaker.js';
import { DEFAULT_ROOM_OPTIONS } from './room.js';
import { RoomManager } from './roomManager.js';

let rooms: RoomManager;
let mm: Matchmaker;
let matches: Match[];
let changes: number;

beforeEach(() => {
  rooms = new RoomManager(new ManualClock(), DEFAULT_ROOM_OPTIONS);
  mm = new Matchmaker(rooms);
  matches = [];
  changes = 0;
  mm.onMatched = (m) => matches.push(m);
  mm.onChange = () => changes++;
});

afterEach(() => rooms.close());

describe('Matchmaker', () => {
  it('waits alone, then pairs two tokens into a fresh room with both seats claimed', () => {
    mm.join('s1', 'tokenA');
    expect(mm.waiting).toBe(1);
    expect(matches).toHaveLength(0);

    mm.join('s2', 'tokenB');
    expect(mm.waiting).toBe(0);
    expect(matches).toHaveLength(1);
    const [m] = matches;
    expect(m?.players).toEqual([
      { token: 'tokenA', members: ['s1'] },
      { token: 'tokenB', members: ['s2'] },
    ]);
    const room = rooms.get(m!.roomId);
    expect(room).toBeDefined();
    // Seats are taken: the tokens reclaim them, anyone else is a spectator.
    expect(room!.claim('tokenA')).toBe('p1');
    expect(room!.claim('tokenB')).toBe('p2');
    expect(room!.claim('someoneElse')).toBe('spectator');
    expect(mm.members()).toEqual([]);
  });

  it('never matches a token with itself, and notifies every member of a token', () => {
    mm.join('tab1', 'tokenA');
    mm.join('tab2', 'tokenA');
    expect(mm.waiting).toBe(1);
    expect(matches).toHaveLength(0);

    mm.join('s3', 'tokenB');
    expect(matches[0]?.players[0]).toEqual({ token: 'tokenA', members: ['tab1', 'tab2'] });
  });

  it('is first come, first served', () => {
    mm.join('s1', 'A');
    mm.join('s2', 'B');
    mm.join('s3', 'C');
    expect(matches).toHaveLength(1);
    expect(matches[0]?.players.map((p) => p.token)).toEqual(['A', 'B']);
    expect(mm.waiting).toBe(1);
    expect(mm.isQueued('s3')).toBe(true);
    mm.join('s4', 'D');
    expect(matches[1]?.players.map((p) => p.token)).toEqual(['C', 'D']);
  });

  it('keeps a player queued while another of their members remains', () => {
    mm.join('tab1', 'A');
    mm.join('tab2', 'A');
    expect(mm.leave('tab1')).toBe(true);
    expect(mm.waiting).toBe(1);
    expect(mm.leave('tab2')).toBe(true);
    expect(mm.waiting).toBe(0);
    expect(mm.leave('tab2')).toBe(false);
    mm.join('s3', 'B');
    expect(matches).toHaveLength(0);
  });

  it('moves a member that re-joins under another token', () => {
    mm.join('s1', 'A');
    mm.join('s1', 'A'); // no-op
    expect(changes).toBe(1);
    mm.join('s1', 'B');
    expect(mm.waiting).toBe(1);
    expect(matches).toHaveLength(0);
  });

  it('reports changes on join and leave', () => {
    mm.join('s1', 'A');
    mm.leave('s1');
    mm.leave('s1');
    expect(changes).toBe(2);
  });
});
