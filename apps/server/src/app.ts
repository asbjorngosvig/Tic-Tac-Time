import { existsSync } from 'node:fs';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import sirv from 'sirv';
import { Server } from 'socket.io';
import { BotService, type BotServiceOptions } from './bots/botService.js';
import { createSystemClock, type Clock } from './clock.js';
import { DEFAULT_ROOM_OPTIONS, type RoomOptions } from './room.js';
import { Matchmaker } from './matchmaker.js';
import { PasswordHasher, type ScryptParams } from './password.js';
import { PlayerService } from './players.js';
import {
  DEFAULT_RATE_LIMITS,
  LOADTEST_RATE_LIMITS,
  createRateLimiters,
  type RateLimitConfig,
} from './rateLimit.js';
import { RoomManager } from './roomManager.js';
import { attachSocketHandlers, type GameServer } from './socket.js';
import { openSqliteStore } from './store/sqliteStore.js';
import type { Store } from './store/store.js';

export interface AppOptions {
  clock?: Clock;
  roomOptions?: Partial<RoomOptions>;
  /** Directory with the built client; served with SPA fallback when it exists. */
  staticDir?: string;
  /** Accounts and ratings. Defaults to an in-memory SQLite database (tests); closed on close(). */
  store?: Store;
  /** Reverse proxies to trust for X-Forwarded-For (`TRUST_PROXY`). Default 0: ignore it. */
  trustProxy?: number;
  /** Overrides for the per-IP rate limits (tests turn most of them off). */
  rateLimits?: Partial<RateLimitConfig>;
  /** `room:create` answers SERVER_BUSY at this many rooms (`TTT_MAX_ROOMS`). */
  maxRooms?: number;
  /** scrypt cost for new password hashes; lowered in tests only. */
  scryptParams?: ScryptParams;
  /**
   * Load-test mode (`TTT_LOADTEST=1`, never in normal production): lifts the per-IP limits on
   * rooms, names, registrations and queue joins (login limits stay) and serves process stats at
   * `/loadtest-stats` for `scripts/loadtest.mjs`.
   */
  loadtest?: boolean;
  /**
   * Ladder bots in quick match (`TTT_BOTS`, on by default in production). Off unless set, so
   * tests opt in. An object turns them on with options (a seeded rng, names).
   */
  bots?: boolean | BotServiceOptions;
}

export const DEFAULT_MAX_ROOMS = 5000;

export interface App {
  http: HttpServer;
  io: GameServer;
  rooms: RoomManager;
  matchmaker: Matchmaker;
  store: Store;
  players: PlayerService;
  /** Null when bots are off. */
  bots: BotService | null;
  listen(port: number, host?: string): Promise<number>;
  close(): Promise<void>;
}

export function createApp(opts: AppOptions = {}): App {
  const clock = opts.clock ?? createSystemClock();
  const rooms = new RoomManager(clock, { ...DEFAULT_ROOM_OPTIONS, ...opts.roomOptions });
  const matchmaker = new Matchmaker(rooms, clock);
  const store = opts.store ?? openSqliteStore(':memory:');
  const limits = createRateLimiters(clock, {
    ...DEFAULT_RATE_LIMITS,
    ...(opts.loadtest ? LOADTEST_RATE_LIMITS : {}),
    ...opts.rateLimits,
  });
  const loopDelay = opts.loadtest ? monitorEventLoopDelay({ resolution: 10 }) : null;
  loopDelay?.enable();
  const players = new PlayerService(store, clock, {
    limits,
    hasher: new PasswordHasher(opts.scryptParams),
  });

  const serveStatic =
    opts.staticDir && existsSync(opts.staticDir)
      ? sirv(opts.staticDir, { single: true, etag: true, gzip: true })
      : null;

  const http = createHttpServer((req, res) => {
    if (req.url === '/healthz') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
      return;
    }
    if (loopDelay && req.url === '/loadtest-stats') {
      // Process numbers only: no names, tokens, IPs or room ids.
      const mem = process.memoryUsage();
      const cpu = process.cpuUsage();
      const body = {
        timeMs: performance.now(),
        rss: mem.rss,
        heapUsed: mem.heapUsed,
        cpuUserUs: cpu.user,
        cpuSystemUs: cpu.system,
        loopDelayP99Ms: loopDelay.percentile(99) / 1e6,
        loopDelayMaxMs: loopDelay.max / 1e6,
        rooms: rooms.size,
        sockets: io.engine.clientsCount,
      };
      loopDelay.reset();
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
      return;
    }
    if (serveStatic) {
      serveStatic(req, res, () => {
        res.writeHead(404).end('Not found');
      });
      return;
    }
    res.writeHead(404).end('Not found');
  });

  const io: GameServer = new Server(http, { serveClient: false });
  attachSocketHandlers(io, rooms, matchmaker, clock, players, {
    limits,
    trustProxy: opts.trustProxy ?? 0,
    maxRooms: opts.maxRooms ?? DEFAULT_MAX_ROOMS,
  });

  const bots = opts.bots
    ? new BotService(store, players, rooms, matchmaker, clock, opts.bots === true ? {} : opts.bots)
    : null;

  return {
    http,
    io,
    rooms,
    matchmaker,
    store,
    players,
    bots,
    listen: (port, host) =>
      new Promise((resolve, reject) => {
        http.once('error', reject);
        http.listen(port, host, () => {
          http.off('error', reject);
          resolve((http.address() as AddressInfo).port);
        });
      }),
    close: async () => {
      loopDelay?.disable();
      await bots?.ready;
      bots?.close();
      matchmaker.close();
      rooms.close();
      await new Promise<void>((resolve) => void io.close(() => resolve()));
      await players.settled();
      store.close();
    },
  };
}
