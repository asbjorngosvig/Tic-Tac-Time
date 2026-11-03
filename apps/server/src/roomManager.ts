import { randomBytes } from 'node:crypto';
import type { Clock, TimerHandle } from './clock.js';
import { DEFAULT_ROOM_OPTIONS, Room, type RoomOptions } from './room.js';

const SWEEP_INTERVAL_MS = 30_000;

/**
 * Owns all rooms. Transport-agnostic: a future quick-match queue can pair two players by
 * calling `create()` and handing both the room id.
 */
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

  create(): Room {
    let id: string;
    do id = randomBytes(6).toString('base64url');
    while (this.rooms.has(id));
    const room = new Room(id, this.clock, this.roomOptions);
    this.rooms.set(id, room);
    this.onRoomCreated(room);
    return room;
  }

  get(id: string): Room | undefined {
    return this.rooms.get(id);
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
