/**
 * Basic Elo, one rating per time control. Everyone starts at 500; K = 32 for everyone; ratings
 * are whole numbers and never drop below 100. Pure functions, no I/O.
 */

export const ELO_START = 500;
export const ELO_K = 32;
export const ELO_FLOOR = 100;

/** Expected score of a player rated `a` against one rated `b` (0..1). */
export function expectedScore(a: number, b: number): number {
  return 1 / (1 + 10 ** ((b - a) / 400));
}

/** New rating after one game: `score` is 1 for a win, 0 for a loss. Rounded, floored. */
export function eloUpdate(rating: number, opponent: number, score: 0 | 1): number {
  const next = Math.round(rating + ELO_K * (score - expectedScore(rating, opponent)));
  return Math.max(ELO_FLOOR, next);
}

/**
 * A rated game counts only if both players made at least one move. Like an aborted game on a
 * chess site: a player who never moved (away when the match opened, flagged before the first
 * move) neither loses nor gains rating. The result itself stands.
 */
export function countsForRating(movesMade: { X: number; O: number }): boolean {
  return movesMade.X > 0 && movesMade.O > 0;
}

/** Both new ratings after a decided game. The changes mirror each other unless the floor kicks in. */
export function rateGame(winner: number, loser: number): { winner: number; loser: number } {
  return { winner: eloUpdate(winner, loser, 1), loser: eloUpdate(loser, winner, 0) };
}
