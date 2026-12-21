import { z } from 'zod';
import type { EndReason, GameResult, LastMove, MoveError } from './game.js';
import type { Cell, Mark } from './rules.js';
import { TIME_CONTROL_IDS, type TimeControlId } from './timeControl.js';
import { PASSWORD_MAX } from './account.js';

// ---------------------------------------------------------------------------
// Client → server payloads (validated on the server)
// ---------------------------------------------------------------------------

export const ROOM_ID_RE = /^[A-Za-z0-9_-]{6,32}$/;

export const roomIdSchema = z.string().regex(ROOM_ID_RE);
export const tokenSchema = z.string().min(16).max(128);

export const timeControlIdSchema = z.enum(TIME_CONTROL_IDS);

export const createRoomSchema = z
  .object({
    timeControl: timeControlIdSchema.optional(),
    /** The creator's session token: refused with `IN_GAME` while it holds a seat in a live game. */
    token: tokenSchema.optional(),
    /** Ranked (rated, accounts only) instead of casual. Needs `token` with an account. */
    ranked: z.boolean().optional(),
  })
  .strict();
export const joinRoomSchema = z
  .object({
    roomId: roomIdSchema,
    token: tokenSchema,
    /** Watch only: don't claim a free seat (a seat the token already holds is still taken back). */
    watch: z.boolean().optional(),
  })
  .strict();
export const moveSchema = z.object({ cell: z.number().int().min(0).max(8) }).strict();
export const emptySchema = z.object({}).strict();
export const setTimeControlSchema = z.object({ timeControl: timeControlIdSchema }).strict();
export const setRankedSchema = z.object({ ranked: z.boolean() }).strict();
export const pingSchema = z.object({ t0: z.number().finite() }).strict();
export const queueJoinSchema = z
  .object({ token: tokenSchema, timeControl: timeControlIdSchema.optional() })
  .strict();

// Names, accounts, profiles, leaderboards. Names and passwords are checked by the handlers (with
// specific error codes), so the schemas only bound their size.
const nicknameInputSchema = z.string().min(1).max(64);
const passwordInputSchema = z.string().min(1).max(PASSWORD_MAX);
export const sessionHelloSchema = z
  .object({ token: tokenSchema, name: nicknameInputSchema.optional() })
  .strict();
export const nameSetSchema = z.object({ token: tokenSchema, name: nicknameInputSchema }).strict();
export const tokenOnlySchema = z.object({ token: tokenSchema }).strict();
export const registerSchema = z
  .object({ token: tokenSchema, password: passwordInputSchema })
  .strict();
export const loginSchema = z
  .object({ token: tokenSchema, name: nicknameInputSchema, password: passwordInputSchema })
  .strict();
export const changePasswordSchema = z
  .object({
    token: tokenSchema,
    oldPassword: passwordInputSchema,
    newPassword: passwordInputSchema,
  })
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
export type SetRankedPayload = z.infer<typeof setRankedSchema>;
export type PingPayload = z.infer<typeof pingSchema>;
export type QueueJoinPayload = z.infer<typeof queueJoinSchema>;
export type SessionHelloPayload = z.infer<typeof sessionHelloSchema>;
export type NameSetPayload = z.infer<typeof nameSetSchema>;
export type TokenOnlyPayload = z.infer<typeof tokenOnlySchema>;
export type RegisterPayload = z.infer<typeof registerSchema>;
export type LoginPayload = z.infer<typeof loginSchema>;
export type ChangePasswordPayload = z.infer<typeof changePasswordSchema>;
export type ProfileGetPayload = z.infer<typeof profileGetSchema>;
export type LeaderboardGetPayload = z.infer<typeof leaderboardGetSchema>;

// ---------------------------------------------------------------------------
// Server → client
// ---------------------------------------------------------------------------

export type Seat = 'p1' | 'p2';
export type Role = Seat | 'spectator';
export type Phase = 'waiting' | 'countdown' | 'playing' | 'ended';

/** A seated player's chosen name, and their rating if the name is registered. */
export interface PlayerProfileView {
  name: string;
  registered: boolean;
  /** Elo in the room's time control; null for unregistered names. */
  rating: number | null;
}

export interface PlayerView {
  seat: Seat;
  /** Someone has claimed this seat. */
  joined: boolean;
  connected: boolean;
  /**
   * Server time the forfeit countdown started: set only while the player has no connection to
   * the server at all during a game. Browsing other pages or watching another game isn't away.
   */
  disconnectedAt: number | null;
  /** Clock value as of `turnStartedAt` for the player to move, otherwise frozen value. */
  remainingMs: number;
  movesMade: number;
  pieceCount: number;
  /** Name (and rating if registered), or null if the player hasn't picked a name. */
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
  /** The room came from the quick-match queue. */
  matched: boolean;
  /**
   * A ranked link game (picked by the creator): only accounts can take a seat, and a game starts
   * only between two different accounts.
   */
  ranked: boolean;
  /**
   * Whether the current game is rated (fixed when it starts). Before a game starts: whether it
   * will be. Quick-match and ranked rooms between two different registered, logged-in players
   * are rated.
   */
  rated: boolean;
  /**
   * The ended game was rated, but a player never made a move, so no rating changed (see
   * `countsForRating`). False otherwise.
   */
  ratingVoid: boolean;
  /** Rating changes for the ended rated game, once recorded; otherwise null. */
  ratingChange: Record<Mark, RatingChangeView> | null;
}

// ---------------------------------------------------------------------------
// Accounts, profiles, leaderboards
// ---------------------------------------------------------------------------

/** This browser's name: picked (held while in use) or registered (logged in, stats saved). */
export interface SessionView {
  name: string;
  registered: boolean;
}

