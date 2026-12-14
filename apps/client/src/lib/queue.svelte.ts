import { router } from './router.svelte';
import { getSessionToken } from './session';
import { socket } from './socket';

/** Client side of the quick-match queue. The server pairs players; this only follows along. */
class QueueStore {
  /** We want to be in the queue (survives reconnects until matched or cancelled). */
  searching = $state(false);
  /** Distinct players searching, including us, as last reported by the server. */
  waiting = $state<number | null>(null);
  /** Local time the search started, for the elapsed counter. */
  startedAt = $state<number | null>(null);
  error = $state<string | null>(null);

  constructor() {
    socket.on('connect', () => {
      if (this.searching) void this.send();
    });
    socket.on('queue:status', (s) => {
      if (this.searching && s.queued) this.waiting = s.waiting;
    });
    socket.on('queue:matched', ({ roomId }) => {
      if (!this.searching) return;
      this.reset();
      router.go(`/game/${roomId}`);
    });
  }

  join(): void {
    if (this.searching) return;
    this.searching = true;
    this.waiting = null;
    this.error = null;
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
  }

  private async send(): Promise<void> {
    const res = await socket.emitWithAck('queue:join', { token: getSessionToken() });
    if (!res.ok && this.searching) {
      this.reset();
      this.error = 'Could not join the queue.';
    }
  }
}

export const queue = new QueueStore();
