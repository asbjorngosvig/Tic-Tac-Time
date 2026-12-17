import { existsSync } from 'node:fs';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import sirv from 'sirv';
import { Server } from 'socket.io';
import { createSystemClock, type Clock } from './clock.js';
import { DEFAULT_ROOM_OPTIONS, type RoomOptions } from './room.js';
import { Matchmaker } from './matchmaker.js';
import { PasswordHasher, type ScryptParams } from './password.js';
import { PlayerService } from './players.js';
import { DEFAULT_RATE_LIMITS, createRateLimiters, type RateLimitConfig } from './rateLimit.js';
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
}

export const DEFAULT_MAX_ROOMS = 5000;

export interface App {
  http: HttpServer;
  io: GameServer;
  rooms: RoomManager;
  matchmaker: Matchmaker;
  store: Store;
  players: PlayerService;
  listen(port: number, host?: string): Promise<number>;
  close(): Promise<void>;
}

export function createApp(opts: AppOptions = {}): App {
  const clock = opts.clock ?? createSystemClock();
  const rooms = new RoomManager(clock, { ...DEFAULT_ROOM_OPTIONS, ...opts.roomOptions });
  const matchmaker = new Matchmaker(rooms, clock);
  const store = opts.store ?? openSqliteStore(':memory:');
  const limits = createRateLimiters(clock, { ...DEFAULT_RATE_LIMITS, ...opts.rateLimits });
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

  return {
    http,
    io,
    rooms,
    matchmaker,
    store,
    players,
    listen: (port, host) =>
      new Promise((resolve, reject) => {
        http.once('error', reject);
        http.listen(port, host, () => {
          http.off('error', reject);
          resolve((http.address() as AddressInfo).port);
        });
      }),
    close: async () => {
      matchmaker.close();
      rooms.close();
      await new Promise<void>((resolve) => void io.close(() => resolve()));
      await players.settled();
      store.close();
    },
  };
}
