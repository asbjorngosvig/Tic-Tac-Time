import type { IncomingHttpHeaders } from 'node:http';

/**
 * How many reverse proxies in front of the server to trust, from `TRUST_PROXY`:
 * unset/`0`/`false` → 0 (ignore `X-Forwarded-For`); `1`/`true` → 1; `n` → n hops.
 */
export function parseTrustProxy(value: string | undefined): number {
  const v = (value ?? '').trim().toLowerCase();
  if (v === '' || v === 'false' || v === 'no' || v === 'off') return 0;
  if (v === 'true' || v === 'yes' || v === 'on') return 1;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`TRUST_PROXY must be true/false or a hop count, got "${value}"`);
  }
  return n;
}

/** `::ffff:1.2.3.4` → `1.2.3.4`, so one client has one key whichever way it connected. */
const normalize = (ip: string): string => {
  const t = ip.trim();
  return t.startsWith('::ffff:') && t.includes('.') ? t.slice(7) : t;
};

/** The parts of Socket.IO's `socket.handshake` this needs. */
export interface HandshakeLike {
  address: string;
  headers: IncomingHttpHeaders;
}

/**
 * The client's IP. With `trustHops` 0 it is the TCP peer and `X-Forwarded-For` is ignored (a
 * client could write anything there). With n hops, the address list is
 * `[...X-Forwarded-For, peer]` and the client is the entry n places from the right: each trusted
 * proxy appends the address it received the request from, and anything further left was written
 * by the client (or an untrusted proxy) and can't be believed. Too few entries → the leftmost.
 */
export function clientIp(handshake: HandshakeLike, trustHops: number): string {
  const peer = normalize(handshake.address ?? '');
  if (trustHops <= 0) return peer;
  const raw = handshake.headers['x-forwarded-for'];
  const header = Array.isArray(raw) ? raw.join(',') : (raw ?? '');
  const chain = [
    ...header
      .split(',')
      .map(normalize)
      .filter((s) => s !== ''),
    peer,
  ];
  return chain[Math.max(0, chain.length - 1 - trustHops)] ?? peer;
}
