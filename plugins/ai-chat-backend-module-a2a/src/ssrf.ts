/*
 * Copyright 2026 The backstage-plugin-ai-chat Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import dns from 'node:dns/promises';
import net from 'node:net';

/**
 * DNS lookup function signature used by {@link assertSafeA2AUrl}.
 *
 * @public
 */
export type DnsLookupFn = (
  hostname: string,
) => Promise<readonly { address: string; family: number }[]>;

/**
 * Options controlling URL validation for A2A endpoints and Agent Cards.
 *
 * @public
 */
export type SafeUrlOptions = {
  /** Allow `http:` in addition to `https:`. Defaults to `false`. */
  allowHttp?: boolean;
  /**
   * Allow loopback, private, and link-local addresses. Defaults to `false`.
   * Should only be enabled for controlled internal test or development setups.
   */
  allowPrivateNetwork?: boolean;
  /** Optional custom DNS resolver (primarily for testing). */
  dnsLookup?: DnsLookupFn;
};

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'metadata.google.internal',
  'metadata',
]);

const BLOCKED_HOSTNAME_SUFFIXES = ['.localhost', '.local', '.internal'];

/**
 * Strips credentials, query parameters, and fragments from a URL before logging.
 */
export function urlForLog(value: string): string {
  try {
    const parsed = new URL(value);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch {
    return 'invalid URL';
  }
}

function parseIpv4(ip: string): number | undefined {
  const parts = ip.split('.');
  if (parts.length !== 4) return undefined;
  let value = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return undefined;
    const n = Number(part);
    if (n < 0 || n > 255) return undefined;
    value = (value << 8) | n;
  }
  return value >>> 0;
}

function inIpv4Cidr(ip: number, base: number, prefix: number): boolean {
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return (ip & mask) === (base & mask);
}

const BLOCKED_IPV4_CIDRS: readonly [number, number][] = [
  [0x00000000, 8], // 0.0.0.0/8 (this host)
  [0x0a000000, 8], // 10.0.0.0/8 (RFC 1918)
  [0x64400000, 10], // 100.64.0.0/10 (CGNAT)
  [0x7f000000, 8], // 127.0.0.0/8 (loopback)
  [0xa9fe0000, 16], // 169.254.0.0/16 (link-local & cloud metadata IMDS)
  [0xac100000, 12], // 172.16.0.0/12 (RFC 1918)
  [0xc0000000, 24], // 192.0.0.0/24 (IETF protocol assignments)
  [0xc0000200, 24], // 192.0.2.0/24 (TEST-NET-1)
  [0xc0a80000, 16], // 192.168.0.0/16 (RFC 1918)
  [0xc6120000, 15], // 198.18.0.0/15 (benchmarking)
  [0xc6336400, 24], // 198.51.100.0/24 (TEST-NET-2)
  [0xcb007100, 24], // 203.0.113.0/24 (TEST-NET-3)
  [0xe0000000, 4], // 224.0.0.0/4 (multicast)
  [0xf0000000, 4], // 240.0.0.0/4 (reserved / broadcast)
];

function isBlockedIpv4(ip: string): boolean {
  const num = parseIpv4(ip);
  if (num === undefined) return true;
  return BLOCKED_IPV4_CIDRS.some(([base, prefix]) =>
    inIpv4Cidr(num, base, prefix),
  );
}

