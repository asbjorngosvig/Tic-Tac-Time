import { socket } from './socket';

const SAMPLES = 5;

/** Estimated `serverTime − localTime` in ms. Display-only: the server decides all timing. */
let offsetMs = 0;
let bestRtt = Infinity;

export function serverNow(): number {
  return Date.now() + offsetMs;
}

export function latencyMs(): number {
  return Number.isFinite(bestRtt) ? bestRtt / 2 : 0;
}

/**
 * Pings the server a few times and keeps the sample with the lowest round trip
 * (least affected by queueing), assuming the reply was stamped halfway through.
 */
export async function syncClock(): Promise<void> {
  bestRtt = Infinity;
  for (let i = 0; i < SAMPLES; i++) {
    const t0 = Date.now();
    try {
      const res = await socket.timeout(3000).emitWithAck('time:ping', { t0 });
      const t1 = Date.now();
      if (!res.ok) continue;
      const rtt = t1 - t0;
      if (rtt < bestRtt) {
        bestRtt = rtt;
        offsetMs = res.serverNow - (t0 + rtt / 2);
      }
    } catch {
      // Timed out; try the next sample.
    }
  }
}
