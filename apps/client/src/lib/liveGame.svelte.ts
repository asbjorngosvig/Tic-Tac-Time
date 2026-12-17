import { router } from './router.svelte';
import { getSessionToken } from './session';
import { socket } from './socket';

/** How often to re-check while this browser is seated in a game it isn't looking at. */
const RECHECK_MS = 5000;

/**
 * The countdown/running game this browser holds a seat in, as the server sees it. Pages other
 * than that game show a "Back to your game" bar, so leaving through an in-app link doesn't
 * quietly lose the game on time.
 */
class LiveGameStore {
  roomId = $state<string | null>(null);

  constructor() {
    socket.on('connect', () => void this.check());
    socket.on('room:state', (s) => {
      if (s.roomId === this.roomId && s.phase === 'ended') this.roomId = null;
    });
    $effect.root(() => {
      $effect(() => {
        void router.path; // every page change
        void this.check();
      });
      // Away from the game: the socket may have left its room (watching another game), so ask.
      $effect(() => {
        if (!this.away) return;
        const t = setInterval(() => void this.check(), RECHECK_MS);
        return () => clearInterval(t);
      });
    });
  }

  /** Seated in a live game and on some other page. */
  get away(): boolean {
    return this.roomId !== null && router.gameId !== this.roomId;
  }

  async check(): Promise<void> {
    if (!socket.connected) return;
    try {
      const res = await socket.timeout(5000).emitWithAck('game:live', { token: getSessionToken() });
      if (res.ok) this.roomId = res.roomId;
    } catch {
      /* no answer: keep what we had */
    }
  }
}

export const liveGame = new LiveGameStore();
