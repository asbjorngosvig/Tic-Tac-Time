import { describe, expect, it } from 'vitest';
import {
  abandon,
  applyMove,
  checkTimeout,
  createGame,
  msUntilTimeout,
  remainingAt,
  resign,
  type GameState,
} from './game.js';
import { WIN_LINES, findWin, type Cell, type Mark } from './rules.js';
import { TIME_CONTROLS, incrementForMove } from './timeControl.js';

const standard = TIME_CONTROLS.standard;

/** Plays moves alternately starting with X, `stepMs` apart. Throws on any rejected move. */
function play(cells: number[], stepMs = 100, start = 0): { state: GameState; now: number } {
  let state = createGame(start);
  let now = start;
  for (const cell of cells) {
    now += stepMs;
    const out = applyMove(state, state.toMove, cell, now);
    if (!out.ok) throw new Error(`move ${cell} rejected: ${out.error}`);
    state = out.state;
  }
  return { state, now };
}

describe('win detection', () => {
  it.each(WIN_LINES.map((l) => [l]))('detects line %j', (line) => {
    for (const mark of ['X', 'O'] as Mark[]) {
      const board: Cell[] = Array<Cell>(9).fill(null);
      for (const i of line) board[i] = mark;
      expect(findWin(board, mark)).toEqual(line);
      expect(findWin(board, mark === 'X' ? 'O' : 'X')).toBeNull();
    }
  });

  it('does not report a win for a non-line', () => {
    const board: Cell[] = ['X', 'X', null, null, null, 'X', null, null, null];
    expect(findWin(board, 'X')).toBeNull();
  });

  it('ends the game when a move completes a line', () => {
    // X: 0, 1, 2 — O: 3, 4
    const { state } = play([0, 3, 1, 4, 2]);
    expect(state.status).toBe('ended');
    expect(state.result).toEqual({ winner: 'X', reason: 'line', line: [0, 1, 2] });
  });
});

describe('rolling pieces', () => {
  it('removes the oldest piece when placing a 4th', () => {
    // X: 0, 1, 8 — O: 3, 4, 6 (no lines), then X places 5 → oldest (0) disappears.
    const { state } = play([0, 3, 1, 4, 8, 6, 5]);
    expect(state.status).toBe('playing');
    expect(state.board[0]).toBeNull();
    expect(state.board[5]).toBe('X');
    expect(state.players.X.pieces).toEqual([1, 8, 5]);
    expect(state.lastMove).toEqual({ by: 'X', cell: 5, removed: 0 });
    expect(state.board.filter((c) => c === 'X')).toHaveLength(3);
  });

  it('never lets a player exceed 3 pieces', () => {
    const { state } = play([0, 3, 1, 4, 8, 6, 5, 7]);
    expect(state.board.filter((c) => c === 'X')).toHaveLength(3);
    expect(state.board.filter((c) => c === 'O')).toHaveLength(3);
    expect(state.board[3]).toBeNull(); // O's oldest removed
  });

  it('treats the about-to-vanish oldest piece as occupied', () => {
    const { state, now } = play([0, 3, 1, 4, 8, 6]);
    const out = applyMove(state, 'X', 0, now + 100);
    expect(out).toMatchObject({ ok: false, error: 'OCCUPIED' });
    expect(out.state.board[0]).toBe('X');
    expect(out.state.toMove).toBe('X');
  });

  it('detects a win formed right after the oldest piece is removed', () => {
    // X: 6, 0, 1 — O: 4, 8, 5. X plays 2: removes 6, completes 0-1-2.
    const { state } = play([6, 4, 0, 8, 1, 5, 2]);
    expect(state.lastMove).toEqual({ by: 'X', cell: 2, removed: 6 });
    expect(state.board[6]).toBeNull();
    expect(state.result).toEqual({ winner: 'X', reason: 'line', line: [0, 1, 2] });
  });
});

describe('move validation', () => {
  it('rejects out-of-turn moves', () => {
    const out = applyMove(createGame(0), 'O', 4, 100);
    expect(out).toMatchObject({ ok: false, error: 'NOT_YOUR_TURN' });
  });

  it('rejects occupied cells', () => {
    const { state, now } = play([4]);
    expect(applyMove(state, 'O', 4, now + 1)).toMatchObject({ ok: false, error: 'OCCUPIED' });
  });

  it('rejects out-of-range cells', () => {
    for (const cell of [-1, 9, 1.5, Number.NaN]) {
      expect(applyMove(createGame(0), 'X', cell, 1)).toMatchObject({
        ok: false,
        error: 'INVALID_CELL',
      });
    }
  });

  it('rejects moves after the game has ended', () => {
    const { state, now } = play([0, 3, 1, 4, 2]);
    expect(applyMove(state, 'O', 5, now + 1)).toMatchObject({ ok: false, error: 'GAME_OVER' });
  });
});

