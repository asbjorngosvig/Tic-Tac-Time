import type { Server, Socket } from 'socket.io';
import {
  createRoomSchema,
  emptySchema,
  joinRoomSchema,
  moveSchema,
  pingSchema,
  setTimeControlSchema,
  queueJoinSchema,
  tokenOnlySchema,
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
import type { PlayerService } from './players.js';
import type { RateLimiters } from './rateLimit.js';
import type { Room } from './room.js';
import type { RoomManager } from './roomManager.js';

interface SocketData {
  roomId: string | null;
  role: Role | null;
  /** The client's IP (behind a trusted proxy: from X-Forwarded-For); keys the rate limits. */
  ip: string;
}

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
  rooms.onRoomCreated = (room: Room) => {
    room.onChange = () => io.to(room.id).emit('room:state', room.snapshot());
    players.attachRoom(room);
  };
  // A name change, login or logout shows up in every room where that token is seated.
  players.onSessionChanged = (token) => {
    for (const room of rooms.roomsWith(token)) {
      const seat = room.seatOf(token);
      if (seat) void players.refreshSeat(room, seat);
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
      handler(createRoomSchema, ({ timeControl, token }) => {
        // One live game per player, like `queue:join`: a new room would forfeit the old game.
        const live = token ? rooms.liveRoomOf(token) : undefined;
        if (live) return { ok: false as const, error: 'IN_GAME' as const, roomId: live.id };
        if (!limits.roomCreate.take(ip)) {
          return { ok: false as const, error: 'RATE_LIMITED' as const };
        }
        if (rooms.size >= opts.maxRooms) rooms.sweep();
        if (rooms.size >= opts.maxRooms) {
          return { ok: false as const, error: 'SERVER_BUSY' as const };
        }
        return { ok: true as const, roomId: rooms.create(timeControl).id };
      }),
    );

    socket.on(
      'room:join',
      handler(joinRoomSchema, ({ roomId, token, watch }) => {
        const room = rooms.get(roomId);
        if (!room) return { ok: false as const, error: 'ROOM_NOT_FOUND' as const };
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
      leaveCurrent();
    });
  });
}
