#!/usr/bin/env node
// Load test for a Tic Tac Time server: simulated pairs of players play real games (link rooms,
// legal random moves, rematches) and the script reports move latency, broadcast latency, errors
// and, if the server runs with TTT_LOADTEST=1, its memory, CPU and event-loop delay.
//
//   pnpm loadtest --url http://localhost:3000 --games 50 --ramp 10 --duration 60
//
// From one machine every simulated player shares an IP, so the server's per-IP limits on rooms
// and names trip after ~10 games. Start the server with TTT_LOADTEST=1 for the test (and never
// leave it on): see DEPLOY.md, "Load testing".

import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { parseArgs, promisify } from 'node:util';

// socket.io-client is a dependency of the client app (pnpm doesn't hoist it to the root).
const require = createRequire(new URL('../apps/client/package.json', import.meta.url));
const { io } = require('socket.io-client');

const HELP = `Usage: pnpm loadtest [options]

  --url <url>           server to test (default http://localhost:3000)
  --games <n>           concurrent games, two players each (default 50)
  --ramp <s>            spread the game starts over this many seconds (default 10)
  --duration <s>        keep playing this long after the ramp (default 60)
  --move-delay <ms>     average think time before a move (default 1000)
  --spread <ms>         think time varies by ± this much, uniformly (default 600)
  --time-control <id>   bullet | standard | rapid (default standard)
  --polling             start on HTTP long-polling and upgrade, like a browser (default: WebSocket only)
  --pid <pid>           sample this local process's memory and CPU (when /loadtest-stats is off)
  --json                print the summary as JSON
  -h, --help            show this help
`;

const { values: args } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://localhost:3000' },
    games: { type: 'string', default: '50' },
    ramp: { type: 'string', default: '10' },
    duration: { type: 'string', default: '60' },
    'move-delay': { type: 'string', default: '1000' },
    spread: { type: 'string', default: '600' },
    'time-control': { type: 'string', default: 'standard' },
    polling: { type: 'boolean', default: false },
    pid: { type: 'string' },
    json: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});
if (args.help) {
  process.stdout.write(HELP);
  process.exit(0);
}

const num = (name, min = 0) => {
  const v = Number(args[name]);
  if (!Number.isFinite(v) || v < min) {
    console.error(`--${name} must be a number ≥ ${min}, got "${args[name]}"`);
    process.exit(2);
  }
  return v;
};
const url = args.url.replace(/\/+$/, '');
const games = Math.floor(num('games', 1));
const rampMs = num('ramp') * 1000;
const durationMs = num('duration', 1) * 1000;
const moveDelay = num('move-delay');
const spread = Math.min(num('spread'), moveDelay);
const timeControl = args['time-control'];
const pid = args.pid ? Math.floor(num('pid', 1)) : null;
const log = args.json ? () => {} : (msg) => console.log(msg);

// ---------------------------------------------------------------------------
// Measurements
// ---------------------------------------------------------------------------

const stats = {
  moveAck: [], // ms: game:move emitted → ack received
  broadcast: [], // ms: game:move emitted → the opponent's room:state with that move
  moves: 0,
  gamesCompleted: 0,
  endReasons: {},
  errors: {}, // code → count (ack errors, connection errors)
  connected: 0,
  peakConnected: 0,
  server: [], // samples from /loadtest-stats or --pid
};
const countError = (code) => (stats.errors[code] = (stats.errors[code] ?? 0) + 1);

/** Nearest-rank percentile of a sorted array. */
const pct = (sorted, p) =>
  sorted.length
    ? sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]
    : NaN;

// ---------------------------------------------------------------------------
// Simulated players
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const think = () => moveDelay - spread + Math.random() * 2 * spread;
const token = () => randomBytes(18).toString('base64url');
let nameCounter = 0;
const nextName = () => `lt${process.pid % 1000}x${(nameCounter++).toString(36)}`.slice(0, 16);

