import { emptyPos, play, seededRng, type Pos, type Rng } from './policy.js';

/** A player in a calibration match: picks a move for the player to move. */
export type Player = (pos: Pos, rng: Rng) => number;

export interface MatchResult {
  games: number;
  /** Games won by player A / B. */
  a: number;
  b: number;
  /** Still going after `maxPlies` (no clocks here; in a real game a clock would decide). */
  unfinished: number;
}

/**
 * Plays `games` games between A and B with no clocks, alternating who plays X (who moves first).
 * Seeded, so the same arguments always give the same numbers.
 */
export function playMatch(
  a: Player,
  b: Player,
  games: number,
  seed = 1,
  maxPlies = 200,
): MatchResult {
  const rng = seededRng(seed);
  const out: MatchResult = { games, a: 0, b: 0, unfinished: 0 };
  for (let g = 0; g < games; g++) {
    const aIsX = g % 2 === 0;
    let pos = emptyPos();
    let done = false;
    for (let ply = 0; ply < maxPlies && !done; ply++) {
      const aToMove = (pos.toMove === 'X') === aIsX;
      const cell = (aToMove ? a : b)(pos, rng);
      const r = play(pos, cell);
      if (r.won) {
        if (aToMove) out.a += 1;
        else out.b += 1;
        done = true;
      }
      pos = r.pos;
    }
    if (!done) out.unfinished += 1;
  }
  return out;
}
