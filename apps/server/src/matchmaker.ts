import {
  DEFAULT_TIME_CONTROL,
  MATCH_JOIN_DEADLINE_MS,
  TIME_CONTROL_IDS,
  type TimeControlId,
} from '@ttt/shared';
import type { Clock, TimerHandle } from './clock.js';
import type { Room } from './room.js';
import type { RoomManager } from './roomManager.js';
import { BOT_MATCH_AFTER_MS, BOT_RETRY_MS } from './bots/config.js';

export { MATCH_JOIN_DEADLINE_MS };
/** After the deadline, how often to look again at a room that is still counting down. */
export const MATCH_RECHECK_MS = 1_000;
/** After the deadline, how long a room that fell back from countdown gets for both to return. */
export const MATCH_REJOIN_GRACE_MS = 5_000;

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
 * There is one first-come-first-served queue per time control; players are only paired with
 * others in the same control. A token is in at most one queue: joining another control moves
 * it (with all its members) to the back of that queue.
 *
 * A matched room must start (both players connected) within `joinDeadlineMs`. Otherwise
 * `onNoShow` fires and the room is removed, so whoever did show up isn't stuck waiting. A room
 * still counting down at the deadline is watched until its first game is actually playing: if a
 * player drops out during the countdown (e.g. a refresh) it falls back to waiting, and is called
 * off unless both are back within `MATCH_REJOIN_GRACE_MS`.
 *
 * A player who meanwhile sat down in a live game elsewhere (same token, another tab) is never
 * paired: they are dropped from the queue at pairing time and `onDropped` fires.
 *
 * Ladder bots: when `onLonely` is set, a player who has waited `BOT_MATCH_AFTER_MS` in one
 * control's queue (moving to another control starts over) is reported to it, and again every
 * `BOT_RETRY_MS` while they keep waiting. The bot service answers with `pairWithBot`. Humans
 * always pair with each other first: two humans in a queue are matched at once.
 */
export class Matchmaker {
  /** control → token → member ids. A Map keeps insertion order, which is the FIFO. */
  private queues = new Map<TimeControlId, Map<string, Set<string>>>(
    TIME_CONTROL_IDS.map((id) => [id, new Map()]),
  );
  /** member id → its token and control, so a member can leave without knowing either. */
  private memberEntry = new Map<string, { token: string; tc: TimeControlId }>();

  /** Called once per pair, after the room exists and both seats are claimed. */
  onMatched: (match: Match) => void = () => {};
  /** Called whenever the number of players waiting in `tc` changes. */
  onChange: (tc: TimeControlId) => void = () => {};
  /** Called when a matched room missed its join deadline, just before it is removed. */
  onNoShow: (roomId: string) => void = () => {};
  /** Called for a player removed from `tc`'s queue at pairing time because they are in a live game. */
  onDropped: (player: MatchedPlayer, tc: TimeControlId) => void = () => {};

  /**
   * Called when `token` has waited long enough in `tc` with nobody to play (see the class
   * comment). Null = no bots: nothing is scheduled.
   */
  onLonely: ((token: string, tc: TimeControlId) => void) | null = null;

  private deadlines = new Set<TimerHandle>();
  /** token → its "waited long enough" timer for the queue it is in. */
  private lonely = new Map<string, TimerHandle>();

  constructor(
    private readonly rooms: RoomManager,
    private readonly clock: Clock,
    private readonly joinDeadlineMs = MATCH_JOIN_DEADLINE_MS,
  ) {}

  private queue(tc: TimeControlId): Map<string, Set<string>> {
    return this.queues.get(tc) as Map<string, Set<string>>;
  }

  /** Number of distinct players (tokens) waiting, across all controls. */
  get waiting(): number {
    let n = 0;
    for (const q of this.queues.values()) n += q.size;
    return n;
  }

  /** Number of distinct players (tokens) waiting in `tc`'s queue. */
  waitingIn(tc: TimeControlId): number {
    return this.queue(tc).size;
  }

  /** Member ids currently queued: in `tc`'s queue, or in any queue. */
  members(tc?: TimeControlId): string[] {
    return [...this.memberEntry].filter(([, e]) => !tc || e.tc === tc).map(([m]) => m);
  }

  isQueued(member: string): boolean {
    return this.memberEntry.has(member);
  }

  /** The control `member` is queued in, if any. */
  controlOf(member: string): TimeControlId | undefined {
    return this.memberEntry.get(member)?.tc;
  }

  /** Adds `member` under `token` to `tc`'s queue, then pairs players there. */
  join(member: string, token: string, tc: TimeControlId = DEFAULT_TIME_CONTROL): void {
    const previous = this.memberEntry.get(member);
    if (previous?.token === token && previous.tc === tc) return;
    const changed = new Set<TimeControlId>([tc]);
    if (previous) {
      this.removeMember(member);
      changed.add(previous.tc);
    }

    // The same player searching in another control (e.g. another tab) moves over here.
    let set: Set<string> | undefined;
    for (const [otherTc, q] of this.queues) {
      const other = q.get(token);
      if (!other || otherTc === tc) continue;
      q.delete(token);
      changed.add(otherTc);
      set = other;
      for (const m of other) this.memberEntry.set(m, { token, tc });
    }

    const q = this.queue(tc);
    // New to this control's queue (or moved here): the wait for a bot starts now.
    if (!q.has(token)) this.armLonely(token, tc, BOT_MATCH_AFTER_MS);
    set = q.get(token) ?? set ?? new Set();
    q.set(token, set);
    set.add(member);
    this.memberEntry.set(member, { token, tc });

    this.pair(tc);
    for (const c of changed) this.onChange(c);
  }

