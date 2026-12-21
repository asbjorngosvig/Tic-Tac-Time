#!/usr/bin/env node
// Self-play rule checker: starts the production build locally, lets bots play hundreds of games
// against each other (link rooms and quick-match pairs, every time control, resigns, rematches,
// clock pressure, timeouts, abandonment) and checks every `room:state` the clients receive
// against an independent model of the rules in CLAUDE.md. It also fuzzes the socket API with
// garbage and out-of-order requests. Nothing from the server's own game logic is imported.
//
//   pnpm selfplay                      # ~320 games, builds first if apps/server/dist is missing
//   pnpm selfplay --games 60 --concurrency 6 --seed 42
//
// Local only: it starts its own server (TTT_LOADTEST=1, scratch DB) and refuses non-local --url.

import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

// socket.io-client is a dependency of the client app (pnpm doesn't hoist it to the root).
const require = createRequire(new URL('../apps/client/package.json', import.meta.url));
const { io } = require('socket.io-client');
const ROOT = fileURLToPath(new URL('..', import.meta.url));

const HELP = `Usage: pnpm selfplay [options]

  --games <n>          games to play (default 320)
  --concurrency <n>    rooms playing at once (default 10)
  --abandons <n>       extra rapid games where a player disconnects for good (default 3, ~35 s each)
  --port <n>           port for the local server (default 3997; the next free one is used)
  --url <url>          use an already running LOCAL server instead (needs TTT_LOADTEST=1 and
                       TTT_BOTS=0)
  --tolerance <ms>     how late a flag or forfeit may be called (default 150)
  --seed <n>           seed for the bots' choices (timing still varies)
  --build              run \`pnpm build\` first (also done when apps/server/dist is missing)
  -h, --help           show this help
`;

const { values: args } = parseArgs({
  options: {
    games: { type: 'string', default: '320' },
    concurrency: { type: 'string', default: '10' },
    abandons: { type: 'string', default: '3' },
    port: { type: 'string', default: '3997' },
    url: { type: 'string' },
    tolerance: { type: 'string', default: '150' },
    seed: { type: 'string' },
    build: { type: 'boolean', default: false },
    // Checker self-test: run a (mutated) copy of the server bundle instead of apps/server/dist.
    entry: { type: 'string' },
    help: { type: 'boolean', short: 'h', default: false },
  },
});
if (args.help) {
  process.stdout.write(HELP);
  process.exit(0);
}
const int = (name, min) => {
  const v = Number(args[name]);
  if (!Number.isInteger(v) || v < min) {
    console.error(`--${name} must be a whole number ≥ ${min}, got "${args[name]}"`);
    process.exit(2);
  }
  return v;
};
const TARGET_GAMES = int('games', 1);
const CONCURRENCY = int('concurrency', 1);
const ABANDONS = int('abandons', 0);
const TOLERANCE = int('tolerance', 1);
const SEED = args.seed !== undefined ? int('seed', 0) : randomBytes(4).readUInt32LE(0);

// ---------------------------------------------------------------------------
// Seeded randomness (choices only; network timing still varies run to run)
// ---------------------------------------------------------------------------

let rngState = SEED >>> 0;
function rng() {
  // mulberry32
  rngState = (rngState + 0x6d2b79f5) >>> 0;
  let t = rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (arr) => arr[Math.floor(rng() * arr.length)];
const between = (lo, hi) => lo + rng() * (hi - lo);
const weighted = (entries) => {
  const total = entries.reduce((a, [, w]) => a + w, 0);
  let r = rng() * total;
  for (const [v, w] of entries) if ((r -= w) < 0) return v;
  return entries.at(-1)[0];
};
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

// ---------------------------------------------------------------------------
// Reference rules, written from CLAUDE.md (deliberately not imported from packages/shared)
// ---------------------------------------------------------------------------

const LINES = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]]; // prettier-ignore
/** Start clock and increment by the player's OWN move number (1-based). */
const RULES = {
  bullet: { initialMs: 5_000, inc: (n) => (n <= 10 ? 1000 : 0) },
  standard: { initialMs: 10_000, inc: (n) => (n <= 10 ? 2000 : n <= 30 ? 1000 : 0) },
  rapid: { initialMs: 30_000, inc: () => 0 },
};
const TCS = Object.keys(RULES);
const MAX_PIECES = 3;
const FORFEIT_MS = 30_000;
const other = (m) => (m === 'X' ? 'O' : 'X');
const lineOf = (board, m) => LINES.find((l) => l.every((c) => board[c] === m)) ?? null;
const empties = (board) => board.flatMap((c, i) => (c === null ? [i] : []));
const sameLine = (a, b) => Array.isArray(a) && a.length === 3 && a.every((c, i) => c === b[i]);

const ERROR_CODES = new Set([
  'GAME_OVER', 'NOT_YOUR_TURN', 'OCCUPIED', 'INVALID_CELL', 'INVALID_PAYLOAD', 'ROOM_NOT_FOUND',
  'NOT_IN_ROOM', 'NOT_A_PLAYER', 'NOT_PLAYING', 'NOT_ENDED', 'LOCKED', 'IN_GAME',
  'NICKNAME_INVALID', 'NICKNAME_UNAVAILABLE', 'NAME_REGISTERED', 'NAME_IN_USE', 'NO_NAME',
  'ALREADY_REGISTERED', 'NOT_REGISTERED', 'PASSWORD_TOO_SHORT', 'BAD_LOGIN', 'RATE_LIMITED',
  'SERVER_BUSY', 'PLAYER_NOT_FOUND', 'SERVER_ERROR',
]); // prettier-ignore

// Every key a snapshot may carry. Anything else (e.g. a piece list) could leak placement order.
const KEYS = {
  snapshot: [
    'roomId', 'seq', 'timeControl', 'serverNow', 'phase', 'countdownEndsAt', 'players', 'board',
    'toMove', 'turnStartedAt', 'lastMove', 'result', 'rematch', 'gameNumber', 'forfeitMs',
    'matched', 'rated', 'ratingVoid', 'ratingChange',
  ], // prettier-ignore
  player: [
    'seat', 'joined', 'connected', 'disconnectedAt', 'remainingMs', 'movesMade', 'pieceCount',
    'profile',
  ], // prettier-ignore
  profile: ['name', 'registered', 'rating'],
  lastMove: ['by', 'cell', 'removed'],
  result: ['winner', 'reason', 'line'],
  rematch: ['p1', 'p2'],
  ratingChange: ['X', 'O'],
  rating: ['before', 'after'],
};
const SUSPICIOUS_KEY = /piece(?!Count)|order|oldest|queue|history|placed|sequence/i;

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

const t0 = Date.now();
const stats = {
  snapshots: 0,
  transitions: 0,
  movesChecked: 0,
  removalsChecked: 0,
  incrementsChecked: 0,
  winningMovesChecked: 0,
  winningMovesWithScheduledInc: 0,
  rematchSwapsChecked: 0,
  acks: 0,
  ackTimeouts: 0,
  movesSent: 0,
  lateMovesRejected: 0,
  flagLateness: [],
  forfeitLateness: [],
  games: {}, // `${tc}/${source}` → count
  reasons: {}, // reason → count
  firstXisP1: [0, 0],
  probes: {}, // kind → { sent, expected, raced }
  fuzzCalls: 0,
  rooms: 0,
};
let gamesDone = 0;
const violations = new Map(); // type → { count, examples }
const seenViolation = new Set();
const traces = new Map(); // roomId → recent events
const lastTracedSeq = new Map();

const ms = () => String(Date.now() - t0).padStart(7);
function trace(roomId, line) {
  if (!roomId) return;
  let t = traces.get(roomId);
  if (!t) traces.set(roomId, (t = []));
  t.push(`${ms()} ${line}`);
  if (t.length > 60) t.shift();
}
const boardStr = (b) => b.map((c) => c ?? '.').join('');
function brief(s) {
  if (!s) return null;
  const p = (m) =>
    `${m}:${s.players[m].seat} rem ${s.players[m].remainingMs} moves ${s.players[m].movesMade} ` +
    `pc ${s.players[m].pieceCount}${s.players[m].connected ? '' : ' OFFLINE'}`;
  return (
    `seq ${s.seq} ${s.phase} g${s.gameNumber} ${s.timeControl} board ${boardStr(s.board)} ` +
    `toMove ${s.toMove} tsa ${s.turnStartedAt} now ${s.serverNow} | ${p('X')} | ${p('O')}` +
    (s.lastMove
      ? ` | last ${s.lastMove.by}@${s.lastMove.cell} removed ${s.lastMove.removed}`
      : '') +
    (s.result
      ? ` | result ${s.result.winner} by ${s.result.reason}${s.result.line ? ` ${s.result.line}` : ''}`
      : '')
  );
}
function traceSnapshot(s) {
  if ((lastTracedSeq.get(s.roomId) ?? -1) >= s.seq) return;
  lastTracedSeq.set(s.roomId, s.seq);
  trace(s.roomId, `state ${brief(s)}`);
}

