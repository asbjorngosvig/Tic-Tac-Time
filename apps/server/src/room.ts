import {
  DEFAULT_TIME_CONTROL,
  TIME_CONTROLS,
  abandon,
  applyMove,
  checkTimeout,
  countsForRating,
  createGame,
  msUntilTimeout,
  other,
  resign,
  type Ack,
  type GameResult,
  type GameState,
  type Mark,
  type PlayerProfileView,
  type PlayerView,
  type RatingChangeView,
  type Role,
  type Seat,
  type Snapshot,
  type TimeControl,
  type TimeControlId,
} from '@ttt/shared';
import type { Clock, TimerHandle } from './clock.js';

export interface RoomOptions {
  /** Test hook: overrides the time control's starting clock when set. */
  initialClockMs: number | null;
  countdownMs: number;
  /** A disconnected player forfeits after this long during a game. */
  forfeitMs: number;
  /** Delete the room this long after no players are connected (outside a running game). */
  emptyGraceMs: number;
  /** Delete the room after this long without any activity (outside a running game). */
  inactivityMs: number;
  /** Returns true if p1 should play X in the first game. */
  pickFirstX: () => boolean;
}

export const DEFAULT_ROOM_OPTIONS: RoomOptions = {
  initialClockMs: null,
  countdownMs: 3000,
  forfeitMs: 30_000,
  emptyGraceMs: 60_000,
  inactivityMs: 10 * 60_000,
  pickFirstX: () => Math.random() < 0.5,
};

interface SeatState {
  token: string;
  connections: number;
  forfeitTimer: TimerHandle | null;
  disconnectedAt: number | null;
}

const SEATS: readonly Seat[] = ['p1', 'p2'];

/** A seated player's name and account, as looked up when they join (server-side only). */
export interface SeatProfile {
  /** null = an unregistered name (no rating, never rated). */
  accountId: number | null;
  nickname: string;
  /** Elo in the room's time control (unused when unregistered). */
  rating: number;
}

export interface EndedGame {
  roomId: string;
  timeControl: TimeControlId;
  gameNumber: number;
  rated: boolean;
  startedAt: number;
  endedAt: number;
  result: GameResult;
  /** Each mark's seat, token and (if any) account in the game that just ended. */
  players: Record<Mark, { seat: Seat; token: string; profile: SeatProfile | null }>;
}

export class Room {
  private seats: Record<Seat, SeatState | null> = { p1: null, p2: null };
  private markOf: Record<Seat, Mark>;
  private phase: Snapshot['phase'] = 'waiting';
  private game: GameState | null = null;
  private countdownEndsAt: number | null = null;
  private rematch: Record<Seat, boolean> = { p1: false, p2: false };
  private seq = 0;
  private gameNumber = 0;
  private lastActivity: number;
  private emptySince: number | null;
  private countdownTimer: TimerHandle | null = null;
  private turnTimer: TimerHandle | null = null;
  private profiles: Record<Seat, SeatProfile | null> = { p1: null, p2: null };
  /** Whether the current (or last) game is rated; fixed when it starts. */
  private rated = false;
  /** The last game was rated but a player never moved, so it didn't count (`countsForRating`). */
  private ratingVoid = false;
  private gameStartedAt = 0;
  private ratingChange: Record<Mark, RatingChangeView> | null = null;
  /** Kept across rematches; the creator can change it only until the opponent joins. */
  private tc: TimeControl;
  /** Ranked link game: accounts only, rated like quick match. Same lock as the time control. */
  private _ranked = false;

  /** Called whenever the public state changes; the transport broadcasts a snapshot. */
  onChange: () => void = () => {};
  /** Called once each time a game ends (rated or not); the rating service records rated ones. */
  onGameEnded: (game: EndedGame) => void = () => {};
  /**
   * Whether `token` has any socket connected to the server (on any page). A seated player who
   * left this room but is still on the site isn't away: no forfeit countdown.
   */
  isOnline: (token: string) => boolean = () => false;
  /** Extra change listeners (ladder bots); see `watch`. */
  private watchers = new Set<() => void>();