  /** Removes `member`; the player stays queued while another of their members is. */
  leave(member: string): boolean {
    const tc = this.memberEntry.get(member)?.tc;
    if (!tc || !this.removeMember(member)) return false;
    this.onChange(tc);
    return true;
  }

  private removeMember(member: string): boolean {
    const entry = this.memberEntry.get(member);
    if (entry === undefined) return false;
    this.memberEntry.delete(member);
    const q = this.queue(entry.tc);
    const set = q.get(entry.token);
    set?.delete(member);
    if (set && set.size === 0) {
      q.delete(entry.token);
      this.clearLonely(entry.token);
    }
    return true;
  }

  private armLonely(token: string, tc: TimeControlId, ms: number): void {
    this.clearLonely(token);
    if (!this.onLonely) return;
    const timer = this.clock.setTimeout(() => {
      this.lonely.delete(token);
      if (!this.queue(tc).has(token)) return;
      this.onLonely?.(token, tc);
      // Still waiting (no bot free, or the bot service is still deciding): ask again later.
      if (this.queue(tc).has(token) && !this.lonely.has(token)) {
        this.armLonely(token, tc, BOT_RETRY_MS);
      }
    }, ms);
    this.lonely.set(token, timer);
  }

  private clearLonely(token: string): void {
    this.clock.clearTimeout(this.lonely.get(token));
    this.lonely.delete(token);
  }

  /**
   * Pairs a waiting player with a server-run bot (seat p2, claimed by `botToken`), like `pair`
   * does for two humans: same room kind, join deadline and `onMatched` (with no members for the
   * bot). Returns null, changing nothing, if `token` is no longer waiting in `tc`; a player now
   * seated in a live game is dropped (`onDropped`).
   */
  pairWithBot(token: string, tc: TimeControlId, botToken: string): Room | null {
    const q = this.queue(tc);
    const set = q.get(token);
    if (!set) return null;
    q.delete(token);
    this.clearLonely(token);
    for (const m of set) this.memberEntry.delete(m);
    const player = { token, members: [...set] };
    if (this.rooms.liveRoomOf(token)) {
      this.onDropped(player, tc);
      this.onChange(tc);
      return null;
    }
    const room = this.rooms.create(tc, true);
    room.claim(token);
    room.claim(botToken);
    this.onMatched({ roomId: room.id, players: [player, { token: botToken, members: [] }] });
    this.scheduleDeadline(room.id, this.joinDeadlineMs);
    this.onChange(tc);
    return room;
  }

  private take(tc: TimeControlId): MatchedPlayer {
    const q = this.queue(tc);
    const [token, set] = q.entries().next().value as [string, Set<string>];
    q.delete(token);
    this.clearLonely(token);
    for (const m of set) this.memberEntry.delete(m);
    return { token, members: [...set] };
  }

  /** Drops queued players of `tc` who hold a seat in a live game. */
  private dropSeated(tc: TimeControlId): void {
    for (const [token, set] of [...this.queue(tc)]) {
      if (!this.rooms.liveRoomOf(token)) continue;
      this.queue(tc).delete(token);
      this.clearLonely(token);
      for (const m of set) this.memberEntry.delete(m);
      this.onDropped({ token, members: [...set] }, tc);
    }
  }

  private pair(tc: TimeControlId): void {
    // `join` reports the new count through onChange after pairing.
    if (this.queue(tc).size >= 2) this.dropSeated(tc);
    while (this.queue(tc).size >= 2) {
      const a = this.take(tc);
      const b = this.take(tc);
      const room = this.rooms.create(tc, true);
      // Pre-claim both seats so nobody else can take them through the link.
      room.claim(a.token);
      room.claim(b.token);
      this.onMatched({ roomId: room.id, players: [a, b] });
      this.scheduleDeadline(room.id, this.joinDeadlineMs);
    }
  }

  /**
   * `watching`: this is a re-check after the deadline. `fellBackAt`: when a re-check first saw
   * the room back in waiting (so the grace period runs from at most one re-check after the drop).
   */
  private scheduleDeadline(
    roomId: string,
    ms: number,
    watching = false,
    fellBackAt: number | null = null,
  ): void {
    const timer = this.clock.setTimeout(() => {
      this.deadlines.delete(timer);
      const room = this.rooms.get(roomId);
      if (!room) return;
      if (room.unstarted) {
        const since = fellBackAt ?? this.clock.now();
        if (watching && this.clock.now() - since < MATCH_REJOIN_GRACE_MS) {
          // Someone dropped out of the countdown, maybe just refreshing: give them a moment.
          this.scheduleDeadline(roomId, MATCH_RECHECK_MS, true, since);
          return;
        }
        this.onNoShow(roomId);
        this.rooms.remove(roomId);
      } else if (room.snapshot().phase === 'countdown') {
        // Both came, but the game isn't on yet: someone may still drop out before it starts.
        this.scheduleDeadline(roomId, MATCH_RECHECK_MS, true);
      }
    }, ms);
    this.deadlines.add(timer);
  }

  close(): void {
    for (const t of this.deadlines) this.clock.clearTimeout(t);
    this.deadlines.clear();
    for (const t of this.lonely.values()) this.clock.clearTimeout(t);
    this.lonely.clear();
    for (const q of this.queues.values()) q.clear();
    this.memberEntry.clear();
  }
}