const started = performance.now();
let stopping = false; // after the duration: finish no new moves/rematches, then disconnect
const sockets = new Set();

function connect() {
  return new Promise((resolve, reject) => {
    const socket = io(url, {
      transports: args.polling ? ['polling', 'websocket'] : ['websocket'],
      forceNew: true,
      reconnection: false,
      timeout: 20_000,
    });
    socket.once('connect', () => {
      sockets.add(socket);
      stats.connected++;
      stats.peakConnected = Math.max(stats.peakConnected, stats.connected);
      socket.on('disconnect', (reason) => {
        sockets.delete(socket);
        stats.connected--;
        if (!stopping) countError(`disconnect:${reason}`);
      });
      resolve(socket);
    });
    socket.once('connect_error', (err) => {
      countError(`connect_error:${err.message}`);
      socket.close();
      reject(err);
    });
  });
}

/** Emits with an ack; records `ok: false` replies and timeouts by error code. */
async function call(socket, event, payload) {
  try {
    const res = await socket.timeout(20_000).emitWithAck(event, payload);
    if (!res.ok) countError(res.error);
    return res;
  } catch {
    countError(`${event}:timeout`);
    return { ok: false, error: 'TIMEOUT' };
  }
}

/** Two players in one link room, playing and rematching until the test stops. */
async function runGame() {
  const tokens = [token(), token()];
  let a, b;
  try {
    [a, b] = await Promise.all([connect(), connect()]);
  } catch {
    return;
  }
  const pair = { sentAt: { X: null, O: null }, countedGame: 0 };

  const players = [a, b].map((socket, i) => ({
    socket,
    token: tokens[i],
    seat: null,
    last: null,
    act: null,
    onState: null,
  }));
  for (const p of players) {
    const hello = await call(p.socket, 'session:hello', { token: p.token, name: nextName() });
    if (!hello.ok) return;
  }
  const created = await call(a, 'room:create', { timeControl });
  if (!created.ok) return;

  for (const p of players) {
    let pendingSeq = -1; // the snapshot we've already scheduled a move for
    let rematchFor = 0; // the game we've already asked a rematch after

    /** Reacts to the latest snapshot: measure, count, and schedule a move or rematch. */
    const act = (s) => {
      const myMark = s.players.X.seat === p.seat ? 'X' : 'O';

      // Broadcast latency: the opponent's move reaching me.
      const by = s.lastMove?.by;
      if (by && by !== myMark && pair.sentAt[by] !== null) {
        stats.broadcast.push(performance.now() - pair.sentAt[by]);
        pair.sentAt[by] = null;
      }

      if (s.phase === 'ended' && s.gameNumber > pair.countedGame) {
        pair.countedGame = s.gameNumber; // count each game once per pair
        stats.gamesCompleted++;
        const reason = s.result?.reason ?? 'unknown';
        stats.endReasons[reason] = (stats.endReasons[reason] ?? 0) + 1;
      }
      if (stopping || pendingSeq === s.seq) return;

      if (s.phase === 'playing' && s.toMove === myMark) {
        pendingSeq = s.seq;
        setTimeout(() => void move(s), think());
      } else if (s.phase === 'ended' && !s.rematch[p.seat] && rematchFor < s.gameNumber) {
        rematchFor = s.gameNumber;
        setTimeout(
          () => {
            if (!stopping) void call(p.socket, 'rematch:request', {});
          },
          500 + Math.random() * 1500,
        );
      }
    };

    const move = async (s) => {
      // Only move if nothing newer arrived meanwhile (e.g. the game ended on time).
      if (stopping || p.last !== s) return;
      // Empty cells only: the oldest piece still occupies its cell until the 4th is placed.
      const empty = s.board.flatMap((c, cell) => (c === null ? [cell] : []));
      const cell = empty[Math.floor(Math.random() * empty.length)];
      const mark = s.toMove;
      const t0 = performance.now();
      pair.sentAt[mark] = t0;
      const res = await call(p.socket, 'game:move', { cell });
      stats.moveAck.push(performance.now() - t0);
      if (res.ok) stats.moves++;
      else pair.sentAt[mark] = null;
    };

    p.onState = (s) => {
      if (p.last && s.seq <= p.last.seq) return; // drop stale snapshots, like the real client
      p.last = s;
      if (p.seat) act(s); // broadcasts can arrive before our own join ack
    };
    p.act = act;
    p.socket.on('room:state', p.onState);
  }

  for (const p of players) {
    const joined = await call(p.socket, 'room:join', { roomId: created.roomId, token: p.token });
    if (!joined.ok) return;
    p.seat = joined.role;
    // Broadcasts may have arrived before this ack: act on whichever snapshot is newest.
    if (!p.last || joined.snapshot.seq > p.last.seq) p.last = joined.snapshot;
    p.act(p.last);
  }
}