  constructor(
    readonly id: string,
    private readonly clock: Clock,
    private readonly opts: RoomOptions = DEFAULT_ROOM_OPTIONS,
    private _timeControl: TimeControlId = DEFAULT_TIME_CONTROL,
    /** Created by the quick-match queue: only these rooms can host rated games. */
    readonly matched = false,
  ) {
    this.tc = this.resolve(_timeControl);
    this.markOf = opts.pickFirstX() ? { p1: 'X', p2: 'O' } : { p1: 'O', p2: 'X' };
    this.lastActivity = clock.now();
    this.emptySince = clock.now();
  }

  get timeControl(): TimeControlId {
    return this._timeControl;
  }

  private resolve(id: TimeControlId): TimeControl {
    const tc = TIME_CONTROLS[id];
    return this.opts.initialClockMs === null ? tc : { ...tc, initialMs: this.opts.initialClockMs };
  }

  /**
   * The creator (p1) may change the time control while waiting for an opponent. Once p2 has
   * claimed the seat (a link guest, or any quick-match room) it is locked.
   */
  setTimeControl(seat: Seat, id: TimeControlId): Ack {
    if (this.settingsLocked(seat)) return { ok: false, error: 'LOCKED' };
    if (id !== this._timeControl) {
      this._timeControl = id;
      this.tc = this.resolve(id);
      this.touch();
      this.changed();
    }
    return { ok: true };
  }

  private settingsLocked(seat: Seat): boolean {
    return seat !== 'p1' || !!this.seats.p2 || this.phase !== 'waiting' || this.gameNumber > 0;
  }

  get ranked(): boolean {
    return this._ranked;
  }

  /**
   * Casual or ranked, under the same lock as the time control (also at creation, with no seat
   * claimed yet). Quick-match rooms are rated by their own rule and can't be switched. The caller
   * checks the creator has an account before switching to ranked.
   */
  setRanked(seat: Seat, ranked: boolean): Ack {
    if (this.matched || this.settingsLocked(seat)) return { ok: false, error: 'LOCKED' };
    if (ranked !== this._ranked) {
      this._ranked = ranked;
      this.touch();
      this.changed();
    }
    return { ok: true };
  }

  /** The seat a new player would claim, if any. */
  get freeSeat(): Seat | null {
    return SEATS.find((s) => !this.seats[s]) ?? null;
  }

  // -------------------------------------------------------------------------
  // Membership
  // -------------------------------------------------------------------------

  /**
   * Resolves a token to a role, claiming a free seat if the token is new (unless `watch`: then a
   * new token is a spectator).
   */
  claim(token: string, watch = false): Role {
    for (const seat of SEATS) if (this.seats[seat]?.token === token) return seat;
    if (watch) return 'spectator';
    for (const seat of SEATS) {
      if (!this.seats[seat]) {
        this.seats[seat] = { token, connections: 0, forfeitTimer: null, disconnectedAt: null };
        return seat;
      }
    }
    return 'spectator';
  }

  connect(seat: Seat): void {
    const s = this.seats[seat];
    if (!s) return;
    s.connections += 1;
    this.touch();
    this.emptySince = null;
    if (s.connections === 1) {
      this.clock.clearTimeout(s.forfeitTimer);
      s.forfeitTimer = null;
      s.disconnectedAt = null;
      this.maybeStartCountdown();
      this.changed();
    }
  }

  disconnect(seat: Seat): void {
    const s = this.seats[seat];
    if (!s || s.connections === 0) return;
    s.connections -= 1;
    if (s.connections > 0) return;
    this.touch();
    if (this.phase === 'countdown') {
      this.cancelCountdown();
    } else if (this.phase === 'playing' && !this.isOnline(s.token)) {
      this.armForfeit(seat);
    }
    if (!this.anyPlayerConnected()) this.emptySince = this.clock.now();
    this.changed();
  }

