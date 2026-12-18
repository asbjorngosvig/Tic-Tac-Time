import { randomBytes } from 'node:crypto';
import { DEFAULT_TIME_CONTROL, type TimeControlId } from '@ttt/shared';
import type { Clock, TimerHandle } from './clock.js';
import { DEFAULT_ROOM_OPTIONS, Room, type RoomOptions } from './room.js';

const SWEEP_INTERVAL_MS = 30_000;

/** Owns all rooms. Transport-agnostic (the quick-match `Matchmaker` calls `create()`). */
export class RoomManager {
  private rooms = new Map<string, Room>();
  private sweepTimer: TimerHandle | null = null;

  /** Called after a room is created; the transport wires up broadcasting. */
  onRoomCreated: (room: Room) => void = () => {};

  constructor(
    private readonly clock: Clock,
    private readonly roomOptions: RoomOptions = DEFAULT_ROOM_OPTIONS,
  ) {
    this.scheduleSweep();
  }

  /** `matched`: created by the quick-match queue, so its games can be rated. */
  create(timeControl: TimeControlId = DEFAULT_TIME_CONTROL, matched = false): Room {
    let id: string;
    do id = randomBytes(6).toString('base64url');
    while (this.rooms.has(id));
    const room = new Room(id, this.clock, this.roomOptions, timeControl, matched);
    this.rooms.set(id, room);
    this.onRoomCreated(room);
    return room;
  }

  get(id: string): Room | undefined {
    return this.rooms.get(id);
  }

  remove(id: string): void {
    this.rooms.get(id)?.dispose();
    this.rooms.delete(id);
  }

  /** The room where `token` holds a seat in a countdown or running game, if any. */
  liveRoomOf(token: string): Room | undefined {
    for (const room of this.rooms.values()) if (room.live && room.holdsSeat(token)) return room;
    return undefined;
  }

  all(): IterableIterator<Room> {
    return this.rooms.values();
  }

  /** Rooms where `token` holds a seat. */
  roomsWith(token: string): Room[] {
    return [...this.rooms.values()].filter((r) => r.holdsSeat(token));
  }

  get size(): number {
    return this.rooms.size;
  }

  sweep(): void {
    const now = this.clock.now();
    for (const [id, room] of this.rooms) {
      if (room.isExpired(now)) {
        room.dispose();
        this.rooms.delete(id);
      }
    }
  }

  private scheduleSweep(): void {
    this.sweepTimer = this.clock.setTimeout(() => {
      this.sweep();
      this.scheduleSweep();
    }, SWEEP_INTERVAL_MS);
  }

  close(): void {
    this.clock.clearTimeout(this.sweepTimer);
    for (const room of this.rooms.values()) room.dispose();
    this.rooms.clear();
  }
}
