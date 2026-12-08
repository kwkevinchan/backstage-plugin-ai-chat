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
  ASYNC_TASK_GRANT_MAX_TTL_SECONDS,
  asyncTaskGrantFingerprint,
  mintAsyncTaskGrant,
  verifyAsyncTaskGrant,
  type AsyncTaskGrantClaims,
} from './asyncTaskGrant';

const SECRET = 'test-secret-that-is-at-least-32-chars';
const BIND = { audience: 'temporal', action: 'temporal:start-workflow' };

function claims(
  overrides: Partial<AsyncTaskGrantClaims> = {},
): AsyncTaskGrantClaims {
  return {
    jti: 'grant-1',
    taskId: 'wf-1',
    requestedBy: 'user:default/jane',
    approvedBy: 'user:default/jane',
    action: 'temporal:start-workflow',
    audience: 'temporal',
    issuedAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2026-01-01T00:05:00.000Z',
    correlationId: 'call-1',
    ...overrides,
  };
}

describe('async task grant', () => {
  it('verifies a grant and refuses a tampered payload or signature', async () => {
    const token = await mintAsyncTaskGrant({
      secret: SECRET,
      claims: claims(),
    });
    const now = new Date('2026-01-01T00:01:00.000Z');
    expect(
      await verifyAsyncTaskGrant({
        secret: SECRET,
        token,
        now,
        binding: { ...BIND, taskId: 'wf-1' },
      }),
    ).toMatchObject({ ok: true, claims: claims() });

    const [version, payload, signature] = token.split('.');
    const flipped = `${payload.slice(0, -1)}${
      payload.endsWith('A') ? 'B' : 'A'
    }`;
    expect(
      await verifyAsyncTaskGrant({
        secret: SECRET,
        token: `${version}.${flipped}.${signature}`,
        now,
        binding: BIND,
      }),
    ).toEqual({ ok: false, reason: 'signature' });
    expect(
      await verifyAsyncTaskGrant({
        secret: SECRET,
        token: `${version}.${payload}.${signature.slice(0, -1)}A`,
        now,
        binding: BIND,
      }),
    ).toEqual({ ok: false, reason: 'signature' });
    expect(
      await verifyAsyncTaskGrant({
        secret: 'another-secret-that-is-at-least-32',
        token,
        now,
        binding: BIND,
      }),
    ).toEqual({ ok: false, reason: 'signature' });
  });

  it('refuses an expired grant after the signature checks out', async () => {
    const token = await mintAsyncTaskGrant({
      secret: SECRET,
      claims: claims(),
    });
    expect(
      await verifyAsyncTaskGrant({
        secret: SECRET,
        token,
        now: new Date('2026-01-01T00:05:00.000Z'),
        binding: BIND,
      }),
    ).toEqual({ ok: false, reason: 'expired' });
  });

  it('reports a bad signature before the expiry', async () => {
    const token = await mintAsyncTaskGrant({
      secret: SECRET,
      claims: claims(),
    });
    const [version, payload, signature] = token.split('.');
    expect(
      await verifyAsyncTaskGrant({
        secret: SECRET,
        token: `${version}.${payload}.${signature.slice(0, -1)}A`,
        now: new Date('2026-02-01T00:00:00.000Z'),
        binding: BIND,
      }),
    ).toEqual({ ok: false, reason: 'signature' });
  });

  it('refuses a grant bound to another task, person or action', async () => {
    const token = await mintAsyncTaskGrant({
      secret: SECRET,
      claims: claims(),
    });
    const now = new Date('2026-01-01T00:01:00.000Z');
    expect(
      await verifyAsyncTaskGrant({
        secret: SECRET,
        token,
        now,
        binding: { ...BIND, taskId: 'wf-2' },
      }),
    ).toEqual({ ok: false, reason: 'binding' });
    expect(
      await verifyAsyncTaskGrant({
        secret: SECRET,
        token,
        now,
        binding: { ...BIND, approvedBy: 'user:default/mallory' },
      }),
    ).toEqual({ ok: false, reason: 'binding' });
    expect(
      await verifyAsyncTaskGrant({
        secret: SECRET,
        token,
        now,
        binding: { ...BIND, action: 'temporal:get-workflow' },
      }),
    ).toEqual({ ok: false, reason: 'binding' });
  });

  it('refuses a grant for another audience or action, and a call without a binding', async () => {
    const token = await mintAsyncTaskGrant({
      secret: SECRET,
      claims: claims(),
    });
    const now = new Date('2026-01-01T00:01:00.000Z');
    const verify = (binding: unknown) =>
      verifyAsyncTaskGrant({
        secret: SECRET,
        token,
        now,
        binding: binding as typeof BIND,
      });
    expect(await verify({ ...BIND, audience: 'worker-b' })).toEqual({
      ok: false,
      reason: 'binding',
    });
    expect(
      await verify({ ...BIND, action: 'temporal:signal-workflow' }),
    ).toEqual({ ok: false, reason: 'binding' });
    // A caller without types may leave the binding out or leave a field out.
    for (const missing of [
      undefined,
      null,
      {},
      { audience: 'temporal' },
      { action: 'temporal:start-workflow' },
      { audience: '', action: '' },
    ]) {
      expect(await verify(missing)).toEqual({ ok: false, reason: 'binding' });
    }
    expect(await verify(BIND)).toMatchObject({ ok: true });
  });

  it('refuses a grant that starts in the future or lives longer than five minutes', async () => {
    const secret = SECRET;
    const early = await mintAsyncTaskGrant({
      secret,
      claims: claims({
        issuedAt: '2026-01-01T01:00:00.000Z',
        expiresAt: '2026-01-01T01:05:00.000Z',
      }),
    });
    expect(
      await verifyAsyncTaskGrant({
        secret,
        token: early,
        now: new Date('2026-01-01T00:00:00.000Z'),
        binding: BIND,
      }),
    ).toEqual({ ok: false, reason: 'malformed' });
    // A little clock difference between the chat and the worker is fine.
    expect(
      await verifyAsyncTaskGrant({
        secret,
        token: await mintAsyncTaskGrant({ secret, claims: claims() }),
        now: new Date('2025-12-31T23:59:30.000Z'),
        binding: BIND,
      }),
    ).toMatchObject({ ok: true });
  });

  it('refuses a signed grant whose life is longer than the longest one', async () => {
    // The minter refuses such a grant, so sign one by hand.
    const long = claims({ expiresAt: '2026-01-01T00:10:00.000Z' });
    const payload = new TextEncoder().encode(
      `{${[
        'action',
        'approvedBy',
        'audience',
        'correlationId',
        'expiresAt',
        'issuedAt',
        'jti',
        'requestedBy',
        'taskId',
      ]
        .map(
          key =>
            `${JSON.stringify(key)}:${JSON.stringify(
              long[key as keyof typeof long],
            )}`,
        )
        .join(',')}}`,
    );
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(SECRET),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const signature = new Uint8Array(
      await crypto.subtle.sign('HMAC', key, payload),
    );
    const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
    expect(
      await verifyAsyncTaskGrant({
        secret: SECRET,
        token: `v1.${b64(payload)}.${b64(signature)}`,
        now: new Date('2026-01-01T00:01:00.000Z'),
        binding: BIND,
      }),
    ).toEqual({ ok: false, reason: 'malformed' });
  });

  it('refuses a life longer than five minutes and a short secret', async () => {
    await expect(
      mintAsyncTaskGrant({
        secret: SECRET,
        claims: claims({ expiresAt: '2026-01-01T00:05:01.000Z' }),
      }),
    ).rejects.toThrow(String(ASYNC_TASK_GRANT_MAX_TTL_SECONDS));
    await expect(
      mintAsyncTaskGrant({ secret: 'too-short', claims: claims() }),
    ).rejects.toThrow(/32/);
    expect(
      await verifyAsyncTaskGrant({
        secret: SECRET,
        token: 'not-a-grant',
        now: new Date(),
        binding: BIND,
      }),
    ).toEqual({ ok: false, reason: 'malformed' });
  });

  it('fingerprints the grant without revealing it', async () => {
    const token = await mintAsyncTaskGrant({
      secret: SECRET,
      claims: claims(),
    });
    const fingerprint = await asyncTaskGrantFingerprint(token);
    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(fingerprint).not.toContain(token);
    expect(await asyncTaskGrantFingerprint(token)).toBe(fingerprint);
  });
});
