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

import { assertSafeA2AUrl, createSafeFetch, isBlockedIpAddress } from './ssrf';

describe('assertSafeA2AUrl', () => {
  const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];

  it('allows public HTTPS URLs resolving to public IPs', async () => {
    const parsed = await assertSafeA2AUrl('https://agent.example.com/a2a', {
      dnsLookup: publicDns,
    });
    expect(parsed.href).toBe('https://agent.example.com/a2a');
  });

  it('rejects plain HTTP and non-HTTP schemes by default', async () => {
    await expect(
      assertSafeA2AUrl('http://agent.example.com/a2a', {
        dnsLookup: publicDns,
      }),
    ).rejects.toThrow(/https/i);
    await expect(assertSafeA2AUrl('file:///etc/passwd')).rejects.toThrow(
      /https/i,
    );
    await expect(assertSafeA2AUrl('ftp://agent.example.com')).rejects.toThrow(
      /https/i,
    );
  });

  it('allows HTTP only when allowHttp is true', async () => {
    const parsed = await assertSafeA2AUrl('http://agent.example.com/a2a', {
      allowHttp: true,
      dnsLookup: publicDns,
    });
    expect(parsed.protocol).toBe('http:');
  });

  it('rejects embedded credentials in URL', async () => {
    await expect(
      assertSafeA2AUrl('https://user:secret@agent.example.com/a2a', {
        dnsLookup: publicDns,
      }),
    ).rejects.toThrow(/credentials/i);
  });

  it('blocks localhost and internal/metadata hostnames', async () => {
    for (const url of [
      'https://localhost/a2a',
      'https://sub.localhost/a2a',
      'https://service.local/a2a',
      'https://metadata.google.internal/computeMetadata/v1/',
    ]) {
      await expect(
        assertSafeA2AUrl(url, { dnsLookup: publicDns }),
      ).rejects.toThrow(/blocked/i);
    }
  });

  it('blocks private, loopback, link-local, and metadata literal IPs', async () => {
    for (const ip of [
      '127.0.0.1',
      '10.0.0.5',
      '172.16.10.2',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '::1',
      'fc00::1',
      'fe80::1',
      '::ffff:169.254.169.254',
      '::ffff:127.0.0.1',
    ]) {
      expect(isBlockedIpAddress(ip)).toBe(true);
      const host = ip.includes(':') ? `[${ip}]` : ip;
      await expect(assertSafeA2AUrl(`https://${host}/a2a`)).rejects.toThrow(
        /blocked/i,
      );
    }
  });

  it('blocks hostnames whose DNS resolves to private or metadata IPs', async () => {
    await expect(
      assertSafeA2AUrl('https://rebind.example.com/a2a', {
        dnsLookup: async () => [{ address: '169.254.169.254', family: 4 }],
      }),
    ).rejects.toThrow(/blocked network address/i);
  });
});

describe('createSafeFetch', () => {
  const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];

  it('blocks redirects to private metadata endpoints', async () => {
    const baseFetch: typeof fetch = jest.fn(async () => {
      return new Response(null, {
        status: 302,
        headers: { location: 'http://169.254.169.254/latest/meta-data/' },
      });
    });

    const safeFetch = createSafeFetch(baseFetch, {
      dnsLookup: publicDns,
      authHeaders: { Authorization: 'Bearer top-secret' },
    });

    await expect(
      safeFetch('https://agent.example.com/.well-known/agent-card.json'),
    ).rejects.toThrow(/https|blocked/i);
    expect(baseFetch).toHaveBeenCalledTimes(1);
  });

  it('strips auth headers when redirected across origins', async () => {
    const seenHeaders: Headers[] = [];
    const baseFetch: typeof fetch = jest.fn(async (url, init) => {
      seenHeaders.push(new Headers(init?.headers));
      if (String(url).startsWith('https://agent-a.example.com')) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://agent-b.example.com/card.json' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const safeFetch = createSafeFetch(baseFetch, {
      dnsLookup: publicDns,
      authHeaders: { Authorization: 'Bearer top-secret' },
    });

    const res = await safeFetch('https://agent-a.example.com/card.json');
    expect(res.status).toBe(200);
    expect(seenHeaders[0].get('authorization')).toBe('Bearer top-secret');
    expect(seenHeaders[1].get('authorization')).toBeNull();
  });
});