/** Records a rule violation once per (type, room, seq), however many clients saw it. */
function violate(type, message, ctx = {}) {
  const key = `${type}|${ctx.roomId ?? ''}|${ctx.seq ?? message}`;
  if (seenViolation.has(key)) return;
  seenViolation.add(key);
  let v = violations.get(type);
  if (!v) violations.set(type, (v = { count: 0, examples: [] }));
  v.count++;
  if (v.examples.length < 3) {
    v.examples.push({
      message,
      roomId: ctx.roomId,
      game: ctx.game,
      seq: ctx.seq,
      prev: brief(ctx.prev),
      cur: brief(ctx.cur),
      extra: ctx.extra,
      trace: ctx.roomId ? [...(traces.get(ctx.roomId) ?? [])].slice(-30) : undefined,
    });
  }
  if (v.count === 1) console.log(`  ✗ ${type}: ${message}${ctx.roomId ? ` [${ctx.roomId}]` : ''}`);
  if (ctx.roomId) trace(ctx.roomId, `VIOLATION ${type}: ${message}`);
}

/** Each check is seen by every client in the room; count it once per (room, seq). */
const counted = new Set();
function countOnce(stat, s, value) {
  const key = `${stat}|${s.roomId}|${s.seq}`;
  if (counted.has(key)) return;
  counted.add(key);
  if (Array.isArray(stats[stat])) stats[stat].push(value);
  else stats[stat]++;
}

function probe(kind, outcome) {
  const p = (stats.probes[kind] ??= { sent: 0, expected: 0, raced: 0 });
  p.sent++;
  if (outcome === 'expected') p.expected++;
  else if (outcome === 'raced') p.raced++;
}

// Shared intent records: what the bots did on purpose, so the checker can verify the result.
const resignIntent = new Map(); // `${roomId}:${game}` → mark that resigned
const abandonIntent = new Map(); // `${roomId}:${game}` → mark that left for good

// ---------------------------------------------------------------------------
// Per-client snapshot checker (independent reference model)
// ---------------------------------------------------------------------------

function checkKeys(obj, allowed, where, ctx) {
  if (obj === null || typeof obj !== 'object') return;
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) violate('LEAK_UNKNOWN_KEY', `unexpected key "${where}.${k}"`, ctx);
  }
}
function scanSuspicious(value, path, ctx) {
  if (value === null || typeof value !== 'object') return;
  for (const [k, v] of Object.entries(value)) {
    if (SUSPICIOUS_KEY.test(k)) violate('LEAK_SUSPICIOUS_KEY', `key "${path}.${k}"`, ctx);
    scanSuspicious(v, `${path}.${k}`, ctx);
  }
}

class Checker {
  constructor(label) {
    this.label = label;
    this.lastSeq = -1;
    this.prev = null;
    this.queue = null; // { X: cells oldest first, O: … } for the current game
    this.synced = false;
    this.lockedTc = null;
    this.lastGameXSeat = null; // [gameNumber, seat that played X]
  }

  observe(s, via) {
    stats.snapshots++;
    const ctx = { roomId: s?.roomId, game: s?.gameNumber, seq: s?.seq, cur: s };
    if (!s || typeof s !== 'object' || !Array.isArray(s.board) || !s.players) {
      violate('MALFORMED_SNAPSHOT', `${this.label}: ${JSON.stringify(s).slice(0, 200)}`, ctx);
      return;
    }
    traceSnapshot(s);
    this.checkShape(s, ctx);
    if (via === 'broadcast') {
      if (s.seq <= this.lastSeq) {
        violate('SEQ_NOT_INCREASING', `${this.label}: seq ${s.seq} after ${this.lastSeq}`, ctx);
      }
      this.lastSeq = Math.max(this.lastSeq, s.seq);
    }
    if (this.prev && s.seq <= this.prev.seq) return; // duplicate (join ack) or stale
    this.checkStatic(s, ctx);
    if (this.prev) {
      stats.transitions++;
      this.checkTransition(this.prev, s, { ...ctx, prev: this.prev });
    } else if (s.phase === 'playing') {
      // Joined mid-game: the order is known only if no one has moved yet.
      this.startModel(s.players.X.movesMade === 0 && s.players.O.movesMade === 0);
    }
    this.prev = s;
  }

  startModel(synced) {
    this.queue = { X: [], O: [] };
    this.synced = synced;
  }

  checkShape(s, ctx) {
    checkKeys(s, KEYS.snapshot, 'snapshot', ctx);
    for (const m of ['X', 'O']) {
      const p = s.players[m];
      checkKeys(p, KEYS.player, `players.${m}`, ctx);
      checkKeys(p?.profile, KEYS.profile, `players.${m}.profile`, ctx);
    }
    checkKeys(s.lastMove, KEYS.lastMove, 'lastMove', ctx);
    checkKeys(s.result, KEYS.result, 'result', ctx);
    checkKeys(s.rematch, KEYS.rematch, 'rematch', ctx);
    checkKeys(s.ratingChange, KEYS.ratingChange, 'ratingChange', ctx);
    for (const m of ['X', 'O']) checkKeys(s.ratingChange?.[m], KEYS.rating, `ratingChange`, ctx);
    scanSuspicious(s, 'snapshot', ctx);
  }

  checkStatic(s, ctx) {
    const rules = RULES[s.timeControl];
    if (!rules) return violate('BAD_TIME_CONTROL', `timeControl ${s.timeControl}`, ctx);
    if (s.board.length !== 9 || s.board.some((c) => c !== null && c !== 'X' && c !== 'O')) {
      violate('BAD_BOARD', `board ${JSON.stringify(s.board)}`, ctx);
    }
    if (s.phase !== 'waiting' || s.gameNumber > 0) {
      this.lockedTc ??= s.timeControl;
      if (s.timeControl !== this.lockedTc) {
        violate('TIME_CONTROL_CHANGED', `${this.lockedTc} → ${s.timeControl}`, ctx);
      }
    }
    for (const m of ['X', 'O']) {
      const p = s.players[m];
      const onBoard = s.board.filter((c) => c === m).length;
      if (!Number.isFinite(p.remainingMs) || p.remainingMs < 0) {
        violate('NEGATIVE_CLOCK', `${m} remainingMs ${p.remainingMs}`, ctx);
      }
      if (onBoard > MAX_PIECES) violate('TOO_MANY_PIECES', `${m} has ${onBoard} on the board`, ctx);
      if (p.pieceCount !== onBoard) {
        violate('PIECECOUNT_MISMATCH', `${m} pieceCount ${p.pieceCount}, board ${onBoard}`, ctx);
      }
      const gameExists = s.phase === 'playing' || s.phase === 'ended';
      if (gameExists && p.pieceCount !== Math.min(p.movesMade, MAX_PIECES)) {
        violate(
          'PIECECOUNT_VS_MOVES',
          `${m} ${p.pieceCount} pieces after ${p.movesMade} moves`,
          ctx,
        );
      }
      if (!gameExists && (p.movesMade !== 0 || p.remainingMs !== rules.initialMs)) {
        violate(
          'PREGAME_STATE',
          `${m} before the game: ${p.movesMade} moves ${p.remainingMs} ms`,
          ctx,
        );
      }
    }
    if (s.phase === 'playing') {
      if (s.turnStartedAt === null || s.result !== null) {
        violate('PLAYING_SHAPE', 'playing without turnStartedAt or with a result', ctx);
      }
      for (const m of ['X', 'O']) {
        if (lineOf(s.board, m)) violate('LINE_BUT_PLAYING', `${m} has a line, game goes on`, ctx);
        if (s.players[m].remainingMs <= 0) violate('ZERO_CLOCK_PLAYING', `${m} at 0`, ctx);
      }
      const dx = s.players.X.movesMade - s.players.O.movesMade;
      if (!((s.toMove === 'X' && dx === 0) || (s.toMove === 'O' && dx === 1))) {
        violate('TURN_ORDER', `toMove ${s.toMove} with X ${dx >= 0 ? '+' : ''}${dx} moves`, ctx);
      }
    } else if (s.phase === 'ended') {
      const r = s.result;
      if (!r || s.turnStartedAt !== null) {
        return violate('ENDED_SHAPE', 'ended without result or with turnStartedAt', ctx);
      }
      if (!['X', 'O'].includes(r.winner)) violate('BAD_WINNER', `winner ${r.winner}`, ctx);
      if (!['line', 'timeout', 'resign', 'abandon'].includes(r.reason)) {
        violate('BAD_END_REASON', `reason ${r.reason}`, ctx);
      }
      if (r.reason === 'line') {
        const l = lineOf(s.board, r.winner);
        if (!l || !sameLine(r.line, l)) {
          violate('WRONG_LINE', `line ${JSON.stringify(r.line)}, board ${boardStr(s.board)}`, ctx);
        }
        if (lineOf(s.board, other(r.winner))) violate('LOSER_HAS_LINE', 'both have lines', ctx);
      } else {
        for (const m of ['X', 'O']) {
          if (lineOf(s.board, m))
            violate('LINE_NOT_REASON', `${m} line, ended by ${r.reason}`, ctx);
        }
        if (r.line !== undefined) violate('LINE_ON_NON_LINE_END', `line on ${r.reason}`, ctx);
      }
    } else if (s.result !== null || s.turnStartedAt !== null) {
      violate('PREGAME_SHAPE', `${s.phase} with result/turnStartedAt`, ctx);
    }
  }

