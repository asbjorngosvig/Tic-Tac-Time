import type { ErrorCode, Mark, Role, Snapshot, TimeControlId } from '@ttt/shared';
import { player } from './account.svelte';
import { router } from './router.svelte';
import { timeControlPref } from './timeControl.svelte';
import { getSessionToken } from './session';
import { socket } from './socket';
import { play } from './sound';
import { syncClock } from './timeSync';

const ERROR_TEXT: Partial<Record<ErrorCode, string>> = {
  ROOM_NOT_FOUND: 'This game is no longer available.',
  NOT_YOUR_TURN: 'Not your turn.',
  LOCKED: 'Your opponent is here: the time control is locked.',
  OCCUPIED: 'That square is taken.',
  GAME_OVER: 'The game is over.',
  ACCOUNT_REQUIRED: 'Ranked games need an account.',
};

function totalMoves(s: Snapshot): number {
  return s.players.X.movesMade + s.players.O.movesMade;
}

/** Client-side view of the current room. Holds only what the server last sent. */
class RoomStore {
  snapshot = $state<Snapshot | null>(null);
  role = $state<Role | null>(null);
  error = $state<string | null>(null);
  /** Why the last join failed, for pages that word it differently. */
  errorCode = $state<ErrorCode | null>(null);
  connected = $state(socket.connected);
  /** Bumped on each move so the board can animate the placed / removed pieces. */
  moveKey = $state(0);
  /** Joined without a name, so as a spectator even if a seat was free. */
  watchOnly = $state(false);
  /**
   * Why a free seat in a ranked room wasn't taken: `account` = this browser is a guest (an
   * account takes it), `same` = the other seat is this browser's account.
   */
  seatBlock = $state<'account' | 'same' | null>(null);

  private roomId: string | null = null;

  constructor() {
    // Picking a name while watching: join again, taking a free seat if there still is one.
    $effect.root(() => {
      $effect(() => {
        const session = player.session;
        // A ranked seat refused a guest: try again only once they have an account.
        const ready = session && (this.seatBlock !== 'account' || session.registered);
        if (ready && this.watchOnly && this.roomId && socket.connected) {
          void this.sendJoin(this.roomId);
        }
      });
    });
    socket.on('connect', () => {
      this.connected = true;
      void syncClock();
      if (this.roomId) void this.sendJoin(this.roomId);
    });
    socket.on('disconnect', () => {
      this.connected = false;
    });
    socket.on('room:state', (s) => this.apply(s, true));
  }

  get myMark(): Mark | null {
    const s = this.snapshot;
    if (!s || !this.role || this.role === 'spectator') return null;
    return s.players.X.seat === this.role ? 'X' : 'O';
  }

  join(roomId: string): void {
    this.roomId = roomId;
    this.snapshot = null;
    this.role = null;
    this.error = null;
    this.errorCode = null;
    if (socket.connected) void this.sendJoin(roomId);
  }

  leave(): void {
    this.roomId = null;
    this.snapshot = null;
    this.role = null;
    this.watchOnly = false;
    this.seatBlock = null;
  }

  /** Watching without a name while a seat is still free: a name would take it. */
  get seatFree(): boolean {
    const s = this.snapshot;
    if (!this.watchOnly || !s || this.seatBlock === 'same') return false;
    return !s.players.X.joined || !s.players.O.joined;
  }

  private async sendJoin(roomId: string): Promise<void> {
    // Without a name you only watch; a free seat is taken once you pick one.
    await player.whenLoaded();
    if (this.roomId !== roomId) return;
    let watch = !player.session;
    const join = () =>
      socket.emitWithAck('room:join', {
        roomId,
        token: getSessionToken(),
        ...(watch ? { watch } : {}),
      });
    let res = await join();
    // A ranked room refused the seat: watch instead.
    if (!res.ok && (res.error === 'ACCOUNT_REQUIRED' || res.error === 'SAME_ACCOUNT')) {
      this.seatBlock = res.error === 'SAME_ACCOUNT' ? 'same' : 'account';
      watch = true;
      res = await join();
    } else if (res.ok) {
      this.seatBlock = null;
    }
    if (this.roomId !== roomId) return;
    this.watchOnly = watch && res.ok && res.role === 'spectator';
    if (!res.ok) {
      this.error = ERROR_TEXT[res.error] ?? 'Could not join the game.';
      this.errorCode = res.error;
      return;
    }
    this.role = res.role;
    this.apply(res.snapshot, false);
  }