describe('clocks and increments', () => {
  it('follows the increment schedule per player move number', () => {
    expect(incrementForMove(standard, 1)).toBe(2000);
    expect(incrementForMove(standard, 10)).toBe(2000);
    expect(incrementForMove(standard, 11)).toBe(1000);
    expect(incrementForMove(standard, 30)).toBe(1000);
    expect(incrementForMove(standard, 31)).toBe(0);
    expect(incrementForMove(standard, 100)).toBe(0);
  });

  it('deducts elapsed time and adds the increment after a move', () => {
    let state = createGame(0);
    const out = applyMove(state, 'X', 4, 3000);
    expect(out.ok).toBe(true);
    state = out.state;
    expect(state.players.X.remainingMs).toBe(10_000 - 3000 + 2000);
    expect(state.toMove).toBe('O');
    expect(state.turnStartedAt).toBe(3000);
    // O's clock was not running during X's turn.
    expect(state.players.O.remainingMs).toBe(10_000);
    expect(remainingAt(state, 'O', 4000)).toBe(9000);
    expect(remainingAt(state, 'X', 4000)).toBe(9000);
  });

  /** A state where X has already made `movesMade` moves and it is X's turn. */
  function xToMoveAfter(movesMade: number): GameState {
    const state = createGame(0);
    state.players.X.movesMade = movesMade;
    return state;
  }

  it.each([
    [9, 10, 2000],
    [10, 11, 1000],
    [29, 30, 1000],
    [30, 31, 0],
  ])('after %i moves, move %i adds %i ms', (before, moveNo, inc) => {
    const out = applyMove(xToMoveAfter(before), 'X', 4, 1000);
    expect(out.ok).toBe(true);
    expect(out.state.players.X.movesMade).toBe(moveNo);
    expect(out.state.players.X.remainingMs).toBe(10_000 - 1000 + inc);
  });

  it('uses each player’s own move count, not the global count', () => {
    // After 10 X moves and 10 O moves (20 global), X's next move is X's 11th → +1 s.
    const state = createGame(0);
    state.players.X.movesMade = 10;
    state.players.O.movesMade = 10;
    const out = applyMove(state, 'X', 4, 0);
    expect(out.state.players.X.remainingMs).toBe(11_000);
  });

  it('adds no increment on a winning move', () => {
    const { state, now } = play([0, 3, 1, 4], 1000); // X has used 2 s, gained 4 s
    expect(state.players.X.remainingMs).toBe(12_000);
    const out = applyMove(state, 'X', 2, now + 1500);
    expect(out.state.result?.reason).toBe('line');
    expect(out.state.players.X.remainingMs).toBe(12_000 - 1500);
    expect(out.state.toMove).toBe('X');
  });
});

describe('timeout', () => {
  it('does not flag before the clock reaches zero', () => {
    const state = createGame(0);
    expect(checkTimeout(state, 9999).status).toBe('playing');
    expect(msUntilTimeout(state, 9999)).toBe(1);
  });

  it('flags the player to move when their clock reaches zero', () => {
    const state = checkTimeout(createGame(0), 10_000);
    expect(state.status).toBe('ended');
    expect(state.result).toEqual({ winner: 'O', reason: 'timeout' });
    expect(state.players.X.remainingMs).toBe(0);
    expect(msUntilTimeout(state, 10_000)).toBeNull();
  });

  it('rejects a move that arrives after the clock ran out and ends the game', () => {
    const { state, now } = play([4], 1000); // O to move, O has 10 s
    const out = applyMove(state, 'O', 0, now + 10_001);
    expect(out).toMatchObject({ ok: false, error: 'GAME_OVER' });
    expect(out.state.result).toEqual({ winner: 'X', reason: 'timeout' });
  });

  it('flags the right player after increments', () => {
    const { state, now } = play([4], 1000); // X now has 11 s, O to move with 10 s
    expect(checkTimeout(state, now + 9999).status).toBe('playing');
    expect(checkTimeout(state, now + 10_000).result?.winner).toBe('X');
  });
});

describe('resign and abandon', () => {
  it('resigning gives the win to the opponent and freezes the clock', () => {
    const state = resign(createGame(0), 'X', 4000);
    expect(state.result).toEqual({ winner: 'O', reason: 'resign' });
    expect(state.players.X.remainingMs).toBe(6000);
  });

  it('the player not to move can resign too', () => {
    const state = resign(createGame(0), 'O', 1000);
    expect(state.result).toEqual({ winner: 'X', reason: 'resign' });
  });

  it('abandonment ends the game', () => {
    expect(abandon(createGame(0), 'O', 1000).result).toEqual({ winner: 'X', reason: 'abandon' });
  });

  it('resigning after a flag keeps the timeout result', () => {
    const state = resign(createGame(0), 'O', 20_000);
    expect(state.result).toEqual({ winner: 'O', reason: 'timeout' });
  });
});