  checkTransition(prev, cur, ctx) {
    const allowed = {
      waiting: ['waiting', 'countdown'],
      countdown: ['countdown', 'waiting', 'playing'],
      playing: ['playing', 'ended'],
      ended: ['ended', 'waiting', 'countdown'],
    };
    if (!allowed[prev.phase]?.includes(cur.phase)) {
      violate('PHASE_JUMP', `${prev.phase} → ${cur.phase}`, ctx);
    }
    if (cur.gameNumber < prev.gameNumber) violate('GAME_NUMBER_DECREASED', '', ctx);

    // A new game starts.
    if (cur.phase === 'playing' && prev.phase !== 'playing') {
      const rules = RULES[cur.timeControl];
      if (cur.gameNumber !== prev.gameNumber + 1) {
        violate('GAME_NUMBER_JUMP', `game ${prev.gameNumber} → ${cur.gameNumber}`, ctx);
      }
      const fresh =
        cur.board.every((c) => c === null) &&
        cur.toMove === 'X' &&
        cur.lastMove === null &&
        ['X', 'O'].every(
          (m) => cur.players[m].movesMade === 0 && cur.players[m].remainingMs === rules.initialMs,
        );
      if (!fresh) violate('GAME_START_STATE', 'new game is not a fresh board/clock', ctx);
      if (this.lastGameXSeat && this.lastGameXSeat[0] === cur.gameNumber - 1) {
        countOnce('rematchSwapsChecked', cur);
        if (cur.players.X.seat === this.lastGameXSeat[1]) {
          violate('REMATCH_NO_SWAP', `seat ${cur.players.X.seat} plays X again`, ctx);
        }
      }
      this.lastGameXSeat = [cur.gameNumber, cur.players.X.seat];
      this.startModel(true);
      return;
    }
    if (cur.phase === 'playing' || cur.phase === 'ended') {
      this.lastGameXSeat = [cur.gameNumber, cur.players.X.seat];
    }
    if (cur.gameNumber !== prev.gameNumber) return;

    if (prev.phase === 'ended' && cur.phase === 'ended') {
      const same =
        boardStr(prev.board) === boardStr(cur.board) &&
        JSON.stringify(prev.result) === JSON.stringify(cur.result) &&
        ['X', 'O'].every(
          (m) =>
            prev.players[m].remainingMs === cur.players[m].remainingMs &&
            prev.players[m].movesMade === cur.players[m].movesMade,
        );
      if (!same) violate('ENDED_GAME_CHANGED', 'board/result/clock changed after the end', ctx);
      return;
    }
    if (prev.phase !== 'playing' || (cur.phase !== 'playing' && cur.phase !== 'ended')) return;

    const M = prev.toMove;
    const O = other(M);
    const dM = cur.players[M].movesMade - prev.players[M].movesMade;
    const dO = cur.players[O].movesMade - prev.players[O].movesMade;
    if (dO !== 0 || dM < 0 || dM > 1) {
      violate(
        'MOVE_COUNT',
        `${M} +${dM}, ${O} +${dO} between two snapshots (missed a broadcast?)`,
        ctx,
      );
      this.synced = false;
      return;
    }
    const pM = prev.players[M];
    const cM = cur.players[M];
    // The mover's clock can only have been read between the two snapshots' server times.
    const lo = pM.remainingMs - (cur.serverNow - prev.turnStartedAt);
    const hi = pM.remainingMs - (prev.serverNow - prev.turnStartedAt);
    const idleSame = prev.players[O].remainingMs === cur.players[O].remainingMs;

    if (dM === 1) {
      countOnce('movesChecked', cur);
      const lm = cur.lastMove;
      if (!lm || lm.by !== M) return violate('LAST_MOVE', `lastMove ${JSON.stringify(lm)}`, ctx);
      const cell = lm.cell;
      if (prev.board[cell] !== null) {
        violate('PLACED_ON_OCCUPIED', `${M} placed on ${cell} (${prev.board[cell]})`, ctx);
      }
      const q = this.queue?.[M];
      let removed;
      if (this.synced && q) {
        if (q.length !== pM.pieceCount) {
          violate('MODEL_DESYNC', `model ${q} vs pieceCount ${pM.pieceCount}`, ctx);
        }
        removed = q.length >= MAX_PIECES ? q[0] : null;
        if (removed !== null) countOnce('removalsChecked', cur);
        if (lm.removed !== removed) {
          violate('WRONG_PIECE_REMOVED', `${M} removed ${lm.removed}, oldest was ${removed}`, ctx);
        }
      } else {
        removed = lm.removed; // can't know the order: trust it, check the board only
      }
      const expect = prev.board.slice();
      if (removed !== null && removed !== undefined) {
        if (expect[removed] !== M) violate('REMOVED_NOT_OWN', `removed ${removed}`, ctx);
        expect[removed] = null;
      }
      expect[cell] = M;
      if (boardStr(expect) !== boardStr(cur.board)) {
        violate('BOARD_MISMATCH', `expected ${boardStr(expect)}, got ${boardStr(cur.board)}`, ctx);
      }
      if (q) {
        if (removed !== null && q[0] === removed) q.shift();
        q.push(cell);
      }

      if (cur.phase === 'playing') {
        if (cur.toMove !== O) violate('TURN_NOT_PASSED', `toMove ${cur.toMove}`, ctx);
        const pre = pM.remainingMs - (cur.turnStartedAt - prev.turnStartedAt);
        if (pre <= 0) violate('MOVE_AFTER_FLAG', `${M} moved with ${pre} ms left`, ctx);
        const inc = RULES[cur.timeControl].inc(cM.movesMade);
        countOnce('incrementsChecked', cur);
        if (cM.remainingMs !== pre + inc) {
          violate(
            'WRONG_INCREMENT',
            `${M} move ${cM.movesMade} (${cur.timeControl}): expected ${pre} + ${inc} = ${pre + inc}, got ${cM.remainingMs} (+${cM.remainingMs - pre})`,
            ctx,
          );
        }
        if (!idleSame) violate('IDLE_CLOCK_CHANGED', `${O}'s clock changed on ${M}'s move`, ctx);
      } else {
        const r = cur.result;
        if (r?.reason !== 'line' || r.winner !== M) {
          violate('MOVE_END_MISMATCH', `move ended the game with ${JSON.stringify(r)}`, ctx);
        }
        countOnce('winningMovesChecked', cur);
        if (RULES[cur.timeControl].inc(cM.movesMade) > 0)
          countOnce('winningMovesWithScheduledInc', cur);
        if (cM.remainingMs < lo - 1 || cM.remainingMs > hi + 1) {
          violate(
            'WINNING_MOVE_CLOCK',
            `${M} clock ${cM.remainingMs} after a winning move, expected ${lo}..${hi} (no increment)`,
            ctx,
          );
        }
        if (cM.remainingMs <= 0) violate('MOVE_AFTER_FLAG', `winning move at 0`, ctx);
        if (!idleSame) violate('IDLE_CLOCK_CHANGED', `${O}'s clock changed on ${M}'s move`, ctx);
      }
      return;
    }

    // No move between the snapshots.
    if (boardStr(prev.board) !== boardStr(cur.board)) {
      violate(
        'BOARD_CHANGED_WITHOUT_MOVE',
        `${boardStr(prev.board)} → ${boardStr(cur.board)}`,
        ctx,
      );
    }
    if (cur.phase === 'playing') {
      if (
        cur.toMove !== prev.toMove ||
        cur.turnStartedAt !== prev.turnStartedAt ||
        cM.remainingMs !== pM.remainingMs ||
        !idleSame
      ) {
        violate('STATE_CHANGED_WITHOUT_MOVE', 'turn or clocks changed with no move', ctx);
      }
      return;
    }
    const r = cur.result;
    if (!r) return;
    if (!idleSame) violate('IDLE_CLOCK_CHANGED', `${O}'s clock changed at the end`, ctx);
    const key = `${cur.roomId}:${cur.gameNumber}`;
    if (r.reason === 'line') return violate('LINE_WITHOUT_MOVE', 'line result without a move', ctx);
    if (r.reason === 'timeout') {
      if (r.winner !== O) violate('TIMEOUT_WRONG_WINNER', `${M} flagged, winner ${r.winner}`, ctx);
      if (cM.remainingMs !== 0) violate('TIMEOUT_CLOCK', `flagged clock at ${cM.remainingMs}`, ctx);
      const late = cur.serverNow - (prev.turnStartedAt + pM.remainingMs);
      countOnce('flagLateness', cur, late);
      if (late < 0) violate('EARLY_FLAG', `flagged ${-late} ms before 0`, ctx);
      if (late > TOLERANCE) violate('LATE_FLAG', `flag called ${late} ms after 0`, ctx);
      return;
    }
    if (cM.remainingMs < Math.max(0, lo - 1) || cM.remainingMs > hi + 1) {
      violate('END_CLOCK', `mover's clock ${cM.remainingMs}, expected ${lo}..${hi}`, ctx);
    }
    if (r.reason === 'resign') {
      const who = resignIntent.get(key);
      if (!who) violate('UNEXPLAINED_RESIGN', 'nobody resigned this game', ctx);
      else if (r.winner !== other(who)) {
        violate('RESIGN_WRONG_WINNER', `${who} resigned, winner ${r.winner}`, ctx);
      }
      if (cM.remainingMs <= 0) violate('RESIGN_AFTER_FLAG', 'resign accepted at 0', ctx);
      return;
    }
    if (r.reason === 'abandon') {
      const who = abandonIntent.get(key);
      const L = other(r.winner);
      if (!who) violate('UNEXPLAINED_ABANDON', 'nobody left this game', ctx);
      else if (who !== L) violate('ABANDON_WRONG_WINNER', `${who} left, winner ${r.winner}`, ctx);
      const disc = prev.players[L].disconnectedAt;
      if (disc === null) return violate('ABANDON_NO_DISCONNECT', `${L} never shown offline`, ctx);
      const late = cur.serverNow - disc - cur.forfeitMs;
      countOnce('forfeitLateness', cur, late);
      if (cur.forfeitMs !== FORFEIT_MS) violate('FORFEIT_MS', `forfeitMs ${cur.forfeitMs}`, ctx);
      // The forfeit is a plain 30 s timer and `disconnectedAt` is stamped just after it is set;
      // Node timers may fire ~1 ms early against Date.now(), so allow a couple of ms.
      if (late < -2) violate('EARLY_ABANDON', `forfeit ${-late} ms early`, ctx);
      if (late > TOLERANCE) violate('LATE_ABANDON', `forfeit ${late} ms late`, ctx);
    }
  }
}

