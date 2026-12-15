import { z } from 'zod';
import type { EndReason, GameResult, LastMove, MoveError } from './game.js';
import type { Cell, Mark } from './rules.js';
import { TIME_CONTROL_IDS, type TimeControlId } from './timeControl.js';

// ---------------------------------------------------------------------------
// Client → server payloads (validated on the server)
// ---------------------------------------------------------------------------

export const ROOM_ID_RE = /^[A-Za-z0-9_-]{6,32}$/;

export const roomIdSchema = z.string().regex(ROOM_ID_RE);
export const tokenSchema = z.string().min(16).max(128);

export const timeControlIdSchema = z.enum(TIME_CONTROL_IDS);

export const createRoomSchema = z.object({ timeControl: timeControlIdSchema.optional() }).strict();
export const joinRoomSchema = z.object({ roomId: roomIdSchema, token: tokenSchema }).strict();
export const moveSchema = z.object({ cell: z.number().int().min(0).max(8) }).strict();
export const emptySchema = z.object({}).strict();
export const setTimeControlSchema = z.object({ timeControl: timeControlIdSchema }).strict();
export const pingSchema = z.object({ t0: z.number().finite() }).strict();
export const queueJoinSchema = z
  .object({ token: tokenSchema, timeControl: timeControlIdSchema.optional() })
  .strict();

export type CreateRoomPayload = z.infer<typeof createRoomSchema>;
export type JoinRoomPayload = z.infer<typeof joinRoomSchema>;
export type MovePayload = z.infer<typeof moveSchema>;
export type SetTimeControlPayload = z.infer<typeof setTimeControlSchema>;
export type PingPayload = z.infer<typeof pingSchema>;
export type QueueJoinPayload = z.infer<typeof queueJoinSchema>;

// ---------------------------------------------------------------------------
// Server → client
// ---------------------------------------------------------------------------

export type Seat = 'p1' | 'p2';
export type Role = Seat | 'spectator';
export type Phase = 'waiting' | 'countdown' | 'playing' | 'ended';

export interface PlayerView {
  seat: Seat;
  /** Someone has claimed this seat. */
  joined: boolean;
  connected: boolean;
  /** Server time the player dropped, while disconnected during a game (forfeit countdown). */
  disconnectedAt: number | null;
  /** Clock value as of `turnStartedAt` for the player to move, otherwise frozen value. */
  remainingMs: number;
  movesMade: number;
  pieceCount: number;
}

export interface Snapshot {
  roomId: string;
  seq: number;
  /** The room's time control; look the details up in `TIME_CONTROLS`. Kept across rematches. */
  timeControl: TimeControlId;
  serverNow: number;
  phase: Phase;
  countdownEndsAt: number | null;
  /** Which seat plays which mark in the current game. */
  players: Record<Mark, PlayerView>;
  /** Cell contents only — placement order is deliberately not exposed. */
  board: Cell[];
  toMove: Mark;
  turnStartedAt: number | null;
  lastMove: LastMove | null;
  result: GameResult | null;
  rematch: Record<Seat, boolean>;
  gameNumber: number;
  /** How long a disconnected player has to come back before forfeiting. */
  forfeitMs: number;
}

export type ErrorCode =
  | MoveError
  | 'INVALID_PAYLOAD'
  | 'ROOM_NOT_FOUND'
  | 'NOT_IN_ROOM'
  | 'NOT_A_PLAYER'
  | 'NOT_PLAYING'
  | 'NOT_ENDED'
  /** `room:timeControl` after the opponent joined, or from anyone but the creator. */
  | 'LOCKED'
  /** `queue:join` while holding a seat in a countdown or running game. */
  | 'IN_GAME';

export type Ack<T = object> = ({ ok: true } & T) | { ok: false; error: ErrorCode };

export type CreateRoomAck = Ack<{ roomId: string }>;
export type JoinRoomAck = Ack<{ role: Role; snapshot: Snapshot }>;
/** Quick-match queue state for one socket. `waiting` counts distinct players searching. */
export interface QueueStatus {
  queued: boolean;
  /** Players waiting in this socket's time-control queue. */
  waiting: number;
}

export type PingAck = Ack<{ t0: number; serverNow: number }>;

export interface ClientToServerEvents {
  'room:create': (payload: CreateRoomPayload, ack: (res: CreateRoomAck) => void) => void;
  'room:join': (payload: JoinRoomPayload, ack: (res: JoinRoomAck) => void) => void;
  /** Creator only, before anyone else has taken the second seat. */
  'room:timeControl': (payload: SetTimeControlPayload, ack: (res: Ack) => void) => void;
  'game:move': (payload: MovePayload, ack: (res: Ack) => void) => void;
  'game:resign': (payload: Record<string, never>, ack: (res: Ack) => void) => void;
  'rematch:request': (payload: Record<string, never>, ack: (res: Ack) => void) => void;
  'time:ping': (payload: PingPayload, ack: (res: PingAck) => void) => void;
  'queue:join': (payload: QueueJoinPayload, ack: (res: Ack) => void) => void;
  'queue:leave': (payload: Record<string, never>, ack: (res: Ack) => void) => void;
}

export interface ServerToClientEvents {
  'room:state': (snapshot: Snapshot) => void;
  /** Sent to every queued socket of both players once a pair is found. */
  'queue:matched': (payload: { roomId: string }) => void;
  'queue:status': (status: QueueStatus) => void;
  /** A matched room was called off because a player didn't connect in time. */
  'queue:noshow': (payload: { roomId: string }) => void;
}

export const END_REASON_TEXT: Record<EndReason, string> = {
  line: 'three in a row',
  timeout: 'on time',
  resign: 'by resignation',
  abandon: 'by abandonment',
};
