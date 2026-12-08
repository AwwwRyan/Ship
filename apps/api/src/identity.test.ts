import { describe, expect, it } from 'vitest';
import { hashIp, normalizeIp } from './identity.js';

const hash = (ip: string) => hashIp('secret', ip);

describe('client IP', () => {
  it('keeps IPv4 as it is', () => {
    expect(normalizeIp('203.0.113.7')).toBe('203.0.113.7');
    expect(hash('203.0.113.7')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('treats IPv4-mapped IPv6 as plain IPv4', () => {
    expect(normalizeIp('::ffff:1.2.3.4')).toBe('1.2.3.4');
    expect(hash('::ffff:1.2.3.4')).toBe(hash('1.2.3.4'));
    expect(hash('::FFFF:0102:0304')).toBe(hash('1.2.3.4'));
  });

  it('keeps localhost distinct from IPv4 addresses', () => {
    expect(normalizeIp('::1')).toBe('0:0:0:0::/64');
    expect(hash('::1')).not.toBe(hash('127.0.0.1'));
  });

  it('hashes compressed and full forms of one /64 the same', () => {
    const a = hash('2001:db8:85a3::1');
    expect(hash('2001:0db8:85a3:0000:0000:0000:0000:0001')).toBe(a);
    expect(hash('2001:db8:85a3:0:ffff:ab:cd:ef')).toBe(a);
  });

  it('hashes two /64s differently', () => {
    expect(hash('2001:db8:85a3:1::1')).not.toBe(hash('2001:db8:85a3:2::1'));
  });

  it('depends on the secret', () => {
    expect(hashIp('a', '1.2.3.4')).not.toBe(hashIp('b', '1.2.3.4'));
  });
});
