import { afterEach, describe, expect, it } from 'vitest';
import { io as ioClient, type Socket } from 'socket.io-client';
import { createApp, type App } from '../app.js';
import { ManualClock } from '../clock.js';
import { TEST_SCRYPT } from './helpers.js';

// Built directly with createApp (not the harness, which always lifts the per-IP limits) so the
// real defaults apply unless load-test mode is on.
let app: App | undefined;
let socket: Socket | undefined;

afterEach(async () => {
  socket?.disconnect();
  socket = undefined;
  await app?.close();
  app = undefined;
});

async function start(loadtest: boolean): Promise<string> {
  app = createApp({ clock: new ManualClock(), scryptParams: TEST_SCRYPT, loadtest });
  const port = await app.listen(0, '127.0.0.1');
  return `http://127.0.0.1:${port}`;
}

async function createRooms(url: string, n: number): Promise<string[]> {
  socket = ioClient(url, { transports: ['websocket'], forceNew: true, reconnection: false });
  await new Promise<void>((resolve, reject) => {
    socket!.once('connect', resolve);
    socket!.once('connect_error', reject);
  });
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const res = await socket.emitWithAck('room:create', {});
    out.push(res.ok ? 'ok' : res.error);
  }
  return out;
}

describe('load-test mode (TTT_LOADTEST)', () => {
  it('is off by default: per-IP limits apply and there is no stats endpoint', async () => {
    const url = await start(false);
    const results = await createRooms(url, 11);
    expect(results.slice(0, 10).every((r) => r === 'ok')).toBe(true);
    expect(results[10]).toBe('RATE_LIMITED');
    expect((await fetch(`${url}/loadtest-stats`)).status).toBe(404);
  });

  it('lifts the per-IP room limit and serves process stats', async () => {
    const url = await start(true);
    expect((await createRooms(url, 15)).every((r) => r === 'ok')).toBe(true);
    const res = await fetch(`${url}/loadtest-stats`);
    expect(res.status).toBe(200);
    const stats = (await res.json()) as Record<string, number>;
    expect(Object.keys(stats).sort()).toEqual(
      [
        'cpuSystemUs',
        'cpuUserUs',
        'heapUsed',
        'loopDelayMaxMs',
        'loopDelayP99Ms',
        'rooms',
        'rss',
        'sockets',
        'timeMs',
      ].sort(),
    );
    expect(stats.rooms).toBe(15);
    expect(stats.sockets).toBe(1);
    expect(stats.rss).toBeGreaterThan(0);
  });
});
