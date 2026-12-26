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

import {
  assertSafeExternalUrl,
  createSafeExternalFetch,
  isBlockedIpAddress,
  sanitizeErrorForLog,
  urlForLog,
} from './safeExternalUrl';

describe('safeExternalUrl', () => {
  const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];

  it('allows public HTTPS URLs and blocks plain HTTP by default', async () => {
    const parsed = await assertSafeExternalUrl('https://agent.example.com/v1', {
      dnsLookup: publicDns,
    });
    expect(parsed.href).toBe('https://agent.example.com/v1');

    await expect(
      assertSafeExternalUrl('http://agent.example.com/v1', {
        dnsLookup: publicDns,
      }),
    ).rejects.toThrow(/https/i);
  });

  it('blocks private, loopback, link-local, metadata, and IPv4-mapped IPv6 addresses', async () => {
    for (const ip of [
      '127.0.0.1',
      '10.0.0.1',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '::1',
      'fc00::1',
      'fe80::1',
      '::ffff:169.254.169.254',
    ]) {
      expect(isBlockedIpAddress(ip)).toBe(true);
      const host = ip.includes(':') ? `[${ip}]` : ip;
      await expect(assertSafeExternalUrl(`https://${host}/`)).rejects.toThrow(
        /blocked/i,
      );
    }
  });

  it('blocks DNS rebinding to metadata IP and redirects to internal addresses', async () => {
    await expect(
      assertSafeExternalUrl('https://rebind.example.com/', {
        dnsLookup: async () => [{ address: '169.254.169.254', family: 4 }],
      }),
    ).rejects.toThrow(/blocked network address/i);

    const baseFetch: typeof fetch = jest.fn(async () => {
      return new Response(null, {
        status: 302,
        headers: { location: 'http://169.254.169.254/latest/meta-data/' },
      });
    });

    const safeFetch = createSafeExternalFetch(baseFetch, {
      dnsLookup: publicDns,
      authHeaders: { Authorization: 'Bearer secret-token' },
    });

    await expect(safeFetch('https://agent.example.com/')).rejects.toThrow(
      /https|blocked/i,
    );
  });

  it('sends authHeaders on redirects within the origin, and not to another origin', async () => {
    const locations: Record<string, string> = {
      'https://agent.example.com/v1': '/v2',
      'https://agent.example.com/v2': 'https://other.example.com/v3',
    };
    const requests: Array<[string, string | null]> = [];
    const baseFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      requests.push([url, new Headers(init?.headers).get('authorization')]);
      return locations[url]
        ? new Response(null, {
            status: 302,
            headers: { location: locations[url] },
          })
        : new Response('ok');
    };
    const safeFetch = createSafeExternalFetch(baseFetch, {
      dnsLookup: publicDns,
      authHeaders: { Authorization: 'Bearer secret-token' },
    });

    const response = await safeFetch('https://agent.example.com/v1');

    expect(await response.text()).toBe('ok');
    expect(requests).toEqual([
      ['https://agent.example.com/v1', 'Bearer secret-token'],
      ['https://agent.example.com/v2', 'Bearer secret-token'],
      ['https://other.example.com/v3', null],
    ]);
  });

  it('strips credentials/query from urlForLog and redacts secrets from errors', () => {
    expect(urlForLog('https://user:pass@agent.example.com/path?key=1#h')).toBe(
      'https://agent.example.com/path',
    );
    expect(urlForLog('not-a-url')).toBe('invalid URL');

    const redacted = sanitizeErrorForLog(
      new Error('Failed with Bearer tok_123 and key my-secret-key'),
      ['my-secret-key'],
    );
    expect(redacted).not.toContain('tok_123');
    expect(redacted).not.toContain('my-secret-key');
    expect(redacted).toContain('Bearer [REDACTED]');
    expect(redacted).toContain('[REDACTED]');
  });
});