// ---------------------------------------------------------------------------
// Bots
// ---------------------------------------------------------------------------

let URL_BASE = '';
let nameCounter = 0;
const newToken = () => randomBytes(24).toString('base64url');
const newName = () => `sp${(nameCounter++).toString(36)}${randomBytes(2).toString('hex')}`;
const openSockets = new Set();

function checkAck(res, event, ctx) {
  if (!res || typeof res !== 'object' || typeof res.ok !== 'boolean') {
    violate('BAD_ACK', `${event} answered ${JSON.stringify(res)?.slice(0, 120)}`, ctx);
    return false;
  }
  if (!res.ok && !ERROR_CODES.has(res.error)) {
    violate('UNKNOWN_ERROR_CODE', `${event} → ${res.error}`, ctx);
  }
  if (!res.ok && res.error === 'SERVER_ERROR')
    violate('SERVER_ERROR', `${event} → SERVER_ERROR`, ctx);
  return true;
}

/**
 * Emits with an ack; a missing ack is a violation ("acks always arrive"). `atAck` runs inside the
 * ack callback, before any later broadcast is handled (an awaited promise resumes only after the
 * rest of the received batch), and its value is returned as `at`.
 */
function call(socket, event, payload, ctx = {}, timeoutMs = 10_000, atAck = () => undefined) {
  stats.acks++;
  return new Promise((resolve) => {
    socket.timeout(timeoutMs).emit(event, payload, (err, res) => {
      if (err) {
        if (!socket.connected) return resolve({ res: { ok: false, error: 'DISCONNECTED' } });
        stats.ackTimeouts++;
        violate('ACK_TIMEOUT', `no ack for ${event} ${JSON.stringify(payload)?.slice(0, 80)}`, ctx);
        return resolve({ res: { ok: false, error: 'TIMEOUT' } });
      }
      checkAck(res, event, ctx);
      resolve({ res: res ?? {}, at: atAck() });
    });
  }).then(({ res, at }) => {
    if (res && typeof res === 'object') Object.defineProperty(res, 'at', { value: at });
    return res;
  });
}

function connectSocket() {
  return new Promise((resolve, reject) => {
    const socket = io(URL_BASE, { transports: ['websocket'], forceNew: true, reconnection: false });
    socket.once('connect', () => {
      openSockets.add(socket);
      socket.once('disconnect', () => openSockets.delete(socket));
      resolve(socket);
    });
    socket.once('connect_error', (err) => {
      socket.close();
      reject(err);
    });
  });
}

// Minimax over the real rules (piece limit included), using the checker's placement model.
function applyModel(st, mark, cell) {
  const board = st.board.slice();
  const q = { X: st.q.X.slice(), O: st.q.O.slice() };
  if (q[mark].length >= MAX_PIECES) board[q[mark].shift()] = null;
  board[cell] = mark;
  q[mark].push(cell);
  return { board, q };
}
function search(st, mark, depth, alpha, beta) {
  let best = -Infinity;
  let bestCell = -1;
  for (const c of empties(st.board)) {
    const n = applyModel(st, mark, c);
    let v;
    if (lineOf(n.board, mark)) v = 100 + depth;
    else if (depth === 0) v = 0;
    else v = -search(n, other(mark), depth - 1, -beta, -alpha).v;
    if (v > best) [best, bestCell] = [v, c];
    alpha = Math.max(alpha, v);
    if (alpha >= beta) break;
  }
  return { v: best, cell: bestCell };
}

const GARBAGE_MOVES = [
  { cell: 9 }, { cell: -1 }, { cell: '4' }, { cell: 4.5 }, {}, null, 'x', 7, { cell: 4, x: 1 },
  [4], { cell: null }, { cell: [4] }, { cell: 1e308 }, { Cell: 4 },
]; // prettier-ignore

class Bot {
  constructor(role = 'player') {
    this.token = newToken();
    this.name = newName();
    this.strategy =
      role === 'player'
        ? weighted([
            ['random', 1],
            ['minimax', 1],
          ])
        : 'none';
    this.epsilon = between(0.05, 0.35);
    this.tempo = weighted([
      ['instant', 3],
      ['quick', 4],
      ['human', 3],
    ]);
    this.socket = null;
    this.seat = null;
    this.roomId = null;
    this.plan = null;
    this.latest = null;
    this.waiters = [];
    this.twin = null;
    this.label = '';
    this.matched = null;
  }

  get ctx() {
    return { roomId: this.roomId, game: this.latest?.gameNumber, seq: this.latest?.seq };
  }
  get me() {
    return this.latest && this.latest.players.X.seat === this.seat ? 'X' : 'O';
  }

  async connect({ hello = true } = {}) {
    this.socket = await connectSocket();
    this.checker = new Checker(this.label || this.name);
    this.socket.on('room:state', (s) => this.onState(s, 'broadcast'));
    this.socket.on('queue:matched', (p) => this.matched?.(p));
    this.socket.on('disconnect', () => {
      for (const w of [...this.waiters]) w.resolve(null);
    });
    if (hello) {
      const res = await this.call('session:hello', { token: this.token, name: this.name });
      if (!res.ok) violate('HELLO_FAILED', `session:hello → ${res.error}`);
    }
  }

  /** `res.at` is this socket's latest snapshot when the ack arrived. */
  call(event, payload, timeoutMs) {
    return call(this.socket, event, payload, this.ctx, timeoutMs, () => this.latest);
  }

  onState(s, via) {
    if (this.roomId && s?.roomId !== this.roomId) {
      violate('FOREIGN_SNAPSHOT', `got ${s?.roomId} while in ${this.roomId}`, this.ctx);
      return;
    }
    this.checker.observe(s, via);
    if (!this.latest || s.seq > this.latest.seq) this.latest = s;
    for (const w of [...this.waiters]) if (w.pred(this.latest)) w.resolve(this.latest);
  }

  /** Resolves with the latest snapshot once `pred` holds; null on timeout or disconnect. */
  waitFor(pred, timeoutMs) {
    if (this.latest && pred(this.latest)) return Promise.resolve(this.latest);
    if (!this.socket.connected) return Promise.resolve(null);
    return new Promise((resolve) => {
      const w = {
        pred,
        resolve: (v) => {
          clearTimeout(timer);
          const i = this.waiters.indexOf(w);
          if (i >= 0) this.waiters.splice(i, 1);
          resolve(v);
        },
      };
      const timer = setTimeout(() => w.resolve(null), timeoutMs);
      this.waiters.push(w);
    });
  }