  /**
   * The token's first socket connected to the server, or its last one closed. Only matters for a
   * seat with no socket in this room during a game: it starts or stops the forfeit countdown.
   */
  setOnline(token: string, online: boolean): void {
    const seat = this.seatOf(token);
    const s = seat && this.seats[seat];
    if (!seat || !s || s.connections > 0) return;
    if (online && s.forfeitTimer) {
      this.clock.clearTimeout(s.forfeitTimer);
      s.forfeitTimer = null;
      s.disconnectedAt = null;
      this.changed();
    } else if (!online && !s.forfeitTimer && this.phase === 'playing') {
      this.armForfeit(seat);
      this.changed();
    }
  }

  private armForfeit(seat: Seat): void {
    const s = this.seats[seat];
    if (!s) return;
    this.clock.clearTimeout(s.forfeitTimer);
    s.forfeitTimer = this.clock.setTimeout(() => this.forfeit(seat), this.opts.forfeitMs);
    s.disconnectedAt = this.clock.now();
  }

  /** A countdown or game is in progress. */
  get live(): boolean {
    return this.phase === 'countdown' || this.phase === 'playing';
  }

  /** Neither a countdown nor a game has started yet (players still gathering). */
  get unstarted(): boolean {
    return this.phase === 'waiting' && this.gameNumber === 0;
  }

  holdsSeat(token: string): boolean {
    return SEATS.some((s) => this.seats[s]?.token === token);
  }

  /** The seat `token` holds, if any. */
  seatOf(token: string): Seat | null {
    return SEATS.find((s) => this.seats[s]?.token === token) ?? null;
  }

  tokenOf(seat: Seat): string | null {
    return this.seats[seat]?.token ?? null;
  }

  /** Sets (or clears) the account shown for a seat; null = anonymous. */
  setProfile(seat: Seat, profile: SeatProfile | null): void {
    const prev = this.profiles[seat];
    if (JSON.stringify(prev) === JSON.stringify(profile)) return;
    this.profiles[seat] = profile;
    // Ranked: an account logging in lets the game start; one logging out stops the countdown.
    if (this.phase === 'countdown' && !this.canStart()) this.cancelCountdown();
    else this.maybeStartCountdown();
    this.changed();
  }

  /** Rated = a quick-match or ranked room with two different accounts seated. */
  private wouldBeRated(): boolean {
    const { p1, p2 } = this.profiles;
    return (
      (this.matched || this._ranked) &&
      p1?.accountId != null &&
      p2?.accountId != null &&
      p1.accountId !== p2.accountId
    );
  }

  /** Shows the recorded rating change for game `gameNumber`, if it's still the latest game. */
  setRatingChange(gameNumber: number, change: Record<Mark, RatingChangeView>): void {
    if (gameNumber !== this.gameNumber || this.phase !== 'ended') return;
    this.ratingChange = change;
    this.changed();
  }

  private isConnected(seat: Seat): boolean {
    return (this.seats[seat]?.connections ?? 0) > 0;
  }

  private anyPlayerConnected(): boolean {
    return SEATS.some((s) => this.isConnected(s));
  }

  // -------------------------------------------------------------------------
  // Game flow
  // -------------------------------------------------------------------------

  /** A ranked game starts only between two different accounts (seats load their profile async). */
  private canStart(): boolean {
    return !this._ranked || this.wouldBeRated();
  }

  private cancelCountdown(): void {
    this.clock.clearTimeout(this.countdownTimer);
    this.countdownTimer = null;
    this.countdownEndsAt = null;
    this.phase = 'waiting';
  }

  private maybeStartCountdown(): void {
    if (this.phase !== 'waiting' || !SEATS.every((s) => this.isConnected(s))) return;
    if (!this.canStart()) return;
    this.phase = 'countdown';
    this.countdownEndsAt = this.clock.now() + this.opts.countdownMs;
    this.countdownTimer = this.clock.setTimeout(() => this.startGame(), this.opts.countdownMs);
  }

