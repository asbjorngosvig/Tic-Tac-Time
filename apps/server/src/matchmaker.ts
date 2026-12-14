import type { Clock, TimerHandle } from './clock.js';
import type { RoomManager } from './roomManager.js';

/** How long both matched players have to connect to their room before it is called off. */
export const MATCH_JOIN_DEADLINE_MS = 15_000;

export interface Match {
  roomId: string;
  /** The two paired players, oldest in the queue first (seat p1, then p2). */
  players: [MatchedPlayer, MatchedPlayer];
}

export interface MatchedPlayer {
  token: string;
  /** Every member (e.g. socket id) that was queued under this token. */
  members: string[];
}

/**
 * Quick-match queue. Transport-agnostic, like `RoomManager`: callers identify each connection
 * with an opaque member id (the socket layer uses the socket id). Entries are keyed by session
 * token, so several tabs sharing one token are one player and never matched with each other.
 * First come, first served.
 *
 * A matched room must start (both players connected) within `joinDeadlineMs`. Otherwise
 * `onNoShow` fires and the room is removed, so whoever did show up isn't stuck waiting.
 */
export class Matchmaker {
  /** token → member ids queued under it. A Map keeps insertion order, which is the FIFO. */
  private queue = new Map<string, Set<string>>();
  /** member id → token, so a member can leave without knowing its token. */
  private memberToken = new Map<string, string>();

  /** Called once per pair, after the room exists and both seats are claimed. */
  onMatched: (match: Match) => void = () => {};
  /** Called whenever the number of waiting players changes. */
  onChange: () => void = () => {};
  /** Called when a matched room missed its join deadline, just before it is removed. */
  onNoShow: (roomId: string) => void = () => {};

  private deadlines = new Set<TimerHandle>();

  constructor(
    private readonly rooms: RoomManager,
    private readonly clock: Clock,
    private readonly joinDeadlineMs = MATCH_JOIN_DEADLINE_MS,
  ) {}

  /** Number of distinct players (tokens) waiting. */
  get waiting(): number {
    return this.queue.size;
  }

  /** Member ids currently queued, across all tokens. */
  members(): string[] {
    return [...this.memberToken.keys()];
  }

  isQueued(member: string): boolean {
    return this.memberToken.has(member);
  }

  /** Adds `member` under `token`, then pairs players while two distinct tokens are waiting. */
  join(member: string, token: string): void {
    const previous = this.memberToken.get(member);
    if (previous === token) return;
    if (previous !== undefined) this.removeMember(member);

    let set = this.queue.get(token);
    if (!set) {
      set = new Set();
      this.queue.set(token, set);
    }
    set.add(member);
    this.memberToken.set(member, token);

    this.pair();
    this.onChange();
  }

  /** Removes `member`; the player stays queued while another of their members is. */
  leave(member: string): boolean {
    if (!this.removeMember(member)) return false;
    this.onChange();
    return true;
  }

  private removeMember(member: string): boolean {
    const token = this.memberToken.get(member);
    if (token === undefined) return false;
    this.memberToken.delete(member);
    const set = this.queue.get(token);
    set?.delete(member);
    if (set && set.size === 0) this.queue.delete(token);
    return true;
  }

  private take(): MatchedPlayer {
    const [token, set] = this.queue.entries().next().value as [string, Set<string>];
    this.queue.delete(token);
    for (const m of set) this.memberToken.delete(m);
    return { token, members: [...set] };
  }

  private pair(): void {
    while (this.queue.size >= 2) {
      const a = this.take();
      const b = this.take();
      const room = this.rooms.create();
      // Pre-claim both seats so nobody else can take them through the link.
      room.claim(a.token);
      room.claim(b.token);
      this.onMatched({ roomId: room.id, players: [a, b] });
      this.scheduleDeadline(room.id);
    }
  }

  private scheduleDeadline(roomId: string): void {
    const timer = this.clock.setTimeout(() => {
      this.deadlines.delete(timer);
      const room = this.rooms.get(roomId);
      if (!room?.unstarted) return;
      this.onNoShow(roomId);
      this.rooms.remove(roomId);
    }, this.joinDeadlineMs);
    this.deadlines.add(timer);
  }

  close(): void {
    for (const t of this.deadlines) this.clock.clearTimeout(t);
    this.deadlines.clear();
    this.queue.clear();
    this.memberToken.clear();
  }
}