// ---------------------------------------------------------------------------
// Server sampling: /loadtest-stats (TTT_LOADTEST=1) or a local --pid
// ---------------------------------------------------------------------------

async function sampleEndpoint() {
  try {
    const res = await fetch(`${url}/loadtest-stats`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

const execFileP = promisify(execFile);
async function samplePid() {
  try {
    if (process.platform === 'linux') {
      const stat = (await readFile(`/proc/${pid}/stat`, 'utf8')).split(') ')[1].split(' ');
      const ticks = 100; // USER_HZ on every mainstream Linux
      const status = await readFile(`/proc/${pid}/status`, 'utf8');
      const rssKb = Number(/VmRSS:\s+(\d+)/.exec(status)?.[1] ?? 0);
      return {
        timeMs: performance.now(),
        rss: rssKb * 1024,
        cpuUserUs: (Number(stat[11]) / ticks) * 1e6,
        cpuSystemUs: (Number(stat[12]) / ticks) * 1e6,
      };
    }
    if (process.platform === 'win32') {
      const { stdout } = await execFileP('powershell.exe', [
        '-NoProfile',
        '-Command',
        `$p = Get-Process -Id ${pid}; "$($p.WorkingSet64) $($p.UserProcessorTime.TotalMilliseconds) $($p.PrivilegedProcessorTime.TotalMilliseconds)"`,
      ]);
      const [rss, user, sys] = stdout.trim().split(/\s+/).map(Number);
      return { timeMs: performance.now(), rss, cpuUserUs: user * 1000, cpuSystemUs: sys * 1000 };
    }
    const { stdout } = await execFileP('ps', ['-o', 'rss=,time=', '-p', String(pid)]);
    const [rssKb, time] = stdout.trim().split(/\s+/);
    const secs = time.split(':').reduce((acc, part) => acc * 60 + Number(part), 0);
    return {
      timeMs: performance.now(),
      rss: Number(rssKb) * 1024,
      cpuUserUs: secs * 1e6,
      cpuSystemUs: 0,
    };
  } catch {
    return null;
  }
}

let serverSource = null; // 'endpoint' | 'pid' | null
async function sampleServer() {
  let s = null;
  if (serverSource !== 'pid') {
    s = await sampleEndpoint();
    if (s) serverSource = 'endpoint';
  }
  if (!s && pid) {
    s = await samplePid();
    if (s) serverSource = 'pid';
  }
  if (!s) return null;
  // CPU % of one core since the previous sample (100% = one core fully busy).
  const prev = stats.server.at(-1);
  if (prev) {
    const cpuUs = s.cpuUserUs + s.cpuSystemUs - prev.cpuUserUs - prev.cpuSystemUs;
    const wallMs = s.timeMs - prev.timeMs;
    s.cpuPct = wallMs > 0 ? (cpuUs / 1000 / wallMs) * 100 : 0;
  }
  // The script's own clock for --pid; the endpoint's timeMs is the server's (same units).
  stats.server.push(s);
  return s;
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

const mb = (bytes) => (bytes / 1024 / 1024).toFixed(0);
const f1 = (n) => (Number.isFinite(n) ? n.toFixed(1) : '–');

async function main() {
  // Fail fast if the server isn't there.
  try {
    const res = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (err) {
    console.error(`Can't reach ${url}/healthz: ${err.message}`);
    process.exit(1);
  }
  const baseline = await sampleServer();
  log(
    `Load test: ${games} games (${games * 2} players) against ${url}, ` +
      `ramp ${rampMs / 1000} s, then ${durationMs / 1000} s; move delay ${moveDelay} ± ${spread} ms, ` +
      `${timeControl}, ${args.polling ? 'polling → websocket' : 'websocket'}`,
  );
  log(
    baseline
      ? `Server stats from ${serverSource === 'endpoint' ? '/loadtest-stats' : `pid ${pid}`}: RSS ${mb(baseline.rss)} MB before the test`
      : 'No server stats (start the server with TTT_LOADTEST=1, or pass --pid for a local server)',
  );

  let lastMoves = 0;
  let lastAck = 0;
  const progress = setInterval(async () => {
    const s = await sampleServer();
    const elapsed = (performance.now() - started) / 1000;
    const acks = stats.moveAck.slice(lastAck).sort((x, y) => x - y);
    const movesPerSec = (stats.moves - lastMoves) / 5;
    lastMoves = stats.moves;
    lastAck = stats.moveAck.length;
    log(
      `${elapsed.toFixed(0).padStart(4)} s  sockets ${String(stats.connected).padStart(4)}  ` +
        `moves/s ${movesPerSec.toFixed(0).padStart(4)}  ack p95 ${f1(pct(acks, 95)).padStart(6)} ms  ` +
        `games ${String(stats.gamesCompleted).padStart(5)}  errors ${Object.values(stats.errors).reduce((a, b) => a + b, 0)}` +
        (s
          ? `  | server RSS ${mb(s.rss)} MB  CPU ${f1(s.cpuPct)} %` +
            (s.loopDelayP99Ms !== undefined ? `  loop p99 ${f1(s.loopDelayP99Ms)} ms` : '')
          : ''),
    );
  }, 5000);

  // Ramp up: start the games evenly over --ramp seconds.
  const starts = [];
  for (let i = 0; i < games; i++) {
    starts.push(runGame().catch((err) => countError(`crash:${err.message}`)));
    if (rampMs && i < games - 1) await sleep(rampMs / games);
  }
  await sleep(Math.max(0, started + rampMs + durationMs - performance.now()));

  stopping = true;
  clearInterval(progress);
  await Promise.allSettled(starts);
  const final = await sampleServer();
  for (const s of sockets) s.disconnect();
  printSummary((performance.now() - started) / 1000, final);
  process.exit(0);
}

/** Average CPU % over the whole run, from the cumulative counters (steadier than the samples). */
function cpuAvg(samples) {
  const first = samples[0];
  const last = samples.at(-1);
  if (!first || !last || last === first) return null;
  const cpuUs = last.cpuUserUs + last.cpuSystemUs - first.cpuUserUs - first.cpuSystemUs;
  return Number(((cpuUs / 1000 / (last.timeMs - first.timeMs)) * 100).toFixed(1));
}

function printSummary(elapsedSec, final) {
  const acks = [...stats.moveAck].sort((x, y) => x - y);
  const bc = [...stats.broadcast].sort((x, y) => x - y);
  const server = stats.server.filter((s) => s.cpuPct !== undefined);
  const peakRss = Math.max(...stats.server.map((s) => s.rss), 0);
  const cpu = server.map((s) => s.cpuPct);
  const loop = stats.server.map((s) => s.loopDelayP99Ms).filter((n) => n !== undefined);

  const summary = {
    config: {
      url,
      games,
      players: games * 2,
      rampSec: rampMs / 1000,
      durationSec: durationMs / 1000,
      moveDelayMs: moveDelay,
      spreadMs: spread,
      timeControl,
      transport: args.polling ? 'polling+websocket' : 'websocket',
    },
    elapsedSec: Number(elapsedSec.toFixed(1)),
    peakSockets: stats.peakConnected,
    moves: stats.moves,
    movesPerSec: Number((stats.moves / elapsedSec).toFixed(1)),
    gamesCompleted: stats.gamesCompleted,
    endReasons: stats.endReasons,
    moveAckMs: {
      n: acks.length,
      p50: pct(acks, 50),
      p95: pct(acks, 95),
      p99: pct(acks, 99),
      max: acks.at(-1) ?? NaN,
    },
    broadcastMs: {
      n: bc.length,
      p50: pct(bc, 50),
      p95: pct(bc, 95),
      p99: pct(bc, 99),
      max: bc.at(-1) ?? NaN,
    },
    errors: stats.errors,
    server: stats.server.length
      ? {
          source: serverSource,
          rssStartMb: Number(mb(stats.server[0].rss)),
          rssPeakMb: Number(mb(peakRss)),
          rssEndMb: final ? Number(mb(final.rss)) : null,
          cpuAvgPct: cpuAvg(stats.server),
          cpuPeakPct: cpu.length ? Number(Math.max(...cpu).toFixed(1)) : null,
          loopDelayP99MaxMs: loop.length ? Number(Math.max(...loop).toFixed(1)) : null,
        }
      : null,
  };

  if (args.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }
  const rows = [
    ['Games (players)', `${games} (${games * 2})`],
    ['Peak connected sockets', summary.peakSockets],
    ['Run time', `${summary.elapsedSec} s`],
    ['Moves (per second)', `${summary.moves} (${summary.movesPerSec})`],
    [
      'Games completed',
      `${summary.gamesCompleted}  ${Object.entries(summary.endReasons)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ')}`,
    ],
    [
      'game:move ack p50 / p95 / p99 / max',
      `${f1(summary.moveAckMs.p50)} / ${f1(summary.moveAckMs.p95)} / ${f1(summary.moveAckMs.p99)} / ${f1(summary.moveAckMs.max)} ms`,
    ],
    [
      'Move → opponent state p50 / p95 / p99',
      `${f1(summary.broadcastMs.p50)} / ${f1(summary.broadcastMs.p95)} / ${f1(summary.broadcastMs.p99)} ms`,
    ],
    [
      'Errors',
      Object.keys(summary.errors).length
        ? Object.entries(summary.errors)
            .map(([k, v]) => `${k} ×${v}`)
            .join(', ')
        : 'none',
    ],
  ];
  if (summary.server) {
    const s = summary.server;
    rows.push(
      [
        'Server RSS start / peak / end',
        `${s.rssStartMb} / ${s.rssPeakMb} / ${s.rssEndMb ?? '–'} MB`,
      ],
      ['Server CPU avg / peak (100% = 1 core)', `${f1(s.cpuAvgPct)} / ${f1(s.cpuPeakPct)} %`],
    );
    if (s.loopDelayP99MaxMs !== null) {
      rows.push(['Event-loop delay p99 (worst sample)', `${f1(s.loopDelayP99MaxMs)} ms`]);
    }
  }
  if (summary.errors.RATE_LIMITED) {
    rows.push([
      'Note',
      'RATE_LIMITED: the server limits rooms/names per IP. Run it with TTT_LOADTEST=1 for the test.',
    ]);
  }
  const w = Math.max(...rows.map(([k]) => k.length));
  console.log('\n' + rows.map(([k, v]) => `${k.padEnd(w)}  ${v}`).join('\n'));
}

process.on('SIGINT', () => {
  stopping = true;
  for (const s of sockets) s.disconnect();
  printSummary((performance.now() - started) / 1000, null);
  process.exit(130);
});

await main();
