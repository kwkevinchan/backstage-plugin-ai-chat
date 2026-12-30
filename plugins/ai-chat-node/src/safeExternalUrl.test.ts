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

  it('removes the credential headers of the request on another origin, and does not send a body there', async () => {
    const requests: Array<[string, Record<string, string>]> = [];
    const baseFetch: typeof fetch = async (input, init) => {
      requests.push([
        String(input),
        Object.fromEntries(new Headers(init?.headers)),
      ]);
      return String(input).startsWith('https://agent.example.com/')
        ? new Response(null, {
            status: 307,
            headers: { location: 'https://other.example.com/' },
          })
        : new Response('ok');
    };
    const safeFetch = createSafeExternalFetch(baseFetch, {
      dnsLookup: publicDns,
    });
    const headers = {
      Authorization: 'Bearer user-token',
      Cookie: 'a=1',
      'Proxy-Authorization': 'Basic x',
      'X-API-Key': 'key',
      Accept: 'application/json',
    };

    await safeFetch('https://agent.example.com/', { headers });
    expect(requests[1]).toEqual([
      'https://other.example.com/',
      { accept: 'application/json' },
    ]);

    requests.length = 0;
    await expect(
      safeFetch('https://agent.example.com/', {
        method: 'POST',
        headers,
        body: 'client_secret=s',
      }),
    ).rejects.toThrow('redirected a request with a body to another origin');
    expect(requests.map(([url]) => url)).toEqual([
      'https://agent.example.com/',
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

  it('preserves method, body, headers, and signal when createSafeExternalFetch receives a Request', async () => {
    const controller = new AbortController();
    let capturedMethod: string | undefined;
    let capturedBody: string | undefined;
    let capturedContentType: string | null = null;
    let capturedSignal: AbortSignal | null | undefined;
    let capturedAuth: string | null = null;

    const baseFetch: typeof fetch = async (_input, init) => {
      capturedMethod = init?.method;
      capturedBody =
        init?.body !== undefined && init?.body !== null
          ? await new Response(init.body).text()
          : undefined;
      const h = new Headers(init?.headers);
      capturedContentType = h.get('content-type');
      capturedAuth = h.get('authorization');
      capturedSignal = init?.signal;
      return new Response('created', { status: 201 });
    };

    const safeFetch = createSafeExternalFetch(baseFetch, {
      dnsLookup: publicDns,
      authHeaders: { Authorization: 'Bearer tok' },
    });

    const request = new Request('https://agent.example.com/v1/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: 'deploy' }),
      signal: controller.signal,
    });
    const response = await safeFetch(request);
    expect(response.status).toBe(201);
    expect(capturedMethod).toBe('POST');
    expect(capturedBody).toBe('{"task":"deploy"}');
    expect(capturedContentType).toBe('application/json');
    expect(capturedAuth).toBe('Bearer tok');
    expect(capturedSignal).toBe(request.signal);
  });

  it('switches POST to GET and drops body and content headers on HTTP 303 See Other', async () => {
    const calls: Array<{
      url: string;
      method: string | undefined;
      body: unknown;
      contentType: string | null;
      contentLength: string | null;
    }> = [];

    const baseFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const h = new Headers(init?.headers);
      calls.push({
        url,
        method: init?.method,
        body: init?.body,
        contentType: h.get('content-type'),
        contentLength: h.get('content-length'),
      });
      if (url === 'https://agent.example.com/submit') {
        return new Response(null, {
          status: 303,
          headers: { location: '/result/42' },
        });
      }
      return new Response('done', { status: 200 });
    };

    const safeFetch = createSafeExternalFetch(baseFetch, {
      dnsLookup: publicDns,
    });

    const response = await safeFetch('https://agent.example.com/submit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': '15',
      },
      body: '{"hello":"303"}',
    });

    expect(await response.text()).toBe('done');
    expect(calls).toEqual([
      {
        url: 'https://agent.example.com/submit',
        method: 'POST',
        body: '{"hello":"303"}',
        contentType: 'application/json',
        contentLength: '15',
      },
      {
        url: 'https://agent.example.com/result/42',
        method: 'GET',
        body: undefined,
        contentType: null,
        contentLength: null,
      },
    ]);
  });
});