  private apply(next: Snapshot, live: boolean): void {
    if (next.roomId !== this.roomId) return;
    const prev = this.snapshot;
    if (prev && next.seq < prev.seq) return; // stale (ack raced a broadcast)
    this.snapshot = next;

    if (!live || !prev || prev.gameNumber !== next.gameNumber) return;
    if (totalMoves(next) > totalMoves(prev) && next.lastMove) {
      this.moveKey += 1;
      play(next.lastMove.removed !== null ? 'capture' : 'move');
    }
    if (prev.phase !== 'ended' && next.phase === 'ended') {
      setTimeout(() => play('end'), 150);
    }
  }

  private async command(event: 'game:resign' | 'rematch:request'): Promise<void> {
    const res = await socket.emitWithAck(event, {});
    if (!res.ok) this.flash(ERROR_TEXT[res.error] ?? res.error);
  }

  async move(cell: number): Promise<void> {
    const res = await socket.emitWithAck('game:move', { cell });
    if (!res.ok) this.flash(ERROR_TEXT[res.error] ?? res.error);
  }

  /** The creator can still change the control while nobody else has joined. */
  get canChangeTimeControl(): boolean {
    const s = this.snapshot;
    if (!s || this.role !== 'p1' || s.phase !== 'waiting' || s.gameNumber > 0) return false;
    return !(s.players.X.seat === 'p2' ? s.players.X : s.players.O).joined;
  }

  /** Casual or ranked, like the time control. Ranked asks a guest for an account first. */
  async setRanked(ranked: boolean): Promise<void> {
    if (ranked === this.snapshot?.ranked) return;
    if (ranked && !(await player.requireAccount())) return;
    const res = await socket.emitWithAck('room:ranked', { ranked });
    if (res.ok) createPref.ranked = ranked;
    else this.flash(ERROR_TEXT[res.error] ?? res.error);
  }

  async setTimeControl(timeControl: TimeControlId): Promise<void> {
    if (timeControl === this.snapshot?.timeControl) return;
    const res = await socket.emitWithAck('room:timeControl', { timeControl });
    if (res.ok) timeControlPref.value = timeControl;
    else this.flash(ERROR_TEXT[res.error] ?? res.error);
  }

  resign = (): Promise<void> => this.command('game:resign');
  rematch = (): Promise<void> => this.command('rematch:request');

  private flashTimer: ReturnType<typeof setTimeout> | undefined;
  notice = $state<string | null>(null);

  flash(msg: string, ms = 1800): void {
    this.notice = msg;
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => (this.notice = null), ms);
  }
}

export const room = new RoomStore();

/**
 * Refused with `IN_GAME` (create a game, find an opponent, New game): go to the live game this
 * browser is still seated in, with a short note on arrival.
 */
export function backToLiveGame(roomId: string): void {
  router.go(`/game/${roomId}`);
  room.flash("You're still in this game", 3500);
}

/** Why `room:create` was refused, in words; other failures read as "couldn't reach the server". */
export const CREATE_ERROR_TEXT: Partial<Record<ErrorCode, string>> = {
  RATE_LIMITED: "You've made a lot of games in a short time. Wait a minute and try again.",
  SERVER_BUSY: 'The server is full right now. Try again in a few minutes.',
  IN_GAME: "You're still in a game that's in progress. Finish or resign it first.",
  ACCOUNT_REQUIRED: 'Ranked games need an account.',
};

/** Casual or ranked for the next Create a game (this page load only; casual by default). */
export const createPref = $state({ ranked: false });

/** A refused `room:create`; `inGame` is the live game this browser is still seated in. */
export class CreateRoomError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly inGame: string | null = null,
  ) {
    super(code);
  }
}

export async function createRoom(timeControl: TimeControlId, ranked = false): Promise<string> {
  const res = await socket
    .timeout(5000)
    .emitWithAck('room:create', { timeControl, token: getSessionToken(), ranked });
  if (!res.ok) throw new CreateRoomError(res.error, 'roomId' in res ? res.roomId : null);
  return res.roomId;
}
