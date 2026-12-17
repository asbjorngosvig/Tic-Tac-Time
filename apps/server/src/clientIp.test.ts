import { describe, expect, it } from 'vitest';
import { clientIp, parseTrustProxy } from './clientIp.js';

const hs = (address: string, xff?: string | string[]) => ({
  address,
  headers: xff === undefined ? {} : { 'x-forwarded-for': xff },
});

describe('parseTrustProxy', () => {
  it('is off by default and reads true/false or a hop count', () => {
    expect(parseTrustProxy(undefined)).toBe(0);
    expect(parseTrustProxy('')).toBe(0);
    expect(parseTrustProxy('false')).toBe(0);
    expect(parseTrustProxy('0')).toBe(0);
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy('TRUE')).toBe(1);
    expect(parseTrustProxy(' 2 ')).toBe(2);
  });

  it('rejects anything else', () => {
    expect(() => parseTrustProxy('yes please')).toThrow(/TRUST_PROXY/);
    expect(() => parseTrustProxy('-1')).toThrow(/TRUST_PROXY/);
    expect(() => parseTrustProxy('1.5')).toThrow(/TRUST_PROXY/);
  });
});

describe('clientIp', () => {
  it('ignores X-Forwarded-For when no proxy is trusted (a client can write anything there)', () => {
    expect(clientIp(hs('203.0.113.9', '1.1.1.1'), 0)).toBe('203.0.113.9');
    expect(clientIp(hs('203.0.113.9'), 0)).toBe('203.0.113.9');
  });

  it('with one trusted proxy, takes the entry that proxy appended (the rightmost)', () => {
    // The proxy at 10.0.0.1 appended the real client; "6.6.6.6" was spoofed by the client.
    expect(clientIp(hs('10.0.0.1', '6.6.6.6, 198.51.100.7'), 1)).toBe('198.51.100.7');
    expect(clientIp(hs('10.0.0.1', '198.51.100.7'), 1)).toBe('198.51.100.7');
  });

  it('with two trusted proxies, skips the inner proxy too', () => {
    expect(clientIp(hs('10.0.0.1', '6.6.6.6, 198.51.100.7, 10.0.0.2'), 2)).toBe('198.51.100.7');
  });

  it('falls back to the leftmost address when the chain is shorter than the hop count', () => {
    expect(clientIp(hs('10.0.0.1'), 1)).toBe('10.0.0.1');
    expect(clientIp(hs('10.0.0.1', '198.51.100.7'), 3)).toBe('198.51.100.7');
  });

  it('joins repeated headers and normalizes IPv4-mapped IPv6 addresses', () => {
    expect(clientIp(hs('::ffff:10.0.0.1', ['6.6.6.6', '::ffff:198.51.100.7']), 1)).toBe(
      '198.51.100.7',
    );
    expect(clientIp(hs('::ffff:127.0.0.1'), 0)).toBe('127.0.0.1');
    expect(clientIp(hs('::1'), 0)).toBe('::1');
  });
});