  private startGame(): void {
    this.countdownTimer = null;
    this.countdownEndsAt = null;
    this.game = createGame(this.clock.now(), this.tc);
    this.gameNumber += 1;
    this.rated = this.wouldBeRated();
    this.ratingVoid = false;
    this.ratingChange = null;
    this.gameStartedAt = this.clock.now();
    this.phase = 'playing';
    this.rematch = { p1: false, p2: false };
    this.touch();
    this.scheduleTurnTimer();
    this.changed();
  }

  private scheduleTurnTimer(): void {
    this.clock.clearTimeout(this.turnTimer);
    this.turnTimer = null;
    if (!this.game) return;
    const ms = msUntilTimeout(this.game, this.clock.now());
    if (ms === null) return;
    this.turnTimer = this.clock.setTimeout(() => this.onTurnTimer(), ms);
  }

  private onTurnTimer(): void {
    this.turnTimer = null;
    if (!this.game) return;
    this.setGame(checkTimeout(this.game, this.clock.now()));
  }

  private forfeit(seat: Seat): void {
    const s = this.seats[seat];
    if (s) s.forfeitTimer = null;
    if (!this.game || this.phase !== 'playing') return;
    this.setGame(abandon(this.game, this.markOf[seat], this.clock.now()));
  }

  /** Installs a new game state, ending the game or rescheduling the flag timer as needed. */
  private setGame(next: GameState): void {
    const changed = next !== this.game;
    const justEnded = next.status === 'ended' && this.phase === 'playing';
    this.game = next;
    if (next.status === 'ended') {
      this.phase = 'ended';
      this.clock.clearTimeout(this.turnTimer);
      this.turnTimer = null;
      for (const seat of SEATS) {
        const s = this.seats[seat];
        if (s) {
          this.clock.clearTimeout(s.forfeitTimer);
          s.forfeitTimer = null;
          s.disconnectedAt = null;
        }
      }
      if (!this.anyPlayerConnected()) this.emptySince = this.clock.now();
      if (justEnded && this.rated) {
        const moves = { X: next.players.X.movesMade, O: next.players.O.movesMade };
        this.ratingVoid = !countsForRating(moves);
      }
    } else {
      this.scheduleTurnTimer();
    }
    if (changed) this.changed();
    if (justEnded && next.result) this.onGameEnded(this.endedGame(next.result));
  }

  private endedGame(result: GameResult): EndedGame {
    const side = (mark: Mark): EndedGame['players'][Mark] => {
      const seat: Seat = this.markOf.p1 === mark ? 'p1' : 'p2';
      return { seat, token: this.seats[seat]?.token ?? '', profile: this.profiles[seat] };
    };
    return {
      roomId: this.id,
      timeControl: this.timeControl,
      gameNumber: this.gameNumber,
      rated: this.rated && !this.ratingVoid,
      startedAt: this.gameStartedAt,
      endedAt: this.clock.now(),
      result,
      players: { X: side('X'), O: side('O') },
    };
  }

  move(seat: Seat, cell: number): Ack {
    this.touch();
    if (!this.game || this.phase === 'waiting' || this.phase === 'countdown') {
      return { ok: false, error: 'NOT_PLAYING' };
    }
    const out = applyMove(this.game, this.markOf[seat], cell, this.clock.now());
    this.setGame(out.state);
    return out.ok ? { ok: true } : { ok: false, error: out.error };
  }

  resign(seat: Seat): Ack {
    this.touch();
    if (!this.game || this.phase !== 'playing') return { ok: false, error: 'NOT_PLAYING' };
    const settled = checkTimeout(this.game, this.clock.now());
    if (settled.status === 'ended') {
      this.setGame(settled);
      return { ok: false, error: 'GAME_OVER' };
    }
    this.setGame(resign(settled, this.markOf[seat], this.clock.now()));
    return { ok: true };
  }

