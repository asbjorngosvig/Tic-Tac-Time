export type Mark = 'X' | 'O';
export type Cell = Mark | null;

export const BOARD_SIZE = 9;
export const MAX_PIECES = 3;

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

/** Returns the winning line for `mark`, if any. */
export function findWin(board: readonly Cell[], mark: Mark): [number, number, number] | null {
  for (const [a, b, c] of WIN_LINES) {
    if (board[a] === mark && board[b] === mark && board[c] === mark) return [a, b, c];
  }
  return null;
}