export interface RatingView {
  /** Elo (starts at 500). */
  rating: number;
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
  /** Position on the leaderboard (1 = best); null if not on it. */
  rank: number | null;
  nickname: string;
}

export interface LeaderboardPage {
  timeControl: TimeControlId;
  /** Registered players with at least one rated game in this control. */
  total: number;
  offset: number;
  entries: LeaderboardEntry[];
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
  /** `room:timeControl` / `room:ranked` after the opponent joined, or from anyone but the creator. */
  | 'LOCKED'
  /** A seat in a ranked room (or making a room ranked) needs a logged-in account. */
  | 'ACCOUNT_REQUIRED'
  /** The other seat in this ranked room is held by the same account. */
  | 'SAME_ACCOUNT'
  /** `queue:join` / `room:create` while holding a seat in a countdown or running game. */
  | 'IN_GAME'
  /** Name breaks the length or character rules (`NICKNAME_RE`). */
  | 'NICKNAME_INVALID'
  /** Reserved or blocklisted name. */
  | 'NICKNAME_UNAVAILABLE'
  /** The name has a password: log in with `account:login`. */
  | 'NAME_REGISTERED'
  /** Another player is using this (unregistered) name right now. */
  | 'NAME_IN_USE'
  /** `account:register` without a picked name. */
  | 'NO_NAME'
  | 'ALREADY_REGISTERED'
  /** `account:changePassword` / `account:logout` while not logged in. */
  | 'NOT_REGISTERED'
  | 'PASSWORD_TOO_SHORT'
  /** Unknown name or wrong password (deliberately the same code). */
  | 'BAD_LOGIN'
  /**
   * Too many requests from this IP (rooms, names, registrations, queue joins) or too many
   * failed password attempts; wait and try again.
   */
  | 'RATE_LIMITED'
  /** `room:create` while the server is at its room limit (`TTT_MAX_ROOMS`). */
  | 'SERVER_BUSY'
  | 'PLAYER_NOT_FOUND'
  /** Something failed on the server (e.g. storage). */
  | 'SERVER_ERROR';

export type Ack<T = object> = ({ ok: true } & T) | { ok: false; error: ErrorCode };

/** `room:create`: an `IN_GAME` refusal names the live game the token is seated in. */
export type CreateRoomAck =
  Ack<{ roomId: string }> | { ok: false; error: 'IN_GAME'; roomId: string };
/** `game:live`: the countdown/running game the token holds a seat in, if any. */
export type LiveGameAck = Ack<{ roomId: string | null }>;
export type JoinRoomAck = Ack<{ role: Role; snapshot: Snapshot }>;
/** Quick-match queue state for one socket. `waiting` counts distinct players searching. */
export interface QueueStatus {
  queued: boolean;
  /** Players waiting in this socket's time-control queue. */
  waiting: number;
}

/** `queue:join`: an `IN_GAME` refusal names the live game the token is seated in. */
export type QueueJoinAck = Ack | { ok: false; error: 'IN_GAME'; roomId: string };
export type PingAck = Ack<{ t0: number; serverNow: number }>;
export type SessionAck = Ack<{ session: SessionView | null }>;
/** `session:hello`: `nameError` says why the remembered name couldn't be taken back. */
export type HelloAck = Ack<{ session: SessionView | null; nameError: ErrorCode | null }>;
export type ProfileAck = Ack<{ profile: PublicProfile }>;
export type LeaderboardAck = Ack<LeaderboardPage>;

export interface ClientToServerEvents {
  'room:create': (payload: CreateRoomPayload, ack: (res: CreateRoomAck) => void) => void;
  'room:join': (payload: JoinRoomPayload, ack: (res: JoinRoomAck) => void) => void;
  /** Creator only, before anyone else has taken the second seat. */
  'room:timeControl': (payload: SetTimeControlPayload, ack: (res: Ack) => void) => void;
  /** Casual or ranked: creator only, before anyone else has taken the second seat. */
  'room:ranked': (payload: SetRankedPayload, ack: (res: Ack) => void) => void;
  'game:move': (payload: MovePayload, ack: (res: Ack) => void) => void;
  'game:resign': (payload: Record<string, never>, ack: (res: Ack) => void) => void;
  'rematch:request': (payload: Record<string, never>, ack: (res: Ack) => void) => void;
  'time:ping': (payload: PingPayload, ack: (res: PingAck) => void) => void;
  'queue:join': (payload: QueueJoinPayload, ack: (res: QueueJoinAck) => void) => void;
  'queue:leave': (payload: Record<string, never>, ack: (res: Ack) => void) => void;
  /** Which live game (countdown or playing) this token is seated in, for a "Back to your game" link. */
  'game:live': (payload: TokenOnlyPayload, ack: (res: LiveGameAck) => void) => void;
  /** On every connect: who this token is, re-taking the remembered name if free. */
  'session:hello': (payload: SessionHelloPayload, ack: (res: HelloAck) => void) => void;
  'name:set': (payload: NameSetPayload, ack: (res: SessionAck) => void) => void;
  'account:register': (payload: RegisterPayload, ack: (res: SessionAck) => void) => void;
  'account:login': (payload: LoginPayload, ack: (res: SessionAck) => void) => void;
  'account:logout': (payload: TokenOnlyPayload, ack: (res: SessionAck) => void) => void;
  'account:changePassword': (payload: ChangePasswordPayload, ack: (res: Ack) => void) => void;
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
  /**
   * This browser was logged out from elsewhere (the account's password was changed in another
   * browser). The client drops to the logged-out state.
   */
  'session:ended': (payload: { reason: 'passwordChanged' }) => void;
}

export const END_REASON_TEXT: Record<EndReason, string> = {
  line: 'three in a row',
  timeout: 'on time',
  resign: 'by resignation',
  abandon: 'by abandonment',
};
