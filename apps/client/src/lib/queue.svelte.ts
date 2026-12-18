import type { TimeControlId } from '@ttt/shared';
import { backToLiveGame, room } from './room.svelte';
import { router } from './router.svelte';
import { getSessionToken } from './session';
import { socket } from './socket';
import { timeControlPref } from './timeControl.svelte';

// Survives a refresh, so a late player still learns the room was a quick match.
const LAST_MATCH_KEY = 'ttt.lastMatchedRoom';

function readLastMatch(): string | null {
  try {
    return sessionStorage.getItem(LAST_MATCH_KEY);
  } catch {
    return null; // storage blocked (e.g. some private modes)
  }
}

function writeLastMatch(roomId: string | null): void {
  try {
    if (roomId === null) sessionStorage.removeItem(LAST_MATCH_KEY);
    else sessionStorage.setItem(LAST_MATCH_KEY, roomId);
  } catch {
    /* storage blocked: the in-memory value still works for this page */
  }
}

/** Client side of the quick-match queue. The server pairs players; this only follows along. */
class QueueStore {
  /** We want to be in the queue (survives reconnects until matched or cancelled). */
  searching = $state(false);
  /** Distinct players searching, including us, as last reported by the server. */
  waiting = $state<number | null>(null);
  /** Local time the search started, for the elapsed counter. */
  startedAt = $state<number | null>(null);
  error = $state<string | null>(null);
  /** Shown on the search screen after a matched opponent failed to turn up. */
  notice = $state<string | null>(null);
  /**
   * The last room the queue put us in, until we see its game start. A missing room with this id
   * was a match that expired before both players made it in.
   */
  lastMatched = $state<string | null>(readLastMatch());

  constructor() {
    // Once the matched game has started, a later "not found" (e.g. swept for inactivity) is an
    // ordinary missing room, not a match that expired.
    $effect.root(() => {
      $effect(() => {
        const s = room.snapshot;
        if (!s || s.roomId !== this.lastMatched) return;
        // Not on countdown: a room can still be called off after its countdown started.
        if (s.phase === 'playing' || s.phase === 'ended' || s.gameNumber > 0) {
          this.lastMatched = null;
          writeLastMatch(null);
        }
      });
    });
    socket.on('connect', () => {
      if (this.searching) void this.send();
    });
    socket.on('queue:status', (s) => {
      if (!this.searching) return;
      if (s.queued) this.waiting = s.waiting;
      else void this.send(); // the server dropped us while we still want a match
    });
    // Logged out from another browser: stop searching (the name dialog asks to log in).
    socket.on('session:ended', () => {
      if (!this.searching) return;
      this.leave();
      if (router.page === 'queue') router.go('/');
    });
    socket.on('queue:noshow', ({ roomId }) => {
      if (router.gameId !== roomId) return;
      const wasPlayer = room.role === 'p1' || room.role === 'p2';
      if (wasPlayer) this.notice = "Opponent didn't show — searching again.";
      // The /play page joins the queue when it opens.
      router.go(wasPlayer ? '/play' : '/');
    });
    socket.on('queue:matched', ({ roomId }) => {
      if (!this.searching) return;
      this.reset();
      this.lastMatched = roomId;
      writeLastMatch(roomId);
      router.go(`/game/${roomId}`);
    });
  }

  /** The control to search in. Changing it while searching restarts the search there. */
  get timeControl(): TimeControlId {
    return timeControlPref.value;
  }

  set timeControl(tc: TimeControlId) {
    if (tc === timeControlPref.value) return;
    timeControlPref.value = tc;
    if (!this.searching) return;
    this.waiting = null;
    this.startedAt = Date.now();
    if (socket.connected) void this.send();
  }

  join(): void {
    if (this.searching) return;
    this.searching = true;
    this.waiting = null;
    this.error = null; // `notice` survives: it explains why we're searching again
    this.startedAt = Date.now();
    if (socket.connected) void this.send();
  }

  leave(): void {
    if (!this.searching) return;
    this.reset();
    if (socket.connected) void socket.emitWithAck('queue:leave', {});
  }

  private reset(): void {
    this.searching = false;
    this.waiting = null;
    this.startedAt = null;
    this.notice = null;
  }

  private async send(): Promise<void> {
    const res = await socket.emitWithAck('queue:join', {
      token: getSessionToken(),
      timeControl: timeControlPref.value,
    });
    if (!res.ok && this.searching) {
      this.reset();
      // Seated in a live game: go back to it (a match would forfeit it).
      if ('roomId' in res && res.roomId) return backToLiveGame(res.roomId);
      this.error =
        res.error === 'IN_GAME'
          ? "You're still in a game that's in progress. Finish or resign it first."
          : res.error === 'RATE_LIMITED'
            ? 'Too many searches in a short time. Wait a minute and try again.'
            : 'Could not join the queue.';
    }
  }
}

export const queue = new QueueStore();
