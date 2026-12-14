import { describe, expect, it } from 'vitest';
import {
  GLICKO2_DEFAULT,
  MIN_RD,
  PROVISIONAL_RD,
  formatRating,
  isProvisional,
  rateGame,
  updateGlicko2,
} from './glicko2.js';

describe('Glicko-2', () => {
  it("matches the worked example in Glickman's paper", () => {
    const next = updateGlicko2({ rating: 1500, rd: 200, vol: 0.06 }, [
      { opponent: { rating: 1400, rd: 30 }, score: 1 },
      { opponent: { rating: 1550, rd: 100 }, score: 0 },
      { opponent: { rating: 1700, rd: 300 }, score: 0 },
    ]);
    // Paper: r' = 1464.06, RD' = 151.52, σ' = 0.05999.
    expect(next.rating).toBeCloseTo(1464.06, 1);
    expect(next.rd).toBeCloseTo(151.52, 1);
    expect(Math.abs(next.vol - 0.05999)).toBeLessThan(0.00001);
  });

  it('only widens RD in a period without games', () => {
    const next = updateGlicko2({ rating: 1600, rd: 100, vol: 0.06 }, []);
    expect(next.rating).toBe(1600);
    expect(next.rd).toBeGreaterThan(100);
  });

  it('moves the winner up and the loser down by the same amount for equal players', () => {
    const { winner, loser } = rateGame(GLICKO2_DEFAULT, GLICKO2_DEFAULT);
    expect(winner.rating).toBeGreaterThan(1500);
    expect(loser.rating).toBeLessThan(1500);
    expect(winner.rating - 1500).toBeCloseTo(1500 - loser.rating, 6);
    expect(winner.rd).toBeLessThan(350);
  });

  it('gives less for beating a much weaker player', () => {
    const strong = { rating: 1800, rd: 80, vol: 0.06 };
    const weak = { rating: 1300, rd: 80, vol: 0.06 };
    const upset = rateGame(weak, strong);
    const expected = rateGame(strong, weak);
    expect(upset.winner.rating - 1300).toBeGreaterThan(expected.winner.rating - 1800);
  });

  it('keeps RD above the floor and reaches non-provisional after enough games', () => {
    let a = { ...GLICKO2_DEFAULT };
    let b = { ...GLICKO2_DEFAULT };
    let games = 0;
    while (isProvisional(a.rd) && games < 100) {
      const r = games % 2 === 0 ? rateGame(a, b) : rateGame(b, a);
      [a, b] = games % 2 === 0 ? [r.winner, r.loser] : [r.loser, r.winner];
      games += 1;
    }
    expect(a.rd).toBeLessThanOrEqual(PROVISIONAL_RD);
    expect(games).toBeLessThan(30);
    for (let i = 0; i < 200; i++) ({ winner: a, loser: b } = rateGame(a, b));
    expect(a.rd).toBeGreaterThanOrEqual(MIN_RD);
  });

  it('formats provisional ratings with a question mark', () => {
    expect(formatRating(1500.4, true)).toBe('1500?');
    expect(formatRating(1612.6, false)).toBe('1613');
  });
});