  async join(roomId, plan, label) {
    this.roomId = roomId;
    this.plan = plan;
    this.checker.label = `${label}#main`;
    this.label = label;
    const res = await this.call('room:join', { roomId, token: this.token });
    if (!res.ok) {
      violate('JOIN_FAILED', `${label} room:join → ${res.error}`, this.ctx);
      return false;
    }
    checkKeys(res, ['ok', 'role', 'snapshot'], 'joinAck', this.ctx);
    if (res.at && res.snapshot.seq < res.at.seq) {
      violate('ACK_SNAPSHOT_STALE', `join ack seq ${res.snapshot.seq} < ${res.at.seq}`, this.ctx);
    }
    this.seat = res.role;
    this.onState(res.snapshot, 'ack');
    return true;
  }

  think() {
    if (this.tempo === 'instant') return 0;
    if (this.tempo === 'quick') return between(10, 120);
    return between(150, 600);
  }

  /** Plays the room's planned games (with rematches) and returns when done. */
  async play() {
    const plan = this.plan;
    let handledEnd = 0;
    let handledTurn = '';
    for (;;) {
      const s = await this.waitFor(
        (s) =>
          (s.phase === 'playing' &&
            s.toMove === (s.players.X.seat === this.seat ? 'X' : 'O') &&
            `${s.gameNumber}:${s.players[s.toMove].movesMade}` !== handledTurn) ||
          (s.phase === 'ended' && s.gameNumber > handledEnd),
        plan.tc === 'rapid' ? 150_000 : 120_000,
      );
      if (!this.socket.connected) return;
      if (!s) {
        violate('STUCK', `${this.label} waited 2 min for a turn or an end`, {
          ...this.ctx,
          cur: this.latest,
        });
        return;
      }
      if (s.phase === 'playing') {
        handledTurn = `${s.gameNumber}:${s.players[s.toMove].movesMade}`;
        const d = plan.directive(s.gameNumber);
        if (d.kind === 'abandon' && this.me === 'O' && s.players.X.movesMade === 0) {
          // Leave for good right after the start: X moves 500 ms later, so O's forfeit
          // timer (30 s) fires before O's 30 s clock runs out.
          continue;
        }
        await this.takeTurn(s);
        continue;
      }
      handledEnd = s.gameNumber;
      plan.countEnd(s);
      await this.afterEnd(s);
      if (s.gameNumber >= plan.games || plan.directive(s.gameNumber).kind === 'abandon') return;
      await sleep(between(20, 400));
      if (this.latest.phase === 'ended' && this.latest.gameNumber === s.gameNumber) {
        const res = await this.call('rematch:request', {});
        if (!res.ok && res.error !== 'DISCONNECTED') {
          violate('REMATCH_REFUSED', `rematch:request → ${res.error}`, this.ctx);
        }
      }
    }
  }

  chooseCell(s) {
    const free = empties(s.board);
    const me = this.me;
    if (
      this.strategy === 'minimax' &&
      this.checker.synced &&
      this.checker.queue &&
      rng() > (s.players[me].movesMade >= 12 ? 0.6 : this.epsilon)
    ) {
      const st = { board: s.board, q: this.checker.queue };
      const { cell } = search(st, me, 5, -Infinity, Infinity);
      if (cell >= 0) return cell;
    }
    return pick(free);
  }