  requestRematch(seat: Seat): Ack {
    this.touch();
    if (this.phase !== 'ended') return { ok: false, error: 'NOT_ENDED' };
    this.rematch[seat] = true;
    if (this.rematch.p1 && this.rematch.p2) {
      this.markOf = { p1: other(this.markOf.p1), p2: other(this.markOf.p2) };
      this.game = null;
      this.phase = 'waiting';
      this.rematch = { p1: false, p2: false };
      this.maybeStartCountdown();
    }
    this.changed();
    return { ok: true };
  }

  // -------------------------------------------------------------------------
  // Lifecycle & views
  // -------------------------------------------------------------------------

  private touch(): void {
    this.lastActivity = this.clock.now();
  }

  private changed(): void {
    this.seq += 1;
    this.onChange();
    for (const fn of [...this.watchers]) fn();
  }

  /**
   * Calls `fn` after every public state change (after `onChange`). Returns the unsubscribe
   * function. Used by the server's ladder bots, which sit in a seat without a socket.
   */
  watch(fn: () => void): () => void {
    this.watchers.add(fn);
    return () => this.watchers.delete(fn);
  }

  /**
   * The current game with its piece order, for server-side players (ladder bots) only. Never
   * send this to clients: they get `snapshot()`, which hides which piece is oldest.
   */
  gameState(): Readonly<GameState> | null {
    return this.game;
  }

  /** The mark `seat` plays in the current (or next) game. */
  markOfSeat(seat: Seat): Mark {
    return this.markOf[seat];
  }

  /** True when the room can be deleted. A running game is never expired (timers will end it). */
  isExpired(now: number): boolean {
    if (this.phase === 'playing' || this.phase === 'countdown') return false;
    if (this.emptySince !== null && now - this.emptySince >= this.opts.emptyGraceMs) {
      // A freshly created room that nobody has joined yet gets the full inactivity window.
      const everJoined = SEATS.some((s) => this.seats[s] !== null);
      if (everJoined) return true;
    }
    return now - this.lastActivity >= this.opts.inactivityMs;
  }

  dispose(): void {
    this.clock.clearTimeout(this.countdownTimer);
    this.clock.clearTimeout(this.turnTimer);
    for (const seat of SEATS) this.clock.clearTimeout(this.seats[seat]?.forfeitTimer);
    this.onChange = () => {};
    this.onGameEnded = () => {};
    this.watchers.clear();
  }

  snapshot(): Snapshot {
    const seatOf = (mark: Mark): Seat => (this.markOf.p1 === mark ? 'p1' : 'p2');
    const view = (mark: Mark): PlayerView => {
      const seat = seatOf(mark);
      const p = this.game?.players[mark];
      const prof = this.profiles[seat];
      const registered = prof?.accountId != null;
      const profile: PlayerProfileView | null = prof && {
        name: prof.nickname,
        registered,
        rating: registered ? prof.rating : null,
      };
      return {
        seat,
        joined: this.seats[seat] !== null,
        connected: this.isConnected(seat),
        disconnectedAt: this.seats[seat]?.disconnectedAt ?? null,
        remainingMs: p?.remainingMs ?? this.tc.initialMs,
        movesMade: p?.movesMade ?? 0,
        pieceCount: p?.pieces.length ?? 0,
        profile,
      };
    };
    const g = this.game;
    return {
      roomId: this.id,
      seq: this.seq,
      timeControl: this.timeControl,
      serverNow: this.clock.now(),
      phase: this.phase,
      countdownEndsAt: this.countdownEndsAt,
      players: { X: view('X'), O: view('O') },
      board: g ? [...g.board] : Array(9).fill(null),
      toMove: g?.toMove ?? 'X',
      turnStartedAt: g && g.status === 'playing' ? g.turnStartedAt : null,
      lastMove: g?.lastMove ?? null,
      result: g?.result ?? null,
      rematch: { ...this.rematch },
      gameNumber: this.gameNumber,
      forfeitMs: this.opts.forfeitMs,
      matched: this.matched,
      ranked: this._ranked,
      rated: g ? this.rated : this.wouldBeRated(),
      ratingVoid: this.phase === 'ended' && this.ratingVoid,
      ratingChange: this.phase === 'ended' ? this.ratingChange : null,
    };
  }
}
