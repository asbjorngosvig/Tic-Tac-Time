import { existsSync } from 'node:fs';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import sirv from 'sirv';
import { Server } from 'socket.io';
import { createSystemClock, type Clock } from './clock.js';
import { DEFAULT_ROOM_OPTIONS, type RoomOptions } from './room.js';
import { Matchmaker } from './matchmaker.js';
import { PlayerService } from './players.js';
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
}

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
  const players = new PlayerService(store, clock);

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
  attachSocketHandlers(io, rooms, matchmaker, clock, players);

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
