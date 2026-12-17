import type { IncomingHttpHeaders } from 'node:http';
import { isIPv6 } from 'node:net';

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

/** The 8 groups of an IPv6 address (`::` expanded), or null if it isn't one. */
function ipv6Groups(ip: string): number[] | null {
  if (!isIPv6(ip)) return null;
  let text = ip;
  // A trailing dotted IPv4 part (e.g. `64:ff9b::1.2.3.4`) is two groups.
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number) as [number, number, number, number];
    text = `${text.slice(0, v4.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = '', tail] = text.split('::');
  const part = (s: string) => (s === '' ? [] : s.split(':').map((g) => parseInt(g, 16)));
  const left = part(head);
  const right = tail === undefined ? [] : part(tail);
  const fill = tail === undefined ? [] : new Array<number>(8 - left.length - right.length).fill(0);
  return [...left, ...fill, ...right];
}

/**
 * The key one client is rate-limited by. IPv4-mapped IPv6 (`::ffff:1.2.3.4`) becomes the IPv4
 * address, so one client has one key whichever way it connected. Other IPv6 addresses are cut to
 * their /64 prefix: a home or server usually gets a whole /64 and could rotate through its
 * addresses to dodge per-address limits.
 */
export function rateKey(ip: string): string {
  const t = ip.trim().replace(/%.*$/, ''); // drop a zone id like `%eth0`
  const groups = ipv6Groups(t);
  if (!groups) return t;
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    const [hi = 0, lo = 0] = groups.slice(6);
    return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
  }
  return `${groups
    .slice(0, 4)
    .map((g) => g.toString(16))
    .join(':')}::/64`;
}

/** The parts of Socket.IO's `socket.handshake` this needs. */
export interface HandshakeLike {
  address: string;
  headers: IncomingHttpHeaders;
}

/**
 * The client's rate-limit key (its IP, IPv6 cut to /64: see `rateKey`). With `trustHops` 0 it
 * is the TCP peer and `X-Forwarded-For` is ignored (a client could write anything there). With n hops, the address list is
 * `[...X-Forwarded-For, peer]` and the client is the entry n places from the right: each trusted
 * proxy appends the address it received the request from, and anything further left was written
 * by the client (or an untrusted proxy) and can't be believed. Too few entries → the leftmost.
 */
export function clientIp(handshake: HandshakeLike, trustHops: number): string {
  const peer = rateKey(handshake.address ?? '');
  if (trustHops <= 0) return peer;
  const raw = handshake.headers['x-forwarded-for'];
  const header = Array.isArray(raw) ? raw.join(',') : (raw ?? '');
  const chain = [
    ...header
      .split(',')
      .map(rateKey)
      .filter((s) => s !== ''),
    peer,
  ];
  return chain[Math.max(0, chain.length - 1 - trustHops)] ?? peer;
}
