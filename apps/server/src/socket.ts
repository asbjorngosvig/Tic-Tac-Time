import type { Server, Socket } from 'socket.io';
import {
  createRoomSchema,
  emptySchema,
  joinRoomSchema,
  moveSchema,
  pingSchema,
  setRankedSchema,
  setTimeControlSchema,
  queueJoinSchema,
  tokenOnlySchema,
  tokenSchema,
  type Ack,
  type ClientToServerEvents,
  type Role,
  type ServerToClientEvents,
} from '@ttt/shared';
import { attachAccountHandlers } from './accountSocket.js';
import { clientIp } from './clientIp.js';
import type { Clock } from './clock.js';
import { handler } from './handler.js';
import type { Matchmaker } from './matchmaker.js';
import { sha256, type PlayerService } from './players.js';
import type { RateLimiters } from './rateLimit.js';
import type { Room } from './room.js';
import type { RoomManager } from './roomManager.js';

interface SocketData {
  roomId: string | null;
  role: Role | null;
  /** The client's IP (behind a trusted proxy: from X-Forwarded-For); keys the rate limits. */
  ip: string;
  /** The session token this socket last sent (any event with a `token`), for presence. */
  token: string | null;
}

/** Socket.IO room holding every socket of one session token (by hash, never the raw token). */
const tokenRoom = (tokenHash: string): string => `tok:${tokenHash}`;

export interface SocketOptions {
  limits: RateLimiters;
  /** Reverse proxies to trust for X-Forwarded-For (0 = none). */
  trustProxy: number;
  /** `room:create` answers SERVER_BUSY once this many rooms exist. */
  maxRooms: number;
}

export type GameServer = Server<ClientToServerEvents, ServerToClientEvents, object, SocketData>;
type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, object, SocketData>;

