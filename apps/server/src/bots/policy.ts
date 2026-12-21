import {
  BOARD_SIZE,
  MAX_PIECES,
  findWin,
  other,
  type Cell,
  type GameState,
  type Mark,
} from '@ttt/shared';

/**
 * How ladder bots pick a move. Pure functions on a light position type (no clocks), so the
 * calibration harness can play thousands of games quickly. The same rules as `applyMove`: a cell
 * holding a piece is occupied (even the mover's oldest), the mover's oldest piece vanishes when
 * they place a 4th, and a line wins immediately.
 *
 * A bot sees the whole position including both players' piece order: a human can remember the
 * order too (it's played out in front of them). This never leaves the server.
 */
export interface Pos {
  board: Cell[];
  /** Cells of each player's pieces, oldest first. */
  pieces: Record<Mark, number[]>;
  toMove: Mark;
}

export type Rng = () => number;

export function posOf(state: GameState): Pos {
  return {
    board: [...state.board],
    pieces: { X: [...state.players.X.pieces], O: [...state.players.O.pieces] },
    toMove: state.toMove,
  };
}

export function emptyPos(): Pos {
  return { board: Array<Cell>(BOARD_SIZE).fill(null), pieces: { X: [], O: [] }, toMove: 'X' };
}

export function legalMoves(pos: Pos): number[] {
  const out: number[] = [];
  for (let i = 0; i < BOARD_SIZE; i++) if (pos.board[i] === null) out.push(i);
  return out;
}

/** The mover places on `cell` (must be empty). `won`: that move made a line. */
export function play(pos: Pos, cell: number): { pos: Pos; won: boolean } {
  const mark = pos.toMove;
  const board = [...pos.board];
  const mine = [...pos.pieces[mark]];
  if (mine.length >= MAX_PIECES) {
    const oldest = mine.shift() as number;
    board[oldest] = null;
  }
  board[cell] = mark;
  mine.push(cell);
  const pieces = { ...pos.pieces, [mark]: mine } as Record<Mark, number[]>;
  const won = findWin(board, mark) !== null;
  return { pos: { board, pieces, toMove: won ? mark : other(mark) }, won };
}

/** Cells where the player to move wins at once. */
export function winningMoves(pos: Pos): number[] {
  return legalMoves(pos).filter((c) => play(pos, c).won);
}

/** Moves after which the opponent has no immediate win. */
export function safeMoves(pos: Pos): number[] {
  return legalMoves(pos).filter((c) => {
    const r = play(pos, c);
    return r.won || winningMoves(r.pos).length === 0;
  });
}

/** How well a bot plays. Each chance is per move, 0–1. */
export interface BotStrength {
  /** A plainly random move, without looking at the board at all. */
  random: number;
  /** Seeing a win on the board and taking it. */
  takeWin: number;
  /** Noticing that a move lets the opponent win next turn, and avoiding it. */
  avoidLoss: number;
  /** Looking for moves that set up a win (threats), rather than any reasonable move. */
  plan: number;
}

/**
 * Tuned with `pnpm bots:calibrate` (calibrate.ts) to beat a random mover most of the time and
 * lose most games to a greedy win/block player (~26%) and to a minimax search. The first tuning
 * (about 50/50 with greedy) played too well for a 400–600 ladder, by the owner's playtesting.
 */
export const BASE_STRENGTH: BotStrength = {
  random: 0.08,
  takeWin: 0.85,
  avoidLoss: 0.72,
  plan: 0.5,
};

/** `BASE_STRENGTH` with every error rate scaled by `factor` (> 1 = weaker), clamped to 0–1. */
export function scaledStrength(factor: number, base: BotStrength = BASE_STRENGTH): BotStrength {
  const clamp = (n: number): number => Math.min(1, Math.max(0, n));
  return {
    random: clamp(base.random * factor),
    takeWin: clamp(1 - (1 - base.takeWin) * factor),
    avoidLoss: clamp(1 - (1 - base.avoidLoss) * factor),
    plan: clamp(1 - (1 - base.plan) * factor),
  };
}

const pick = <T>(xs: readonly T[], rng: Rng): T => xs[Math.floor(rng() * xs.length)] as T;

/** Positional score of the mover's move `cell`: threats it creates, plus a little for the centre. */
function score(pos: Pos, cell: number): number {
  const me = pos.toMove;
  const r = play(pos, cell);
  if (r.won) return 100;
  // Wins I'd have next turn if the opponent did nothing (a fork = two of them).
  const again: Pos = { ...r.pos, toMove: me };
  const threats = winningMoves(again).length;
  return threats * 10 + (cell === 4 ? 3 : cell % 2 === 0 ? 1 : 0);
}

/** The bot's move. Always a legal (empty) cell; the position must have one. */
export function chooseMove(pos: Pos, strength: BotStrength, rng: Rng = Math.random): number {
  const moves = legalMoves(pos);
  if (moves.length === 0) throw new Error('no legal move');
  if (rng() < strength.random) return pick(moves, rng);

  const wins = moves.filter((c) => play(pos, c).won);
  if (wins.length > 0 && rng() < strength.takeWin) return pick(wins, rng);

  let candidates = moves;
  if (rng() < strength.avoidLoss) {
    const safe = safeMoves(pos);
    if (safe.length > 0) candidates = safe;
  }
  if (rng() >= strength.plan) return pick(candidates, rng);

  let best: number[] = [];
  let bestScore = -Infinity;
  for (const c of candidates) {
    const s = score(pos, c) + rng() * 4;
    if (s > bestScore) {
      bestScore = s;
      best = [c];
    } else if (s === bestScore) best.push(c);
  }
  return pick(best, rng);
}

// ---------------------------------------------------------------------------
// Reference players for calibration (and tests)
// ---------------------------------------------------------------------------

export function randomMove(pos: Pos, rng: Rng): number {
  return pick(legalMoves(pos), rng);
}

/** Takes a win if there is one, else avoids handing the opponent a win, else random. */
export function greedyMove(pos: Pos, rng: Rng): number {
  const wins = winningMoves(pos);
  if (wins.length > 0) return pick(wins, rng);
  const safe = safeMoves(pos);
  return pick(safe.length > 0 ? safe : legalMoves(pos), rng);
}

const WIN = 1000;

/** Negamax with alpha-beta: positive = good for the player to move. Faster wins score higher. */
function negamax(pos: Pos, depth: number, alpha: number, beta: number): number {
  if (depth === 0) return 0;
  let best = -Infinity;
  for (const c of legalMoves(pos)) {
    const r = play(pos, c);
    const v = r.won ? WIN + depth : -negamax(r.pos, depth - 1, -beta, -alpha);
    if (v > best) best = v;
    if (v > alpha) alpha = v;
    if (alpha >= beta) break;
  }
  return best;
}

/**
 * A depth-limited minimax player (the game has no end without clocks, so "perfect" means it
 * sees every forced win or loss within `depth` plies). Picks randomly among equal moves.
 */
export function minimaxMove(pos: Pos, rng: Rng, depth = 7): number {
  let best: number[] = [];
  let bestScore = -Infinity;
  for (const c of legalMoves(pos)) {
    const r = play(pos, c);
    const v = r.won ? WIN + depth : -negamax(r.pos, depth - 1, -Infinity, Infinity);
    if (v > bestScore) {
      bestScore = v;
      best = [c];
    } else if (v === bestScore) best.push(c);
  }
  return pick(best, rng);
}

/** A small seeded PRNG (mulberry32), for repeatable calibration runs and tests. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
