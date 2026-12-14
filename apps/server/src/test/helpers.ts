import { randomUUID } from 'node:crypto';
import { io as ioClient, type Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  JoinRoomAck,
  Role,
  QueueStatus,
  ServerToClientEvents,
  Snapshot,
  TimeControlId,
} from '@ttt/shared';
import { createApp, type App } from '../app.js';
import { ManualClock } from '../clock.js';
import type { RoomOptions } from '../room.js';

export type TestSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export interface TestClient {
  socket: TestSocket;
  token: string;
  role: Role;
  /** Latest snapshot received. */
  last: () => Snapshot;
  /** Resolves with the first snapshot (already received or future) matching `pred`. */
  waitFor: (pred: (s: Snapshot) => boolean, label?: string) => Promise<Snapshot>;
  emit: <E extends keyof ClientToServerEvents>(
    event: E,
    payload: Parameters<ClientToServerEvents[E]>[0],
  ) => Promise<Parameters<Parameters<ClientToServerEvents[E]>[1]>[0]>;
  close: () => void;
}

export interface QueueClient {
  socket: TestSocket;
  token: string;
  /** Resolves with the room id from `queue:matched`. */
  matched: Promise<string>;
  /** Every `queue:status` received, oldest first. */
  statuses: QueueStatus[];
  /** Resolves with the first status (already received or future) matching `pred`. */
  waitForStatus: (pred: (s: QueueStatus) => boolean) => Promise<QueueStatus>;
  close: () => void;
}

export interface Harness {
  app: App;
  clock: ManualClock;
  url: string;
  clients: TestClient[];
  connect: (roomId: string, token?: string) => Promise<TestClient>;
  createRoom: (timeControl?: TimeControlId) => Promise<string>;
  /** Connects a socket and sends `queue:join` with `token` (fresh by default). */
  queue: (token?: string, timeControl?: TimeControlId) => Promise<QueueClient>;
  rawSocket: () => Promise<TestSocket>;
  /** Creates a room, joins two players, and waits until the game is running. */
  startGame: (
    timeControl?: TimeControlId,
  ) => Promise<{ roomId: string; x: TestClient; o: TestClient }>;
  close: () => Promise<void>;
}

export async function createHarness(roomOptions: Partial<RoomOptions> = {}): Promise<Harness> {
  const clock = new ManualClock();
  // p1 always plays X first so tests are deterministic.
  const app = createApp({ clock, roomOptions: { pickFirstX: () => true, ...roomOptions } });
  const port = await app.listen(0, '127.0.0.1');
  const url = `http://127.0.0.1:${port}`;
  const clients: TestClient[] = [];

  const rawSocket = (): Promise<TestSocket> =>
    new Promise((resolve, reject) => {
      const s: TestSocket = ioClient(url, {
        transports: ['websocket'],
        forceNew: true,
        reconnection: false,
      });
      s.once('connect', () => resolve(s));
      s.once('connect_error', reject);
    });

  const connect = async (roomId: string, token: string = randomUUID()): Promise<TestClient> => {
    const socket = await rawSocket();
    const snapshots: Snapshot[] = [];
    const waiters: { pred: (s: Snapshot) => boolean; resolve: (s: Snapshot) => void }[] = [];
    const push = (s: Snapshot): void => {
      snapshots.push(s);
      for (const w of [...waiters]) {
        if (w.pred(s)) {
          waiters.splice(waiters.indexOf(w), 1);
          w.resolve(s);
        }
      }
    };
    socket.on('room:state', push);

    const join = (await socket.emitWithAck('room:join', { roomId, token })) as JoinRoomAck;
    if (!join.ok) throw new Error(`join failed: ${join.error}`);
    push(join.snapshot);

    const client: TestClient = {
      socket,
      token,
      role: join.role,
      last: () => snapshots[snapshots.length - 1] as Snapshot,
      waitFor: (pred, label = 'snapshot') =>
        new Promise((resolve, reject) => {
          const latest = snapshots[snapshots.length - 1];
          if (latest && pred(latest)) return resolve(latest);
          const timer = setTimeout(() => reject(new Error(`timed out waiting for ${label}`)), 3000);
          waiters.push({
            pred,
            resolve: (s) => {
              clearTimeout(timer);
              resolve(s);
            },
          });
        }),
      emit: (event, payload) =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (socket.emitWithAck as any)(event, payload),
      close: () => socket.disconnect(),
    };
    clients.push(client);
    return client;
  };

  const createRoom = async (timeControl?: TimeControlId): Promise<string> => {
    const s = await rawSocket();
    const res = await s.emitWithAck('room:create', timeControl ? { timeControl } : {});
    s.disconnect();
    if (!res.ok) throw new Error(res.error);
    return res.roomId;
  };

  const sockets: TestSocket[] = [];

  const queue = async (
    token: string = randomUUID(),
    timeControl?: TimeControlId,
  ): Promise<QueueClient> => {
    const socket = await rawSocket();
    sockets.push(socket);
    const statuses: QueueStatus[] = [];
    const waiters: { pred: (s: QueueStatus) => boolean; resolve: (s: QueueStatus) => void }[] = [];
    socket.on('queue:status', (s) => {
      statuses.push(s);
      for (const w of [...waiters]) {
        if (w.pred(s)) {
          waiters.splice(waiters.indexOf(w), 1);
          w.resolve(s);
        }
      }
    });
    const matched = new Promise<string>((resolve) =>
      socket.once('queue:matched', ({ roomId }) => resolve(roomId)),
    );
    matched.catch(() => {});
    const res = await socket.emitWithAck(
      'queue:join',
      timeControl ? { token, timeControl } : { token },
    );
    if (!res.ok) throw new Error(`queue:join failed: ${res.error}`);
    return {
      socket,
      token,
      matched,
      statuses,
      waitForStatus: (pred) =>
        new Promise((resolve, reject) => {
          const latest = statuses[statuses.length - 1];
          if (latest && pred(latest)) return resolve(latest);
          const timer = setTimeout(() => reject(new Error('timed out waiting for status')), 3000);
          waiters.push({
            pred,
            resolve: (s) => {
              clearTimeout(timer);
              resolve(s);
            },
          });
        }),
      close: () => socket.disconnect(),
    };
  };

  const startGame = async (
    timeControl?: TimeControlId,
  ): Promise<{ roomId: string; x: TestClient; o: TestClient }> => {
    const roomId = await createRoom(timeControl);
    const x = await connect(roomId);
    const o = await connect(roomId);
    await x.waitFor((s) => s.phase === 'countdown', 'countdown');
    clock.advance(3000);
    await Promise.all([
      x.waitFor((s) => s.phase === 'playing', 'playing'),
      o.waitFor((s) => s.phase === 'playing', 'playing'),
    ]);
    return { roomId, x, o };
  };

  return {
    app,
    clock,
    url,
    clients,
    connect,
    createRoom,
    queue,
    rawSocket: async () => {
      const s = await rawSocket();
      sockets.push(s);
      return s;
    },
    startGame,
    close: async () => {
      for (const c of clients) c.close();
      for (const s of sockets) s.disconnect();
      await app.close();
    },
  };
}
