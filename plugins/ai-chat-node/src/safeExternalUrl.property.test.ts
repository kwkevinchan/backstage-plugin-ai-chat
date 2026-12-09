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

import fc from 'fast-check';
import {
  assertSafeExternalUrl,
  isBlockedIpAddress,
  sanitizeErrorForLog,
} from './safeExternalUrl';

const SEED = 20261209;

const octet = fc.integer({ min: 0, max: 255 });

const privateIpv4Arb = fc.oneof(
  // 10.0.0.0/8
  fc.tuple(octet, octet, octet).map(([b, c, d]) => `10.${b}.${c}.${d}`),
  // 127.0.0.0/8
  fc.tuple(octet, octet, octet).map(([b, c, d]) => `127.${b}.${c}.${d}`),
  // 169.254.0.0/16 (link-local & IMDS)
  fc.tuple(octet, octet).map(([c, d]) => `169.254.${c}.${d}`),
  // 172.16.0.0/12
  fc
    .tuple(fc.integer({ min: 16, max: 31 }), octet, octet)
    .map(([b, c, d]) => `172.${b}.${c}.${d}`),
  // 192.168.0.0/16
  fc.tuple(octet, octet).map(([c, d]) => `192.168.${c}.${d}`),
  // 100.64.0.0/10 (CGNAT)
  fc
    .tuple(fc.integer({ min: 64, max: 127 }), octet, octet)
    .map(([b, c, d]) => `100.${b}.${c}.${d}`),
  // 0.0.0.0/8
  fc.tuple(octet, octet, octet).map(([b, c, d]) => `0.${b}.${c}.${d}`),
);

const hexGroup = fc.integer({ min: 0, max: 0xffff }).map(n => n.toString(16));

const blockedIpv6Arb = fc.oneof(
  fc.constant('::1'),
  fc.constant('::'),
  // ULA fc00::/7
  fc
    .tuple(
      fc.integer({ min: 0xfc00, max: 0xfdff }).map(n => n.toString(16)),
      hexGroup,
      hexGroup,
    )
    .map(([a, b, c]) => `${a}:${b}::${c}`),
  // Link-local fe80::/10
  fc
    .tuple(
      fc.integer({ min: 0xfe80, max: 0xfebf }).map(n => n.toString(16)),
      hexGroup,
    )
    .map(([a, b]) => `${a}::${b}`),
  // IPv4-mapped ::ffff:<private-ipv4>
  privateIpv4Arb.map(ip => `::ffff:${ip}`),
);

describe('safeExternalUrl property-based invariants', () => {
  it('blocks 100% of generated private, loopback, link-local, and CGNAT IPv4 URLs', async () => {
    await fc.assert(
      fc.asyncProperty(
        privateIpv4Arb,
        fc.option(fc.integer({ min: 1, max: 65535 }), { nil: undefined }),
        fc.stringMatching(/^[a-zA-Z0-9/_-]{0,20}$/),
        async (ip, port, path) => {
          expect(isBlockedIpAddress(ip)).toBe(true);
          const host = port ? `${ip}:${port}` : ip;
          const url = `https://${host}/${path}`;
          await expect(assertSafeExternalUrl(url)).rejects.toThrow();
        },
      ),
      { seed: SEED, numRuns: 100 },
    );
  });

  it('blocks 100% of generated ULA, link-local, loopback, and IPv4-mapped IPv6 URLs', async () => {
    await fc.assert(
      fc.asyncProperty(
        blockedIpv6Arb,
        fc.option(fc.integer({ min: 1, max: 65535 }), { nil: undefined }),
        async (ip, port) => {
          expect(isBlockedIpAddress(ip)).toBe(true);
          const host = port ? `[${ip}]:${port}` : `[${ip}]`;
          await expect(
            assertSafeExternalUrl(`https://${host}/`),
          ).rejects.toThrow();
        },
      ),
      { seed: SEED, numRuns: 100 },
    );
  });

  it('rejects any URL with embedded userinfo or non-https scheme by default', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^[a-zA-Z0-9]{1,12}$/),
        fc.stringMatching(/^[a-zA-Z0-9]{1,12}$/),
        fc.constantFrom('http:', 'ftp:', 'file:'),
        async (user, pass, scheme) => {
          await expect(
            assertSafeExternalUrl(
              `https://${user}:${pass}@agent.example.com/v1`,
              {
                dnsLookup: async () => [
                  { address: '93.184.216.34', family: 4 },
                ],
              },
            ),
          ).rejects.toThrow(/credentials/i);

          await expect(
            assertSafeExternalUrl(`${scheme}//agent.example.com/v1`, {
              dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
            }),
          ).rejects.toThrow(/https/i);
        },
      ),
      { seed: SEED, numRuns: 50 },
    );
  });

  it('never leaks configured secrets or bearer tokens through sanitizeErrorForLog', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Za-z0-9._-]{8,32}$/),
        fc.stringMatching(/^[A-Za-z0-9._~+/-]{12,32}$/),
        (secret, bearer) => {
          const msg = `Upstream failed with Bearer ${bearer} and key=${secret}`;
          const out = sanitizeErrorForLog(new Error(msg), [secret]);
          expect(out).not.toContain(secret);
          expect(out).not.toContain(bearer);
        },
      ),
      { seed: SEED, numRuns: 100 },
    );
  });
});
