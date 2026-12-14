import { BOARD_SIZE, MAX_PIECES, findWin, other, type Cell, type Mark } from './rules.js';
import {
  DEFAULT_TIME_CONTROL,
  TIME_CONTROLS,
  incrementForMove,
  type TimeControl,
} from './timeControl.js';

export type EndReason = 'line' | 'timeout' | 'resign' | 'abandon';

export interface GameResult {
  winner: Mark;
  reason: EndReason;
  line?: [number, number, number];
}

export interface PlayerState {
  /** Clock value as of `turnStartedAt` (for the player to move) or as of their last move. */
  remainingMs: number;
  movesMade: number;
  /** Cells holding this player's pieces, oldest first. Never sent to clients. */
  pieces: number[];
}

export interface LastMove {
  by: Mark;
  cell: number;
  removed: number | null;
}

export interface GameState {
  /** The time control this game is played under (start clock and increment schedule). */
  timeControl: TimeControl;
  board: Cell[];
  players: Record<Mark, PlayerState>;
  toMove: Mark;
  /** Timestamp (ms) at which the current mover's clock started running. */
  turnStartedAt: number;
  status: 'playing' | 'ended';
  result: GameResult | null;
  lastMove: LastMove | null;
}

export type MoveError = 'GAME_OVER' | 'NOT_YOUR_TURN' | 'OCCUPIED' | 'INVALID_CELL';

export type MoveOutcome =
  { ok: true; state: GameState } | { ok: false; error: MoveError; state: GameState };

export function createGame(
  startedAt: number,
  timeControl: TimeControl = TIME_CONTROLS[DEFAULT_TIME_CONTROL],
): GameState {
  const player = (): PlayerState => ({
    remainingMs: timeControl.initialMs,
    movesMade: 0,
    pieces: [],
  });
  return {
    timeControl,
    board: Array<Cell>(BOARD_SIZE).fill(null),
    players: { X: player(), O: player() },
    toMove: 'X',
    turnStartedAt: startedAt,
    status: 'playing',
    result: null,
    lastMove: null,
  };
}

/** A player's clock as it reads at `now` (only the player to move is ticking). */
export function remainingAt(state: GameState, mark: Mark, now: number): number {
  const p = state.players[mark];
  if (state.status !== 'playing' || state.toMove !== mark) return p.remainingMs;
  return Math.max(0, p.remainingMs - (now - state.turnStartedAt));
}

/** Milliseconds until the player to move flags, or null if the game is over. */
export function msUntilTimeout(state: GameState, now: number): number | null {
  if (state.status !== 'playing') return null;
  return remainingAt(state, state.toMove, now);
}

function cloneState(state: GameState): GameState {
  return {
    ...state,
    board: [...state.board],
    players: {
      X: { ...state.players.X, pieces: [...state.players.X.pieces] },
      O: { ...state.players.O, pieces: [...state.players.O.pieces] },
    },
  };
}

/** Ends the game with `loser` losing for `reason`, freezing the running clock at `now`. */
function endGame(state: GameState, loser: Mark, reason: EndReason, now: number): GameState {
  if (state.status !== 'playing') return state;
  const next = cloneState(state);
  const mover = next.toMove;
  next.players[mover].remainingMs = reason === 'timeout' ? 0 : remainingAt(state, mover, now);
  next.status = 'ended';
  next.result = { winner: other(loser), reason };
  return next;
}

/** If the player to move has run out of time at `now`, returns the ended state. */
export function checkTimeout(state: GameState, now: number): GameState {
  if (state.status !== 'playing') return state;
  if (remainingAt(state, state.toMove, now) > 0) return state;
  return endGame(state, state.toMove, 'timeout', now);
}

export function resign(state: GameState, mark: Mark, now: number): GameState {
  const settled = checkTimeout(state, now);
  return endGame(settled, mark, 'resign', now);
}

export function abandon(state: GameState, mark: Mark, now: number): GameState {
  const settled = checkTimeout(state, now);
  return endGame(settled, mark, 'abandon', now);
}

/**
 * Applies `mark` placing on `cell` at time `now`. Resolution order:
 * timeout check → validate empty (oldest piece still counts as occupied) → remove oldest if at
 * the piece limit → place → check win → if no win, add increment and pass the turn.
 */
export function applyMove(state: GameState, mark: Mark, cell: number, now: number): MoveOutcome {
  const settled = checkTimeout(state, now);
  if (settled.status !== 'playing') return { ok: false, error: 'GAME_OVER', state: settled };
  if (settled.toMove !== mark) return { ok: false, error: 'NOT_YOUR_TURN', state: settled };
  if (!Number.isInteger(cell) || cell < 0 || cell >= BOARD_SIZE) {
    return { ok: false, error: 'INVALID_CELL', state: settled };
  }
  if (settled.board[cell] !== null) return { ok: false, error: 'OCCUPIED', state: settled };

  const next = cloneState(settled);
  const me = next.players[mark];
  me.remainingMs = remainingAt(settled, mark, now);
  me.movesMade += 1;

  let removed: number | null = null;
  if (me.pieces.length >= MAX_PIECES) {
    removed = me.pieces.shift() ?? null;
    if (removed !== null) next.board[removed] = null;
  }
  next.board[cell] = mark;
  me.pieces.push(cell);
  next.lastMove = { by: mark, cell, removed };

  const line = findWin(next.board, mark);
  if (line) {
    next.status = 'ended';
    next.result = { winner: mark, reason: 'line', line };
    return { ok: true, state: next };
  }

  me.remainingMs += incrementForMove(next.timeControl, me.movesMade);
  next.toMove = other(mark);
  next.turnStartedAt = now;
  return { ok: true, state: next };
}
