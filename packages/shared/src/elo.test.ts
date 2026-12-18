import { describe, expect, it } from 'vitest';
import {
  ELO_FLOOR,
  ELO_START,
  countsForRating,
  eloUpdate,
  expectedScore,
  rateGame,
} from './elo.js';

describe('Elo', () => {
  it('starts everyone at 500', () => {
    expect(ELO_START).toBe(500);
  });

  it('gives ±16 between equal ratings', () => {
    expect(expectedScore(500, 500)).toBe(0.5);
    expect(rateGame(500, 500)).toEqual({ winner: 516, loser: 484 });
  });

  it('gives a 100-point favourite about +12 for a win, and the underdog loses the same', () => {
    // 32 · (1 − 0.6401) = 11.52 → 12
    expect(rateGame(600, 500)).toEqual({ winner: 612, loser: 488 });
  });

  it('gives the underdog more for an upset', () => {
    // 32 · 0.6401 = 20.48 → 20
    expect(rateGame(500, 600)).toEqual({ winner: 520, loser: 580 });
  });

  it('mirrors the two changes', () => {
    for (const [w, l] of [
      [500, 500],
      [812, 433],
      [433, 812],
      [1200, 1190],
    ] as const) {
      const after = rateGame(w, l);
      expect(after.winner - w).toBe(l - after.loser);
    }
  });

  it('never drops below the floor (and then the changes no longer mirror)', () => {
    expect(eloUpdate(ELO_FLOOR, ELO_FLOOR, 0)).toBe(ELO_FLOOR);
    const after = rateGame(120, 110);
    expect(after.loser).toBe(ELO_FLOOR);
    expect(after.winner - 120).toBeGreaterThan(110 - after.loser);
  });
});

describe('countsForRating', () => {
  it('needs a move from both players', () => {
    expect(countsForRating({ X: 1, O: 1 })).toBe(true);
    expect(countsForRating({ X: 3, O: 0 })).toBe(false);
    expect(countsForRating({ X: 0, O: 0 })).toBe(false);
  });
});
