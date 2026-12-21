import { describe, expect, it } from 'vitest';
import {
  TIME_CONTROLS,
  applyMove,
  createGame,
  nicknameKey,
  nicknameProblem,
  type GameState,
} from '@ttt/shared';
import { thinkMs, MIN_THINK_MS } from './botService.js';
import { playMatch } from './calibration.js';
import { BOT_COUNT, BOT_NAMES, parseBotsEnv } from './config.js';
import {
  BASE_STRENGTH,
  chooseMove,
  emptyPos,
  greedyMove,
  legalMoves,
  minimaxMove,
  play,
  posOf,
  randomMove,
  safeMoves,
  scaledStrength,
  seededRng,
  winningMoves,
  type Pos,
} from './policy.js';

/** A position from piece lists (oldest first). */
function pos(X: number[], O: number[], toMove: 'X' | 'O'): Pos {
  const p = emptyPos();
  for (const c of X) p.board[c] = 'X';
  for (const c of O) p.board[c] = 'O';
  return { ...p, pieces: { X, O }, toMove };
}

/** Random positions reached by random play (not yet won). */
function randomPositions(n: number, seed: number): Pos[] {
  const rng = seededRng(seed);
  const out: Pos[] = [];
  while (out.length < n) {
    let p = emptyPos();
    const plies = 1 + Math.floor(rng() * 14);
    for (let i = 0; i < plies; i++) {
      const r = play(p, randomMove(p, rng));
      if (r.won) break;
      p = r.pos;
      out.push(p);
    }
  }
  return out.slice(0, n);
}

describe('bot move policy', () => {
  it('plays exactly like applyMove, removal included', () => {
    const rng = seededRng(3);
    for (let game = 0; game < 200; game++) {
      let p = emptyPos();
      let g: GameState = createGame(0, TIME_CONTROLS.rapid);
      for (let ply = 0; ply < 40; ply++) {
        const cell = randomMove(p, rng);
        const r = play(p, cell);
        const out = applyMove(g, p.toMove, cell, 0);
        expect(out.ok).toBe(true);
        g = out.state;
        expect(r.pos.board).toEqual(g.board);
        expect(posOf(g).pieces).toEqual(r.pos.pieces);
        expect(r.won).toBe(g.status === 'ended');
        if (r.won) break;
        p = r.pos;
      }
    }
  });

  it('counts the vanishing oldest piece correctly when looking for wins', () => {
    // X's oldest is 1. Placing 5 removes 1 and makes 3-4-5; placing 7 would remove 1 from 1-4-7.
    const p = pos([1, 3, 4], [0, 2, 8], 'X');
    expect(winningMoves(p)).toContain(5);
    expect(winningMoves(p)).not.toContain(7);
    // X's oldest (3) is part of the line it seems to complete: placing 5 is no win.
    expect(winningMoves(pos([3, 4, 0], [1, 2, 6], 'X'))).not.toContain(5);
  });

  it('always picks an empty cell, at every strength', () => {
    const strengths = [BASE_STRENGTH, scaledStrength(0.5), scaledStrength(2), scaledStrength(10)];
    const rng = seededRng(11);
    for (const p of randomPositions(2000, 5)) {
      const legal = legalMoves(p);
      for (const s of strengths) expect(legal).toContain(chooseMove(p, s, rng));
    }
  });

  it('takes an immediate win most of the time, but not always', () => {
    const rng = seededRng(13);
    const withWin = randomPositions(5000, 9).filter((p) => winningMoves(p).length > 0);
    expect(withWin.length).toBeGreaterThan(200);
    let took = 0;
    for (const p of withWin)
      if (winningMoves(p).includes(chooseMove(p, BASE_STRENGTH, rng))) took++;
    const rate = took / withWin.length;
    expect(rate).toBeGreaterThan(0.7);
    expect(rate).toBeLessThan(0.95);
  });

  it('blocks an immediate loss more often than not', () => {
    const rng = seededRng(17);
    const threatened = randomPositions(5000, 21).filter((p) => {
      const safe = safeMoves(p);
      return winningMoves(p).length === 0 && safe.length > 0 && safe.length < legalMoves(p).length;
    });
    expect(threatened.length).toBeGreaterThan(200);
    let safe = 0;
    for (const p of threatened)
      if (safeMoves(p).includes(chooseMove(p, BASE_STRENGTH, rng))) safe++;
    expect(safe / threatened.length).toBeGreaterThan(0.6);
    expect(safe / threatened.length).toBeLessThan(0.9);
  });

  it('calibration: beats random, loses most games to greedy and to minimax', () => {
    const bot = (p: Pos, r: () => number) => chooseMove(p, BASE_STRENGTH, r);
    const vsRandom = playMatch(bot, randomMove, 400, 42);
    expect(vsRandom.a / vsRandom.games).toBeGreaterThan(0.85);
    const vsGreedy = playMatch(bot, greedyMove, 1000, 42);
    expect(vsGreedy.a / vsGreedy.games).toBeGreaterThan(0.18);
    expect(vsGreedy.a / vsGreedy.games).toBeLessThan(0.35);
    const vsMinimax = playMatch(bot, (p, r) => minimaxMove(p, r, 5), 60, 42);
    expect(vsMinimax.b / vsMinimax.games).toBeGreaterThan(0.6);
  });
});

describe('bot think time', () => {
  it('is never instant, and hurries on a low clock (bar the odd hesitation)', () => {
    const rng = seededRng(5);
    let slowOnLowClock = 0;
    for (let i = 0; i < 2000; i++) {
      for (const tc of ['bullet', 'standard', 'rapid'] as const) {
        const ms = thinkMs(tc, 1000 + i * 20, i % 12, rng);
        expect(ms).toBeGreaterThanOrEqual(MIN_THINK_MS);
        expect(ms).toBeLessThan(10_000);
        if (1000 + i * 20 < 3000 && ms > 700) slowOnLowClock++;
      }
    }
    // Hesitations only (about 4% of moves).
    expect(slowOnLowClock).toBeGreaterThan(0);
    expect(slowOnLowClock).toBeLessThan(60);
  });
});

describe('TTT_BOTS', () => {
  it('is on unless 0', () => {
    expect(parseBotsEnv(undefined)).toBe(true);
    expect(parseBotsEnv('')).toBe(true);
    expect(parseBotsEnv('1')).toBe(true);
    expect(parseBotsEnv('0')).toBe(false);
    expect(parseBotsEnv(' 0 ')).toBe(false);
    expect(() => parseBotsEnv('off')).toThrow(/TTT_BOTS/);
  });
});

describe('bot names', () => {
  it('are enough for BOT_COUNT, unique, and all pass the name rules', () => {
    expect(BOT_NAMES.length).toBeGreaterThanOrEqual(BOT_COUNT);
    expect(new Set(BOT_NAMES.map(nicknameKey)).size).toBe(BOT_NAMES.length);
    for (const name of BOT_NAMES) expect(nicknameProblem(name), name).toBeNull();
  });
});
