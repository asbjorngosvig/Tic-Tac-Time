import { describe, expect, it } from 'vitest';
import { applyMove, createGame } from './game.js';
import { timeControlIdSchema } from './protocol.js';
import {
  DEFAULT_TIME_CONTROL,
  TIME_CONTROLS,
  TIME_CONTROL_IDS,
  describeIncrements,
  incrementForMove,
  timeControlLabel,
} from './timeControl.js';

describe('time controls', () => {
  it('defaults to Standard', () => {
    expect(DEFAULT_TIME_CONTROL).toBe('standard');
    expect(createGame(0).timeControl).toBe(TIME_CONTROLS.standard);
  });

  it.each([
    ['bullet', 5_000],
    ['standard', 10_000],
    ['rapid', 30_000],
  ] as const)('%s starts both clocks at %i ms', (id, ms) => {
    const g = createGame(0, TIME_CONTROLS[id]);
    expect(g.players.X.remainingMs).toBe(ms);
    expect(g.players.O.remainingMs).toBe(ms);
  });

  it.each([
    ['bullet', 1, 1000],
    ['bullet', 10, 1000],
    ['bullet', 11, 0],
    ['bullet', 500, 0],
    ['standard', 1, 2000],
    ['standard', 10, 2000],
    ['standard', 11, 1000],
    ['standard', 30, 1000],
    ['standard', 31, 0],
    ['rapid', 1, 0],
    ['rapid', 10, 0],
    ['rapid', 31, 0],
  ] as const)('%s move %i adds %i ms', (id, moveNo, ms) => {
    expect(incrementForMove(TIME_CONTROLS[id], moveNo)).toBe(ms);
  });

  it.each(TIME_CONTROL_IDS.map((id) => [id]))(
    '%s has a well-formed schedule ending in a +0 phase',
    (id) => {
      const tc = TIME_CONTROLS[id];
      expect(tc.id).toBe(id);
      expect(tc.initialMs).toBeGreaterThan(0);
      let prev = 0;
      for (const step of tc.increments) {
        expect(step.throughMove).toBeGreaterThan(prev);
        expect(step.ms).toBeGreaterThanOrEqual(0);
        prev = step.throughMove;
      }
      expect(incrementForMove(tc, prev + 1)).toBe(0);
      expect(incrementForMove(tc, 1_000_000)).toBe(0);
    },
  );

  it('applies the game’s own control to moves', () => {
    const bullet = applyMove(createGame(0, TIME_CONTROLS.bullet), 'X', 4, 1000);
    expect(bullet.state.players.X.remainingMs).toBe(5_000 - 1000 + 1000);
    const rapid = applyMove(createGame(0, TIME_CONTROLS.rapid), 'X', 4, 1000);
    expect(rapid.state.players.X.remainingMs).toBe(30_000 - 1000);
  });

  it('builds short labels and descriptions', () => {
    expect(timeControlLabel(TIME_CONTROLS.standard)).toBe('10 s · +2/+1');
    expect(timeControlLabel(TIME_CONTROLS.bullet)).toBe('5 s · +1');
    expect(timeControlLabel(TIME_CONTROLS.rapid)).toBe('30 s · +0');
    expect(describeIncrements(TIME_CONTROLS.standard)).toBe(
      '+2 s on moves 1–10, +1 s on moves 11–30, then +0',
    );
    expect(describeIncrements(TIME_CONTROLS.rapid)).toBe('no increment');
  });

  it('validates time control ids', () => {
    for (const id of TIME_CONTROL_IDS) expect(timeControlIdSchema.safeParse(id).success).toBe(true);
    for (const bad of ['blitz', '', 'Standard', 1, null]) {
      expect(timeControlIdSchema.safeParse(bad).success).toBe(false);
    }
  });
});
