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

// Accounts, profiles, leaderboards. Nicknames and codes are checked by the handlers (with
// specific error codes), so the schemas only bound their size.
const nicknameInputSchema = z.string().min(1).max(64);
export const accountGetSchema = z.object({ token: tokenSchema }).strict();
export const accountClaimSchema = z
  .object({ token: tokenSchema, nickname: nicknameInputSchema })
  .strict();
export const accountRecoverSchema = z
  .object({ token: tokenSchema, code: z.string().min(1).max(64) })
  .strict();
export const profileGetSchema = z.object({ nickname: nicknameInputSchema }).strict();
export const LEADERBOARD_MAX_LIMIT = 100;
export const leaderboardGetSchema = z
  .object({
    timeControl: timeControlIdSchema,
    limit: z.number().int().min(1).max(LEADERBOARD_MAX_LIMIT).optional(),
    offset: z.number().int().min(0).max(1_000_000).optional(),
    /** Optional: include the caller's own rank. */
    token: tokenSchema.optional(),
  })
  .strict();

export type CreateRoomPayload = z.infer<typeof createRoomSchema>;
export type JoinRoomPayload = z.infer<typeof joinRoomSchema>;
export type MovePayload = z.infer<typeof moveSchema>;
export type SetTimeControlPayload = z.infer<typeof setTimeControlSchema>;
export type PingPayload = z.infer<typeof pingSchema>;
export type QueueJoinPayload = z.infer<typeof queueJoinSchema>;
export type AccountGetPayload = z.infer<typeof accountGetSchema>;
export type AccountClaimPayload = z.infer<typeof accountClaimSchema>;
export type AccountRecoverPayload = z.infer<typeof accountRecoverSchema>;
export type ProfileGetPayload = z.infer<typeof profileGetSchema>;
export type LeaderboardGetPayload = z.infer<typeof leaderboardGetSchema>;

// ---------------------------------------------------------------------------
// Server → client
// ---------------------------------------------------------------------------

export type Seat = 'p1' | 'p2';
export type Role = Seat | 'spectator';
export type Phase = 'waiting' | 'countdown' | 'playing' | 'ended';

/** A seated player's public identity, if they have an account. */
export interface PlayerProfileView {
  nickname: string;
  /** Rating in the room's time control (rounded). */
  rating: number;
  provisional: boolean;
}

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
  /** Nickname and rating, or null for an anonymous player (or an empty seat). */
  profile: PlayerProfileView | null;
}

export interface RatingChangeView {
  before: number;
  after: number;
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
  /** The room came from the quick-match queue (only those games can be rated). */
  matched: boolean;
  /**
   * Whether the current game is rated (fixed when it starts). Before a game starts: whether it
   * will be. Only quick-match rooms between two different accounts are rated.
   */
  rated: boolean;
  /** Rating changes for the ended rated game, once recorded; otherwise null. */
  ratingChange: Record<Mark, RatingChangeView> | null;
}

// ---------------------------------------------------------------------------
// Accounts, profiles, leaderboards
// ---------------------------------------------------------------------------

/** The caller's own account. */
export interface AccountView {
  nickname: string;
  createdAt: number;
  /** When a rename is allowed again; null = now. */
  renameAvailableAt: number | null;
}

export interface RatingView {
  rating: number;
  rd: number;
  provisional: boolean;
  games: number;
  wins: number;
  losses: number;
}

export interface RecentGameView {
  id: number;
  timeControl: TimeControlId;
  /** The opponent's current nickname. */
  opponent: string;
  result: 'win' | 'loss';
  reason: EndReason;
  ratingBefore: number;
  ratingAfter: number;
  endedAt: number;
}

export interface PublicProfile {
  nickname: string;
  createdAt: number;
  /** null = no rated games in that control yet. */
  ratings: Record<TimeControlId, RatingView | null>;
  /** Most recent rated games, newest first. */
  recent: RecentGameView[];
}

export interface LeaderboardEntry extends RatingView {
  /** Position among ranked (non-provisional) players; null for provisional ones. */
  rank: number | null;
  nickname: string;
}

export interface LeaderboardPage {
  timeControl: TimeControlId;
  /** Ranked players: RD ≤ PROVISIONAL_RD. */
  total: number;
  offset: number;
  entries: LeaderboardEntry[];
  /** Players still provisional in this control (top by rating, unranked). First page only. */
  provisional: LeaderboardEntry[];
  /** The caller's standing, if they sent a token with an account and have played this control. */
  me: LeaderboardEntry | null;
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
  | 'IN_GAME'
  /** The token has no account (account:rename, account:newRecoveryCode). */
  | 'NO_ACCOUNT'
  /** account:claim with a token that already has an account. */
  | 'HAS_ACCOUNT'
  /** Nickname breaks the length or character rules (`NICKNAME_RE`). */
  | 'NICKNAME_INVALID'
  /** Reserved or blocklisted name. */
  | 'NICKNAME_UNAVAILABLE'
  | 'NICKNAME_TAKEN'
  | 'RENAME_TOO_SOON'
  | 'BAD_RECOVERY_CODE'
  | 'PLAYER_NOT_FOUND'
  /** Something failed on the server (e.g. storage). */
  | 'SERVER_ERROR';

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
export type AccountAck = Ack<{ account: AccountView | null }>;
export type ClaimAck = Ack<{ account: AccountView; recoveryCode: string }>;
export type RecoveryCodeAck = Ack<{ recoveryCode: string }>;
export type ProfileAck = Ack<{ profile: PublicProfile }>;
export type LeaderboardAck = Ack<LeaderboardPage>;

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
  'account:get': (payload: AccountGetPayload, ack: (res: AccountAck) => void) => void;
  'account:claim': (payload: AccountClaimPayload, ack: (res: ClaimAck) => void) => void;
  'account:rename': (payload: AccountClaimPayload, ack: (res: AccountAck) => void) => void;
  'account:recover': (payload: AccountRecoverPayload, ack: (res: AccountAck) => void) => void;
  'account:newRecoveryCode': (
    payload: AccountGetPayload,
    ack: (res: RecoveryCodeAck) => void,
  ) => void;
  'profile:get': (payload: ProfileGetPayload, ack: (res: ProfileAck) => void) => void;
  'leaderboard:get': (payload: LeaderboardGetPayload, ack: (res: LeaderboardAck) => void) => void;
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
