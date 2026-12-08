// Who counts as a person (SPEC 5, design doc section 2). Raw IPs never leave this file.
import { createHmac } from 'node:crypto';
import { isIPv6 } from 'node:net';

export interface Person {
  ipHash: string;
  githubId: string | null;
}

/** IPv4 as is; IPv4-mapped IPv6 as IPv4; other IPv6 cut to its /64 (D9). */
export function normalizeIp(ip: string): string {
  if (!isIPv6(ip)) return ip;
  // The URL parser canonicalizes IPv6 (embedded IPv4 becomes hex groups, zone ids are refused).
  let host: string;
  try {
    host = new URL(`http://[${ip}]`).hostname.slice(1, -1);
  } catch {
    return ip;
  }
  const [head = '', tail] = host.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = [
    ...left,
    ...Array<string>(8 - left.length - right.length).fill('0'),
    ...right,
  ].map((g) => parseInt(g, 16));
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    const [hi = 0, lo = 0] = groups.slice(6);
    return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
  }
  return groups.slice(0, 4).map((g) => g.toString(16)).join(':') + '::/64';
}

export function hashIp(secret: string, ip: string): string {
  return createHmac('sha256', secret).update(normalizeIp(ip)).digest('hex');
}