  async takeTurn(s) {
    const plan = this.plan;
    const g = s.gameNumber;
    const me = this.me;
    const d = plan.directive(g);
    const mine = d.actor === this.seat;
    const myMoves = s.players[me].movesMade;
    const ctx = this.ctx;

    if (myMoves >= 45) return; // safety: stop and flag instead of playing forever
    if (d.kind === 'flag' && mine && myMoves + 1 >= d.atMove) {
      trace(this.roomId, `${this.label}(${me}) stops moving to flag`);
      return;
    }
    if (d.kind === 'resign' && mine && !d.onOppTurn && myMoves + 1 >= d.atMove) {
      await sleep(this.think());
      return this.resign(g);
    }

    // Abandon: X waits 500 ms so O's forfeit timer (30 s from the drop) clearly beats O's clock.
    let wait = d.kind === 'abandon' ? 500 : this.think();
    let deliberatelyLate = false;
    if (d.kind === 'pressure' && mine && d.left > 0) {
      const live = s.players[me].remainingMs - (Date.now() - s.turnStartedAt);
      if (live < (plan.tc === 'bullet' ? 6000 : 12_000)) {
        d.left--;
        deliberatelyLate = rng() < 0.3;
        const margin = deliberatelyLate ? between(5, 60) : between(15, 250);
        wait = deliberatelyLate ? live + margin : live - margin;
        trace(this.roomId, `${this.label}(${me}) thinks ${Math.round(wait)} ms of ${live} left`);
      }
    }

    // Probes on my own turn (at most one, before the real move).
    if (!(d.kind === 'pressure' && mine) && rng() < 0.15) {
      const done = await this.turnProbe(s);
      if (done) return;
    }

    await sleep(wait);
    const now = this.latest;
    if (now.gameNumber !== g) return;
    if (now.phase !== 'playing' && !deliberatelyLate) return;
    const cell = now.phase === 'playing' ? this.chooseCell(now) : pick([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    const before = now.players[me].movesMade;
    stats.movesSent++;
    trace(this.roomId, `${this.label}(${me}) move ${cell}`);
    const res = await this.call('game:move', { cell });
    trace(this.roomId, `${this.label}(${me}) move ${cell} → ${res.ok ? 'ok' : res.error}`);
    this.verifyMoveAck(res, g, me, cell, before, ctx);
    if (res.ok && this.latest.phase === 'playing') await this.afterMoveProbe(g, me);
    if (res.ok && d.kind === 'resign' && mine && d.onOppTurn && myMoves + 1 >= d.atMove) {
      if (this.latest.phase === 'playing') await this.resign(g);
    }
  }

  /** The broadcast reflecting a move reaches the mover before its ack. */
  verifyMoveAck(res, g, me, cell, before, ctx) {
    const L = res.at ?? this.latest;
    if (res.error === 'DISCONNECTED' || res.error === 'TIMEOUT') return;
    if (res.ok) {
      const seen =
        L.gameNumber === g &&
        L.players[me].movesMade === before + 1 &&
        L.lastMove?.by === me &&
        L.lastMove.cell === cell;
      if (!seen)
        violate('ACK_WITHOUT_STATE', `move ${cell} ok but no state shows it`, { ...ctx, cur: L });
    } else if (res.error === 'GAME_OVER') {
      if (!(L.gameNumber === g && L.phase === 'ended')) {
        violate('GAME_OVER_NOT_ENDED', `GAME_OVER but the game is ${L.phase}`, { ...ctx, cur: L });
      } else if (L.result?.reason === 'timeout') stats.lateMovesRejected++;
    } else {
      violate('MOVE_REFUSED', `legal move ${cell} refused: ${res.error}`, { ...ctx, cur: L });
    }
  }

  async resign(g) {
    const me = this.me;
    resignIntent.set(`${this.roomId}:${g}`, me);
    trace(this.roomId, `${this.label}(${me}) resigns`);
    const res = await this.call('game:resign', {});
    const L = res.at ?? this.latest;
    if (res.ok) {
      if (!(
        L.phase === 'ended' &&
        L.result?.reason === 'resign' &&
        L.result.winner === other(me)
      )) {
        violate('RESIGN_NOT_APPLIED', `resign ok, state ${brief(L)}`, this.ctx);
      }
    } else if (res.error === 'GAME_OVER' || res.error === 'NOT_PLAYING') {
      if (L.phase !== 'ended') violate('RESIGN_REFUSED', `resign → ${res.error}`, this.ctx);
      resignIntent.delete(`${this.roomId}:${g}`);
    } else if (res.error !== 'DISCONNECTED') {
      violate('RESIGN_REFUSED', `resign → ${res.error}`, this.ctx);
    }
  }

  /** Returns true if the probe already made this turn's move. */
  async turnProbe(s) {
    const me = this.me;
    const g = s.gameNumber;
    const q = this.checker.synced ? this.checker.queue?.[me] : null;
    const kinds = [
      ['garbage', 3],
      ['oppOccupied', 2],
      ['double', 2],
      ['sameCellDouble', 1],
      ['queueWhilePlaying', 1],
      ['rematchWhilePlaying', 1],
    ];
    if (q && q.length === MAX_PIECES) kinds.push(['oldest', 6]);
    if (this.twin) kinds.push(['twinRace', 4]);
    const kind = weighted(kinds);
    const ended = () => this.latest.phase !== 'playing' || this.latest.gameNumber !== g;
    const ctx = this.ctx;
    const expectErr = (res, code, label = kind) => {
      if (res.error === 'DISCONNECTED' || res.error === 'TIMEOUT') return;
      if (!res.ok && res.error === code) probe(label, 'expected');
      else if (ended() && res.error === 'GAME_OVER') probe(label, 'raced');
      else {
        probe(label, 'bad');
        violate(`PROBE_${label}`, `expected ${code}, got ${res.ok ? 'ok' : res.error}`, {
          ...ctx,
          cur: this.latest,
        });
      }
    };
    trace(this.roomId, `${this.label}(${me}) probe ${kind}`);

    if (kind === 'garbage') {
      expectErr(await this.call('game:move', pick(GARBAGE_MOVES)), 'INVALID_PAYLOAD');
    } else if (kind === 'oldest') {
      // The oldest piece still counts as occupied: placing on it must be refused.
      expectErr(await this.call('game:move', { cell: q[0] }), 'OCCUPIED');
    } else if (kind === 'oppOccupied') {
      const theirs = s.board.flatMap((c, i) => (c === other(me) ? [i] : []));
      if (!theirs.length) return false;
      expectErr(await this.call('game:move', { cell: pick(theirs) }), 'OCCUPIED');
    } else if (kind === 'queueWhilePlaying') {
      const res = await this.call('queue:join', { token: this.token, timeControl: this.plan.tc });
      if (res.ok) await this.call('queue:leave', {});
      expectErr(res, 'IN_GAME');
    } else if (kind === 'rematchWhilePlaying') {
      expectErr(await this.call('rematch:request', {}), 'NOT_ENDED');
    } else {
      // Two moves racing: the first must win, the second must be refused cleanly.
      const free = empties(s.board);
      if (free.length < 2) return false;
      const a = this.chooseCell(s);
      const b = kind === 'sameCellDouble' ? a : pick(free.filter((c) => c !== a));
      const second = kind === 'twinRace' ? this.twin.socket : this.socket;
      const before = s.players[me].movesMade;
      stats.movesSent += 2;
      trace(this.roomId, `${this.label}(${me}) ${kind} ${a} & ${b}`);
      const [r1, r2] = await Promise.all([
        this.call('game:move', { cell: a }),
        call(second, 'game:move', { cell: b }, ctx),
      ]);
      trace(this.roomId, `${kind} → ${r1.ok ? 'ok' : r1.error} / ${r2.ok ? 'ok' : r2.error}`);
      if ([r1, r2].some((r) => r.error === 'DISCONNECTED' || r.error === 'TIMEOUT')) return true;
      const oks = [r1, r2].filter((r) => r.ok).length;
      const L = this.latest; // after both acks
      const won = L.phase === 'ended' && L.result?.reason === 'line';
      const loser = r1.ok ? r2 : r1;
      const fine =
        oks === 1 &&
        L.players[me].movesMade === before + 1 &&
        (loser.error === 'NOT_YOUR_TURN' || (won && loser.error === 'GAME_OVER'));
      // Twin sockets race over two connections, so either may win; the same socket must keep order.
      const ordered = kind === 'twinRace' || r1.ok;
      if (oks === 0 && L.phase === 'ended' && L.result?.reason === 'timeout') probe(kind, 'raced');
      else if (fine && ordered) probe(kind, 'expected');
      else {
        probe(kind, 'bad');
        violate(
          `PROBE_${kind}`,
          `${a}/${b}: ${r1.ok ? 'ok' : r1.error} / ${r2.ok ? 'ok' : r2.error}`,
          {
            ...ctx,
            cur: L,
          },
        );
      }
      return true;
    }
    return false;
  }

  /** Right after my move: a move out of turn must be refused. */
  async afterMoveProbe(g, me) {
    if (rng() > 0.08) return;
    const L = this.latest;
    // The opponent's reply may already be here (an awaited ack resumes after the rest of the
    // received batch); then it's my turn again and there is nothing to probe.
    if (L.gameNumber !== g || L.phase !== 'playing' || L.toMove === me) return;
    const free = empties(L.board);
    if (!free.length) return;
    const oppBefore = L.players[other(me)].movesMade;
    const res = await this.call('game:move', { cell: pick(free) });
    const N = this.latest;
    const raced =
      N.gameNumber !== g || N.phase !== 'playing' || N.players[other(me)].movesMade > oppBefore;
    if (!res.ok && res.error === 'NOT_YOUR_TURN') probe('outOfTurn', 'expected');
    else if (raced || res.error === 'DISCONNECTED') probe('outOfTurn', 'raced');
    else {
      probe('outOfTurn', 'bad');
      violate('PROBE_outOfTurn', `out-of-turn move → ${res.ok ? 'ok' : res.error}`, this.ctx);
    }
  }

  async afterEnd(s) {
    if (rng() > 0.3) return;
    // Moving or resigning after the end is refused (the room stays 'ended' until both rematch).
    const g = s.gameNumber;
    const still = () => this.latest.phase === 'ended' && this.latest.gameNumber === g;
    const res = await this.call('game:move', { cell: pick([0, 1, 2, 3, 4, 5, 6, 7, 8]) });
    if (res.error === 'DISCONNECTED') return;
    if (!res.ok && res.error === 'GAME_OVER') probe('moveAfterEnd', 'expected');
    else if (!still()) probe('moveAfterEnd', 'raced');
    else {
      probe('moveAfterEnd', 'bad');
      violate('PROBE_moveAfterEnd', `→ ${res.ok ? 'ok' : res.error}`, this.ctx);
    }
    const r2 = await this.call('game:resign', {});
    if (r2.error === 'DISCONNECTED') return;
    if (!r2.ok && r2.error === 'NOT_PLAYING') probe('resignAfterEnd', 'expected');
    else if (!still()) probe('resignAfterEnd', 'raced');
    else {
      probe('resignAfterEnd', 'bad');
      violate('PROBE_resignAfterEnd', `→ ${r2.ok ? 'ok' : r2.error}`, this.ctx);
    }
  }

  close() {
    this.socket?.disconnect();
    this.twin?.close();
  }
}

// ---------------------------------------------------------------------------
// Room plans: what happens in each game, shared by both bots of a room
// ---------------------------------------------------------------------------

const plans = new Map();
let activeGames = 0;

function newPlan(tc, source, opts = {}) {
  stats.rooms++;
  const plan = {
    tc,
    source,
    games:
      opts.games ??
      weighted([
        [1, 3],
        [2, 3],
        [3, 2],
      ]),
    directives: new Map(),
    ended: new Set(),
    abandonGame: opts.abandonGame ?? null,
    directive(g) {
      let d = this.directives.get(g);
      if (d) return d;
      if (g === this.abandonGame) d = { kind: 'abandon' };
      else {
        const kind = weighted([
          ['natural', 40],
          ['resign', 15],
          ['flag', tc === 'rapid' ? 3 : 18],
          ['pressure', tc === 'rapid' ? 2 : 25],
        ]);
        d = {
          kind,
          actor: rng() < 0.5 ? 'p1' : 'p2',
          atMove: 1 + Math.floor(rng() * 4),
          onOppTurn: rng() < 0.4,
          left: 3,
        };
      }
      this.directives.set(g, d);
      return d;
    },
    countEnd(s) {
      if (this.ended.has(s.gameNumber)) return;
      this.ended.add(s.gameNumber);
      if (s.gameNumber === 1) stats.firstXisP1[s.players.X.seat === 'p1' ? 0 : 1]++;
      gamesDone++;
      activeGames--;
      const k = `${tc}/${source}`;
      stats.games[k] = (stats.games[k] ?? 0) + 1;
      const r = s.result?.reason ?? 'none';
      stats.reasons[r] = (stats.reasons[r] ?? 0) + 1;
      if (gamesDone % 25 === 0) {
        const v = [...violations.values()].reduce((a, x) => a + x.count, 0);
        console.log(
          `${ms()} ms  games ${gamesDone}  snapshots ${stats.snapshots}  violations ${v}`,
        );
      }
    },
  };
  activeGames += plan.games;
  return plan;
}

/** Two bots in a link room (with optional spectator, twin socket and pre-start probes). */
async function linkTask(tc, opts = {}) {
  const plan = newPlan(tc, 'link', opts);
  const A = new Bot();
  const B = new Bot();
  const extras = [];
  try {
    await Promise.all([A.connect(), B.connect()]);
    // Sometimes create with another control and switch before the opponent joins.
    const switchTc = !opts.abandonGame && rng() < 0.2;
    const createTc = switchTc ? pick(TCS.filter((t) => t !== tc)) : tc;
    const payload = createTc === 'standard' && rng() < 0.4 ? {} : { timeControl: createTc };
    const created = await A.call('room:create', payload);
    if (!created.ok) return violate('CREATE_FAILED', `room:create → ${created.error}`);
    const roomId = created.roomId;
    plans.set(roomId, plan);
    if (!(await A.join(roomId, plan, `${roomId.slice(0, 4)}A`))) return;
    if (switchTc) {
      const res = await A.call('room:timeControl', { timeControl: tc });
      if (!res.ok) violate('TC_SWITCH_REFUSED', `room:timeControl → ${res.error}`, A.ctx);
      const s = await A.waitFor((s) => s.timeControl === tc, 5000);
      if (!s) violate('TC_SWITCH_NOT_SHOWN', `no snapshot with ${tc}`, A.ctx);
      probe('tcSwitch', s && res.ok ? 'expected' : 'bad');
    }
    if (!(await B.join(roomId, plan, `${roomId.slice(0, 4)}B`))) return;

    if (!opts.abandonGame && rng() < 0.25) await preStartProbes(A, B, roomId);
    if (!opts.abandonGame && rng() < 0.15) {
      const twin = new Bot('twin');
      twin.token = A.token;
      twin.label = `${A.label}twin`;
      await twin.connect({ hello: false });
      twin.roomId = roomId;
      const res = await twin.call('room:join', { roomId, token: A.token });
      if (res.ok && res.role === A.seat) {
        twin.onState(res.snapshot, 'ack');
        A.twin = twin;
      } else violate('TWIN_SEAT', `same token joined as ${res.role ?? res.error}`, A.ctx);
    }
    if (rng() < 0.2) {
      const spec = new Bot('spectator');
      spec.label = `${A.label.slice(0, 4)}S`;
      await spec.connect({ hello: false });
      spec.roomId = roomId;
      const res = await spec.call('room:join', { roomId, token: spec.token });
      if (res.ok && res.role === 'spectator') {
        spec.onState(res.snapshot, 'ack');
        extras.push(spec);
        const m = await spec.call('game:move', { cell: 4 });
        probe('spectatorMove', !m.ok && m.error === 'NOT_A_PLAYER' ? 'expected' : 'bad');
        if (m.ok || m.error !== 'NOT_A_PLAYER') {
          violate('PROBE_spectatorMove', `spectator move → ${m.ok ? 'ok' : m.error}`, spec.ctx);
        }
      } else violate('SPECTATOR_ROLE', `third token joined as ${res.role ?? res.error}`, A.ctx);
    }

    if (opts.abandonGame) await playAbandon(A, B, roomId);
    else await Promise.all([A.play(), B.play()]);
  } catch (err) {
    violate('SCRIPT_ERROR', `${err.stack ?? err}`);
  } finally {
    A.close();
    B.close();
    for (const e of extras) e.close();
    plan.settled = true;
    activeGames -= plan.games - plan.ended.size; // games that never ended (already reported)
  }
}

/** Before and during the countdown: a locked time control, moves before the start, bad rooms. */
async function preStartProbes(A, B, roomId) {
  const expect = async (kind, bot, event, payload, code) => {
    const res = await bot.call(event, payload);
    const ok = !res.ok && res.error === code;
    probe(kind, ok ? 'expected' : 'bad');
    if (!ok)
      violate(
        `PROBE_${kind}`,
        `${event} → ${res.ok ? 'ok' : res.error}, expected ${code}`,
        bot.ctx,
      );
  };
  await expect('tcLockedGuest', B, 'room:timeControl', { timeControl: 'rapid' }, 'LOCKED');
  await expect('tcLockedCreator', A, 'room:timeControl', { timeControl: 'rapid' }, 'LOCKED');
  if (A.latest.phase === 'countdown') {
    await expect('moveBeforeStart', A, 'game:move', { cell: 4 }, 'NOT_PLAYING');
    await expect('resignBeforeStart', B, 'game:resign', {}, 'NOT_PLAYING');
  }
  await expect('rematchBeforeEnd', A, 'rematch:request', {}, 'NOT_ENDED');
  // ROOM_NOT_FOUND is answered before the socket leaves its current room.
  const ghost = `${roomId.slice(0, 3)}zz${randomBytes(4).toString('hex')}`;
  await expect(
    'joinMissingRoom',
    A,
    'room:join',
    { roomId: ghost, token: A.token },
    'ROOM_NOT_FOUND',
  );
}

/** One player leaves right after the start and never comes back: the other wins by abandon. */
async function playAbandon(A, B, roomId) {
  const s = await A.waitFor((s) => s.phase === 'playing', 15_000);
  if (!s) return violate('STUCK', 'abandon game never started', A.ctx);
  const [leaver, stayer] = s.players.O.seat === A.seat ? [A, B] : [B, A];
  abandonIntent.set(`${roomId}:${s.gameNumber}`, 'O');
  trace(roomId, `${leaver.label}(O) disconnects for good`);
  leaver.close();
  await stayer.play();
}

/** Two bots queue for the same control; whoever they're paired with, they play that room. */
async function queueTask(tc) {
  const bots = [new Bot(), new Bot()];
  activeGames += 2; // estimate until the room's plan exists
  try {
    await Promise.all(bots.map((b) => b.connect()));
    await Promise.all(
      bots.map(async (b, i) => {
        const matched = new Promise((resolve) => (b.matched = resolve));
        if (i === 1) await sleep(between(0, 50));
        const res = await b.call('queue:join', { token: b.token, timeControl: tc });
        if (!res.ok) return violate('QUEUE_JOIN_FAILED', `queue:join → ${res.error}`);
        const m = await Promise.race([matched, sleep(30_000).then(() => null)]);
        if (!m) return violate('QUEUE_NO_MATCH', `no queue:matched within 30 s (${tc})`);
        let plan = plans.get(m.roomId);
        if (!plan) plans.set(m.roomId, (plan = newPlan(tc, 'queue')));
        if (!(await b.join(m.roomId, plan, `${m.roomId.slice(0, 4)}${i ? 'D' : 'C'}`))) return;
        if (b.latest.timeControl !== tc) {
          violate('QUEUE_WRONG_CONTROL', `queued ${tc}, room is ${b.latest.timeControl}`, b.ctx);
        }
        await b.play();
      }),
    );
  } catch (err) {
    violate('SCRIPT_ERROR', `${err.stack ?? err}`);
  } finally {
    activeGames -= 2;
    for (const b of bots) {
      b.close();
      const plan = b.plan;
      if (plan && !plan.settled) {
        plan.settled = true;
        activeGames -= plan.games - plan.ended.size; // never ended (already reported)
      }
    }
  }
}

// ---------------------------------------------------------------------------
// API fuzzing: garbage for every event, with and without acks
// ---------------------------------------------------------------------------

function nested(depth) {
  let o = { cell: 4 };
  for (let i = 0; i < depth; i++) o = { a: o };
  return o;
}

async function fuzzApi() {
  console.log(`${ms()} ms  fuzzing the API with garbage payloads…`);
  const socket = await connectSocket();
  const garbage = [
    undefined, null, 0, 42, -1, '', 'x', true, [], [1, 2], {}, { cell: '4' }, { cell: 9 },
    { cell: -1 }, { cell: 1.5 }, { cell: null }, { cell: 4, extra: 1 }, { cell: [4] }, { cell: {} },
    { roomId: 'x' }, { roomId: '../../etc/passwd', token: 'a'.repeat(20) },
    { roomId: 'abcdef', token: 'short' }, { token: 'a'.repeat(200) }, { token: 1234567890123456 },
    { t0: '1' }, { t0: null }, { timeControl: 'blitz' }, { timeControl: 'standard', x: 1 },
    { name: 'a'.repeat(70), token: 'b'.repeat(20) }, { nickname: '' }, { limit: 0, timeControl: 'rapid' },
    { timeControl: 'rapid', limit: 1e9 }, 'A'.repeat(100_000), nested(400),
    JSON.parse('{"__proto__":{"ok":true,"polluted":1},"cell":4}'),
    { constructor: { prototype: { polluted: 1 } } }, Buffer.from([1, 2, 3]),
  ]; // prettier-ignore
  const events = [
    'room:create', 'room:join', 'room:timeControl', 'game:move', 'game:resign', 'rematch:request',
    'time:ping', 'queue:join', 'queue:leave', 'session:hello', 'name:set', 'account:register',
    'account:login', 'account:logout', 'account:changePassword', 'profile:get', 'leaderboard:get',
  ]; // prettier-ignore
  // Payloads no schema accepts (every client → server payload is an object).
  const neverValid = (p) =>
    p === null || typeof p !== 'object' || Array.isArray(p) || Buffer.isBuffer(p);
  for (const event of events) {
    for (const p of garbage) {
      stats.fuzzCalls++;
      const res = await call(socket, event, p, {}, 5000);
      if (res.error === 'TIMEOUT' || res.error === 'DISCONNECTED') continue;
      if (neverValid(p) && (res.ok || res.error !== 'INVALID_PAYLOAD')) {
        violate(
          'FUZZ_ACCEPTED',
          `${event} ${JSON.stringify(p)?.slice(0, 60)} → ${res.ok ? 'ok' : res.error}`,
        );
      }
      if (res.polluted !== undefined || {}.polluted !== undefined) {
        violate('PROTOTYPE_POLLUTION', `${event} reflected a polluted object`);
      }
    }
    // Without an ack callback: must be ignored, not crash anything.
    for (const p of garbage.slice(0, 12)) socket.emit(event, p);
    socket.emit(event);
  }
  // Odd argument shapes: ack in first position, extra arguments.
  socket.emit('game:move', () => {});
  socket.emit('game:move', { cell: 4 }, { not: 'a function' });
  socket.emit('nonexistent:event', { cell: 4 });
  const ping = await call(socket, 'time:ping', { t0: 1 }, {}, 5000);
  if (!ping.ok || ping.t0 !== 1 || typeof ping.serverNow !== 'number') {
    violate('PING_AFTER_FUZZ', `time:ping → ${JSON.stringify(ping)}`);
  }
  if (!socket.connected) violate('FUZZ_DISCONNECTED', 'the fuzz socket was disconnected');
  socket.disconnect();
  await assertHealthy('after API fuzz');
}

async function assertHealthy(when) {
  try {
    const res = await fetch(`${URL_BASE}/healthz`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) violate('UNHEALTHY', `/healthz ${res.status} ${when}`);
  } catch (err) {
    violate('UNHEALTHY', `/healthz failed ${when}: ${err.message}`);
  }
}

// ---------------------------------------------------------------------------
// Local server
// ---------------------------------------------------------------------------

const outDir = join(tmpdir(), `ttt-selfplay-${new Date().toISOString().replace(/[:.]/g, '-')}`);
let server = null;
let serverExited = false;
const serverLog = join(outDir, 'server.log');

function freePort(start) {
  return new Promise((resolve, reject) => {
    const tryPort = (p) => {
      if (p > start + 50) return reject(new Error(`no free port in ${start}..${start + 50}`));
      const srv = createServer();
      srv.once('error', () => tryPort(p + 1));
      srv.listen(p, '127.0.0.1', () => srv.close(() => resolve(p)));
    };
    tryPort(start);
  });
}

async function startServer() {
  const entry = args.entry ?? join(ROOT, 'apps/server/dist/index.js');
  if (!args.entry && (args.build || !existsSync(entry))) {
    console.log('Building (pnpm build)…');
    const b = spawnSync('pnpm', ['build'], { cwd: ROOT, stdio: 'inherit', shell: true });
    if (b.status !== 0) process.exit(1);
  }
  const port = await freePort(int('port', 1));
  const dbPath = join(outDir, 'ttt.sqlite');
  const log = createWriteStream(serverLog);
  server = spawn(process.execPath, [entry, '--port', String(port)], {
    cwd: ROOT,
    env: {
      ...process.env,
      TTT_LOADTEST: '1',
      // Its model expects only its own players in the queue: ladder bots off.
      TTT_BOTS: '0',
      TTT_DB_PATH: dbPath,
      HOST: '127.0.0.1',
      PORT: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.pipe(log);
  server.stderr.pipe(log);
  server.on('exit', (code, signal) => {
    serverExited = true;
    if (!stopping) violate('SERVER_EXITED', `server exited (code ${code}, signal ${signal})`);
  });
  URL_BASE = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`${URL_BASE}/healthz`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    if (serverExited) break;
    await sleep(100);
  }
  console.error(`The server didn't start; see ${serverLog}`);
  process.exit(1);
}

let stopping = false;
// Any exit path (a crash, process.exit on a failed start) must not leave the server holding the port.
process.on('exit', () => {
  if (server && !serverExited) server.kill();
});

async function stopServer() {
  stopping = true;
  if (!server || serverExited) return;
  server.kill();
  await Promise.race([new Promise((r) => server.once('exit', r)), sleep(5000)]);
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

async function main() {
  mkdirSync(outDir, { recursive: true });
  if (args.url) {
    const u = new URL(args.url);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) {
      console.error(`--url must be a local server (localhost / 127.0.0.1 / [::1]), got ${u.host}`);
      process.exit(2);
    }
    URL_BASE = u.origin;
    const res = await fetch(`${URL_BASE}/loadtest-stats`).catch(() => null);
    if (!res?.ok) console.log('Note: /loadtest-stats is off, so per-IP limits may trip.');
  } else {
    await startServer();
  }
  console.log(
    `Self-play: ${TARGET_GAMES} games (+${ABANDONS} abandon), ${CONCURRENCY} rooms at once, ` +
      `seed ${SEED}, server ${URL_BASE}, flag tolerance ${TOLERANCE} ms\nOutput: ${outDir}`,
  );

  await fuzzApi();

  const running = new Set();
  const launch = (p) => {
    running.add(p);
    p.finally(() => running.delete(p));
  };
  for (let i = 0; i < ABANDONS; i++) launch(linkTask('rapid', { games: 1, abandonGame: 1 }));
  const tcWeights = [
    ['bullet', 4],
    ['standard', 4],
    ['rapid', 2],
  ];
  let started = 0;
  while (gamesDone + Math.max(0, activeGames) < TARGET_GAMES + ABANDONS || running.size) {
    if (serverExited) break;
    const want = gamesDone + Math.max(0, activeGames) < TARGET_GAMES + ABANDONS;
    if (want && running.size < CONCURRENCY) {
      const tc = weighted(tcWeights);
      launch(rng() < 0.6 ? linkTask(tc) : queueTask(tc));
      started++;
      await sleep(between(30, 150));
      continue;
    }
    await Promise.race([...running, sleep(1000)]);
    if (!want && !running.size) break;
  }
  await Promise.allSettled([...running]);
  await assertHealthy('after the games');
  for (const s of openSockets) s.disconnect();
  await sleep(200);
  await stopServer();
  report(started);
  process.exit(process.exitCode ?? 0);
}

function pct(arr, p) {
  const s = [...arr].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : NaN;
}

function report() {
  const elapsed = ((Date.now() - t0) / 1000).toFixed(0);
  let logText = '';
  try {
    logText = readFileSync(serverLog, 'utf8');
  } catch {
    /* --url: no log */
  }
  const serverErrors = logText
    .split(/\r?\n/)
    .filter((l) => /error|exception|unhandled|warn/i.test(l));
  const rows = [
    ['Run time', `${elapsed} s (seed ${SEED})`],
    ['Games finished', `${gamesDone} in ${stats.rooms} rooms`],
    [
      'By control / source',
      Object.entries(stats.games)
        .sort()
        .map(([k, v]) => `${k} ${v}`)
        .join(', '),
    ],
    [
      'End reasons',
      Object.entries(stats.reasons)
        .map(([k, v]) => `${k} ${v}`)
        .join(', '),
    ],
    ['Snapshots checked', `${stats.snapshots} (${stats.transitions} transitions)`],
    ['Moves checked', `${stats.movesChecked} (sent ${stats.movesSent})`],
    ['4th-piece removals checked', stats.removalsChecked],
    ['Increments checked', stats.incrementsChecked],
    [
      'Winning moves (no increment)',
      `${stats.winningMovesChecked} (${stats.winningMovesWithScheduledInc} where the schedule had one)`,
    ],
    ['Rematch colour swaps checked', stats.rematchSwapsChecked],
    ['Game 1: p1 played X / O', `${stats.firstXisP1[0]} / ${stats.firstXisP1[1]}`],
    ['Late moves rejected (GAME_OVER)', stats.lateMovesRejected],
    [
      'Flag lateness p50 / p99 / max',
      `${pct(stats.flagLateness, 50)} / ${pct(stats.flagLateness, 99)} / ${pct(stats.flagLateness, 100)} ms (n ${stats.flagLateness.length})`,
    ],
    [
      'Forfeit lateness (abandon)',
      stats.forfeitLateness.length ? `${stats.forfeitLateness.join(', ')} ms` : '–',
    ],
    ['Acks (timeouts)', `${stats.acks} (${stats.ackTimeouts})`],
    ['API fuzz calls', stats.fuzzCalls],
    [
      'Probes (expected / raced / sent)',
      Object.entries(stats.probes)
        .sort()
        .map(([k, p]) => `${k} ${p.expected}/${p.raced}/${p.sent}`)
        .join(', '),
    ],
    [
      'Violations',
      violations.size
        ? [...violations.entries()].map(([k, v]) => `${k} ×${v.count}`).join(', ')
        : 'none',
    ],
    ['Server log lines with error/warn', serverErrors.length],
  ];
  const w = Math.max(...rows.map(([k]) => k.length));
  console.log('\n' + rows.map(([k, v]) => `${k.padEnd(w)}  ${v}`).join('\n'));
  for (const [type, v] of violations) {
    console.log(`\n✗ ${type} ×${v.count}`);
    for (const e of v.examples.slice(0, 1)) {
      console.log(
        `  ${e.message}${e.roomId ? `  [room ${e.roomId}, game ${e.game}, seq ${e.seq}]` : ''}`,
      );
      if (e.prev) console.log(`  prev: ${e.prev}`);
      if (e.cur) console.log(`  cur:  ${e.cur}`);
      for (const t of e.trace?.slice(-12) ?? []) console.log(`    ${t}`);
    }
  }
  if (serverErrors.length) {
    console.log('\nServer log (error/warn lines):');
    for (const l of serverErrors.slice(0, 20)) console.log(`  ${l}`);
  }
  const reportPath = join(outDir, 'report.json');
  writeFileSync(
    reportPath,
    JSON.stringify(
      { seed: SEED, stats, violations: Object.fromEntries(violations), serverErrors },
      null,
      2,
    ),
  );
  console.log(`\nFull report: ${reportPath}\nServer log:  ${serverLog}`);
  process.exitCode = violations.size || serverErrors.length ? 1 : 0;
}

process.on('SIGINT', async () => {
  await stopServer();
  report();
  process.exit(130);
});

await main();