export function attachSocketHandlers(
  io: GameServer,
  rooms: RoomManager,
  matchmaker: Matchmaker,
  clock: Clock,
  players: PlayerService,
  opts: SocketOptions,
): void {
  const { limits } = opts;
  /** The token's logged-in account, or null for a guest. */
  const accountIdOf = async (token: string): Promise<number | null> =>
    (await players.identify(token, 'standard'))?.accountId ?? null;

  /**
   * Which session tokens have a socket connected (any page). A seated player counts as present
   * while one does, so leaving the game page doesn't start the 30 s forfeit.
   */
  const online = new Map<string, Set<string>>();
  const setPresence = (token: string, isOnline: boolean): void => {
    for (const room of rooms.roomsWith(token)) room.setOnline(token, isOnline);
  };

  rooms.onRoomCreated = (room: Room) => {
    room.onChange = () => io.to(room.id).emit('room:state', room.snapshot());
    room.isOnline = (token) => online.has(token);
    players.attachRoom(room);
  };
  // A name change, login or logout shows up in every room where that token is seated.
  players.onSessionChanged = (token) => {
    for (const room of rooms.roomsWith(token)) {
      const seat = room.seatOf(token);
      if (seat) void players.refreshSeat(room, seat);
    }
  };

  // Another browser changed the account's password: those tokens are logged out. Tell their open
  // sockets, and show the seats they hold without the account.
  players.onLoggedOut = (hashes) => {
    const out = new Set(hashes);
    io.to(hashes.map(tokenRoom)).emit('session:ended', { reason: 'passwordChanged' });
    for (const room of rooms.all()) {
      for (const seat of ['p1', 'p2'] as const) {
        const token = room.tokenOf(seat);
        if (token && out.has(sha256(token))) void players.refreshSeat(room, seat);
      }
    }
  };

  matchmaker.onMatched = ({ roomId, players }) => {
    for (const { members } of players) {
      for (const id of members) io.to(id).emit('queue:matched', { roomId });
    }
  };
  matchmaker.onNoShow = (roomId) => {
    io.to(roomId).emit('queue:noshow', { roomId });
    for (const id of io.sockets.adapter.rooms.get(roomId) ?? []) {
      const s = io.sockets.sockets.get(id);
      if (!s) continue;
      void s.leave(roomId);
      s.data.roomId = null;
      s.data.role = null;
    }
  };
  // Seated in a live game from another tab: no match. The client re-joins and is told IN_GAME.
  matchmaker.onDropped = ({ members }, tc) => {
    for (const id of members) {
      io.to(id).emit('queue:status', { queued: false, waiting: matchmaker.waitingIn(tc) });
    }
  };
  matchmaker.onChange = (tc) => {
    const status = { queued: true, waiting: matchmaker.waitingIn(tc) };
    for (const id of matchmaker.members(tc)) io.to(id).emit('queue:status', status);
  };

  io.on('connection', (socket: GameSocket) => {
    socket.data.roomId = null;
    socket.data.role = null;
    const ip = clientIp(socket.handshake, opts.trustProxy);
    socket.data.ip = ip;
    socket.data.token = null;

    /** Records the token this socket speaks for (clients send it with hello, join, queue …). */
    const noteToken = (token: string): void => {
      const prev = socket.data.token;
      if (prev === token) return;
      if (prev) dropToken(prev);
      socket.data.token = token;
      void socket.join(tokenRoom(sha256(token)));
      let set = online.get(token);
      if (!set) online.set(token, (set = new Set()));
      set.add(socket.id);
      if (set.size === 1) setPresence(token, true);
    };
    const dropToken = (token: string): void => {
      void socket.leave(tokenRoom(sha256(token)));
      const set = online.get(token);
      if (!set) return;
      set.delete(socket.id);
      if (set.size > 0) return;
      online.delete(token);
      setPresence(token, false);
    };
    socket.use(([, payload], next) => {
      const token: unknown = (payload as { token?: unknown } | null)?.token;
      if (tokenSchema.safeParse(token).success) noteToken(token as string);
      next();
    });

    const currentRoom = (): Room | undefined =>
      socket.data.roomId ? rooms.get(socket.data.roomId) : undefined;

    const leaveQueue = (): void => {
      const tc = matchmaker.controlOf(socket.id);
      if (tc && matchmaker.leave(socket.id)) {
        socket.emit('queue:status', { queued: false, waiting: matchmaker.waitingIn(tc) });
      }
    };

    const leaveCurrent = (): void => {
      const room = currentRoom();
      const role = socket.data.role;
      if (room) {
        void socket.leave(room.id);
        if (role && role !== 'spectator') room.disconnect(role);
      }
      socket.data.roomId = null;
      socket.data.role = null;
    };

    /** Runs `fn` with the caller's room and seat, rejecting spectators and strangers. */
    const asPlayer = (fn: (room: Room, seat: 'p1' | 'p2') => Ack): Ack => {
      const room = currentRoom();
      if (!room) return { ok: false, error: 'NOT_IN_ROOM' };
      const role = socket.data.role;
      if (role !== 'p1' && role !== 'p2') return { ok: false, error: 'NOT_A_PLAYER' };
      return fn(room, role);
    };

    socket.on(
      'room:create',
      handler(createRoomSchema, async ({ timeControl, token, ranked }) => {
        // One live game per player, like `queue:join`: a new room would forfeit the old game.
        const live = token ? rooms.liveRoomOf(token) : undefined;
        if (live) return { ok: false as const, error: 'IN_GAME' as const, roomId: live.id };
        if (ranked && !(token && (await accountIdOf(token)) !== null)) {
          return { ok: false as const, error: 'ACCOUNT_REQUIRED' as const };
        }
        if (!limits.roomCreate.take(ip)) {
          return { ok: false as const, error: 'RATE_LIMITED' as const };
        }
        if (rooms.size >= opts.maxRooms) rooms.sweep();
        if (rooms.size >= opts.maxRooms) {
          return { ok: false as const, error: 'SERVER_BUSY' as const };
        }
        const room = rooms.create(timeControl);
        if (ranked) room.setRanked('p1', true);
        return { ok: true as const, roomId: room.id };
      }),
    );

    socket.on(
      'room:join',
      handler(joinRoomSchema, async ({ roomId, token, watch }) => {
        let room = rooms.get(roomId);
        if (!room) return { ok: false as const, error: 'ROOM_NOT_FOUND' as const };
        // Ranked: a new player takes a seat only with an account, and not the opponent's.
        const free = room.freeSeat;
        if (room.ranked && watch !== true && free && !room.holdsSeat(token)) {
          const mine = await accountIdOf(token);
          if (mine === null) return { ok: false as const, error: 'ACCOUNT_REQUIRED' as const };
          const otherToken = room.tokenOf(free === 'p1' ? 'p2' : 'p1');
          if (otherToken && (await accountIdOf(otherToken)) === mine) {
            return { ok: false as const, error: 'SAME_ACCOUNT' as const };
          }
          room = rooms.get(roomId);
          if (!room) return { ok: false as const, error: 'ROOM_NOT_FOUND' as const };
          if (socket.disconnected) return { ok: false as const, error: 'NOT_IN_ROOM' as const };
        }
        leaveQueue();
        leaveCurrent();
        const role = room.claim(token, watch === true);
        socket.data.roomId = room.id;
        socket.data.role = role;
        void socket.join(room.id);
        if (role !== 'spectator') {
          room.connect(role);
          // Show the player's nickname and rating (looked up on every join).
          void players.refreshSeat(room, role);
        }
        return { ok: true as const, role, snapshot: room.snapshot() };
      }),
    );

    socket.on(
      'room:timeControl',
      handler(setTimeControlSchema, ({ timeControl }) =>
        asPlayer((room, seat) => {
          const res = room.setTimeControl(seat, timeControl);
          // Ratings are per control: show the creator's rating in the new one.
          if (res.ok) void players.refreshSeat(room, seat);
          return res;
        }),
      ),
    );

    socket.on(
      'room:ranked',
      handler(setRankedSchema, async ({ ranked }) => {
        const room = currentRoom();
        const token = room?.tokenOf('p1');
        // Switching to ranked needs the creator to have an account (checked before the lock, so
        // a stranger still gets LOCKED below).
        if (ranked && room && token && socket.data.role === 'p1') {
          if ((await accountIdOf(token)) === null) {
            return { ok: false as const, error: 'ACCOUNT_REQUIRED' as const };
          }
        }
        return asPlayer((r, seat) => r.setRanked(seat, ranked));
      }),
    );

    socket.on(
      'game:move',
      handler(moveSchema, ({ cell }) => asPlayer((room, seat) => room.move(seat, cell))),
    );

    socket.on(
      'game:resign',
      handler(emptySchema, () => asPlayer((room, seat) => room.resign(seat))),
    );

    socket.on(
      'rematch:request',
      handler(emptySchema, () => asPlayer((room, seat) => room.requestRematch(seat))),
    );

    socket.on(
      'time:ping',
      handler(pingSchema, ({ t0 }) => ({ ok: true as const, t0, serverNow: clock.now() })),
    );

    socket.on(
      'queue:join',
      handler(queueJoinSchema, ({ token, timeControl }) => {
        // One live game per player: finish or resign it first.
        const live = rooms.liveRoomOf(token);
        if (live) return { ok: false as const, error: 'IN_GAME' as const, roomId: live.id };
        if (!limits.queueJoin.take(ip)) {
          return { ok: false as const, error: 'RATE_LIMITED' as const };
        }
        matchmaker.join(socket.id, token, timeControl);
        return { ok: true as const };
      }),
    );

    socket.on(
      'queue:leave',
      handler(emptySchema, () => {
        leaveQueue();
        return { ok: true as const };
      }),
    );

    socket.on(
      'game:live',
      handler(tokenOnlySchema, ({ token }) => ({
        ok: true as const,
        roomId: rooms.liveRoomOf(token)?.id ?? null,
      })),
    );

    attachAccountHandlers(socket, players, ip);

    socket.on('disconnect', () => {
      matchmaker.leave(socket.id);
      // Gone from the server first, so leaving the room starts the forfeit countdown if this was
      // the token's last socket.
      const token = socket.data.token;
      socket.data.token = null;
      const set = token ? online.get(token) : undefined;
      set?.delete(socket.id);
      const last = token !== null && set?.size === 0;
      if (last) online.delete(token);
      leaveCurrent();
      if (last) setPresence(token, false);
    });
  });
}
