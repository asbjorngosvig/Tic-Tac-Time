export type Mark = 'X' | 'O';
export type Cell = Mark | null;

export const BOARD_SIZE = 9;
export const MAX_PIECES = 3;
export const INITIAL_CLOCK_MS = 10_000;

export const WIN_LINES: readonly (readonly [number, number, number])[] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

export function other(mark: Mark): Mark {
  return mark === 'X' ? 'O' : 'X';
}

/**
 * Increment for a player's n-th move (counted per player, starting at 1).
 * Moves 1–10: +2 s, moves 11–30: +1 s, move 31 onward: +0 s.
 */
export function incrementForMove(playerMoveNumber: number): number {
  if (playerMoveNumber <= 10) return 2000;
  if (playerMoveNumber <= 30) return 1000;
  return 0;
}

/** Returns the winning line for `mark`, if any. */
export function findWin(board: readonly Cell[], mark: Mark): [number, number, number] | null {
  for (const [a, b, c] of WIN_LINES) {
    if (board[a] === mark && board[b] === mark && board[c] === mark) return [a, b, c];
  }
  return null;
}