function expandIpv6(raw: string): number[] | undefined {
  const ip = raw.toLowerCase().split('%')[0];
  // Handle IPv4-mapped IPv6 suffix (e.g. ::ffff:169.254.169.254)
  const lastColon = ip.lastIndexOf(':');
  let working = ip;
  if (lastColon !== -1 && ip.slice(lastColon + 1).includes('.')) {
    const v4 = parseIpv4(ip.slice(lastColon + 1));
    if (v4 === undefined) return undefined;
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    working = `${ip.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = working.split('::');
  if (halves.length > 2) return undefined;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return undefined;
  if (halves.length === 2 && missing < 1) return undefined;

  const groups = [
    ...left,
    ...Array.from({ length: missing }, () => '0'),
    ...right,
  ];
  if (groups.length !== 8) return undefined;
  const parsed: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return undefined;
    parsed.push(parseInt(g, 16));
  }
  return parsed;
}

function isBlockedIpv6(ip: string): boolean {
  const groups = expandIpv6(ip);
  if (!groups) return true;
  const allZero = groups.every(g => g === 0);
  if (allZero) return true; // ::/128
  const isLoopback = groups.slice(0, 7).every(g => g === 0) && groups[7] === 1;
  if (isLoopback) return true; // ::1/128
  // IPv4-mapped ::ffff:0:0/96
  const isV4Mapped =
    groups.slice(0, 5).every(g => g === 0) && groups[5] === 0xffff;
  if (isV4Mapped) {
    const v4Num = ((groups[6] << 16) | groups[7]) >>> 0;
    return BLOCKED_IPV4_CIDRS.some(([base, prefix]) =>
      inIpv4Cidr(v4Num, base, prefix),
    );
  }
  // ULA fc00::/7
  if ((groups[0] & 0xfe00) === 0xfc00) return true;
  // Link-local fe80::/10
  if ((groups[0] & 0xffc0) === 0xfe80) return true;
  // Multicast ff00::/8
  if ((groups[0] & 0xff00) === 0xff00) return true;
  return false;
}

/**
 * Returns `true` when the given literal IP address belongs to a loopback,
 * private, link-local, metadata, or reserved range.
 */
export function isBlockedIpAddress(address: string): boolean {
  const version = net.isIP(address);
  if (version === 4) return isBlockedIpv4(address);
  if (version === 6) return isBlockedIpv6(address);
  return true;
}

const defaultDnsLookup: DnsLookupFn = async hostname => {
  return dns.lookup(hostname, { all: true });
};

/**
 * Validates that a URL is safe for outbound A2A requests.
 *
 * Enforces HTTPS by default, rejects embedded credentials, blocks localhost /
 * metadata hostnames, and rejects private, loopback, and link-local IPs both
 * for literal addresses and DNS-resolved addresses.
 *
 * @public
 */
export async function assertSafeA2AUrl(
  rawUrl: string,
  options: SafeUrlOptions = {},
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('A2A endpoint URL is not a valid URL');
  }

  const allowedProtocols = options.allowHttp ? ['https:', 'http:'] : ['https:'];
  if (!allowedProtocols.includes(parsed.protocol)) {
    throw new Error(
      `A2A endpoint URL must use ${
        options.allowHttp ? 'https or http' : 'https'
      }`,
    );
  }

  if (parsed.username || parsed.password) {
    throw new Error('A2A endpoint URL must not include embedded credentials');
  }

  if (options.allowPrivateNetwork) {
    return parsed;
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!hostname) {
    throw new Error('A2A endpoint URL is missing a hostname');
  }

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    BLOCKED_HOSTNAME_SUFFIXES.some(suffix => hostname.endsWith(suffix))
  ) {
    throw new Error('A2A endpoint URL targets a blocked internal host');
  }

  if (net.isIP(hostname) !== 0) {
    if (isBlockedIpAddress(hostname)) {
      throw new Error('A2A endpoint URL targets a blocked network address');
    }
    return parsed;
  }

  const lookup = options.dnsLookup ?? defaultDnsLookup;
  let addresses: readonly { address: string; family: number }[];
  try {
    addresses = await lookup(hostname);
  } catch {
    throw new Error('A2A endpoint hostname could not be resolved');
  }

  if (addresses.length === 0) {
    throw new Error('A2A endpoint hostname did not resolve to any address');
  }

  for (const entry of addresses) {
    if (isBlockedIpAddress(entry.address)) {
      throw new Error(
        'A2A endpoint hostname resolved to a blocked network address',
      );
    }
  }

  return parsed;
}

const MAX_REDIRECTS = 3;

export type SafeFetchOptions = SafeUrlOptions & {
  authHeaders?: Readonly<Record<string, string>>;
};

/**
 * Wraps `fetch` with per-hop SSRF validation and static authentication headers.
 * Redirects are followed manually so every hop is re-validated and credentials
 * are stripped if a redirect crosses origins.
 */
export function createSafeFetch(
  baseFetch: typeof fetch,
  options: SafeFetchOptions = {},
): typeof fetch {
  return async (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1],
  ): Promise<Response> => {
    let initialUrl: string;
    if (typeof input === 'string') {
      initialUrl = input;
    } else if (input instanceof URL) {
      initialUrl = input.toString();
    } else {
      initialUrl = input.url;
    }

    let currentUrl = (await assertSafeA2AUrl(initialUrl, options)).toString();
    const initialOrigin = new URL(currentUrl).origin;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const headers = new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined),
      );
      const sameOrigin = new URL(currentUrl).origin === initialOrigin;
      if (sameOrigin && options.authHeaders) {
        for (const [key, value] of Object.entries(options.authHeaders)) {
          if (!headers.has(key)) {
            headers.set(key, value);
          }
        }
      }

      const response = await baseFetch(currentUrl, {
        ...init,
        headers,
        redirect: 'manual',
      });

      if (
        response.status >= 300 &&
        response.status < 400 &&
        response.headers.has('location')
      ) {
        if (hop === MAX_REDIRECTS) {
          throw new Error('A2A endpoint exceeded maximum redirect count');
        }
        const location = response.headers.get('location')!;
        const resolved = new URL(location, currentUrl).toString();
        currentUrl = (await assertSafeA2AUrl(resolved, options)).toString();
        continue;
      }

      return response;
    }

    throw new Error('A2A endpoint exceeded maximum redirect count');
  };
}
