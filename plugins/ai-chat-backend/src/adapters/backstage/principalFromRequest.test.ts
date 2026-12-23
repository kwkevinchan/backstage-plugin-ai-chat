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

import { mockCredentials, mockServices } from '@backstage/backend-test-utils';
import type { Request } from 'express';
import {
  guestUserRefFromConfig,
  principalFromRequest,
} from './principalFromRequest';

const request = (authorization?: string) =>
  ({ headers: authorization ? { authorization } : {} } as unknown as Request);

describe('principalFromRequest', () => {
  const services = {
    httpAuth: mockServices.httpAuth(),
    userInfo: mockServices.userInfo(),
    auth: mockServices.auth(),
  };

  it('reads the user, the groups they own through, and when the token ends', async () => {
    const principal = await principalFromRequest(
      request(mockCredentials.user.header('user:default/jane')),
      services,
    );
    expect(principal).toMatchObject({
      userRef: 'user:default/jane',
      ownershipRefs: expect.arrayContaining(['user:default/jane']),
    });
    expect(principal.credentials).toBeDefined();
    expect(Date.parse(principal.credentialsExpireAt!)).toBeGreaterThan(
      Date.now(),
    );
  });

  it('leaves the expiry out when the token cannot tell it', async () => {
    const principal = await principalFromRequest(
      request(mockCredentials.user.header('user:default/jane')),
      {
        ...services,
        auth: mockServices.auth.mock({
          getLimitedUserToken: jest.fn().mockRejectedValue(new Error('no')),
        }),
      },
    );
    expect(principal.userRef).toBe('user:default/jane');
    expect('credentialsExpireAt' in principal).toBe(false);
  });

  it('refuses a service', async () => {
    await expect(
      principalFromRequest(request(mockCredentials.service.header()), services),
    ).rejects.toThrow();
  });

  it('marks principal.delegated when the verified Backstage user JWT carries delegated: true', async () => {
    const jwt = [
      Buffer.from(
        JSON.stringify({ typ: 'vnd.backstage.user', alg: 'ES256' }),
      ).toString('base64url'),
      Buffer.from(
        JSON.stringify({ sub: 'user:default/jane', delegated: true }),
      ).toString('base64url'),
      'sig',
    ].join('.');
    const principal = await principalFromRequest(request(`Bearer ${jwt}`), {
      ...services,
      httpAuth: mockServices.httpAuth.mock({
        credentials: jest
          .fn()
          .mockResolvedValue(mockCredentials.user('user:default/jane')),
      }),
    });
    expect(principal.delegated).toBe(true);
  });

  it('marks principal.delegated for vnd.backstage.limited-user tokens so uip downgrade cannot bypass approval checks', async () => {
    const limitedJwt = [
      Buffer.from(
        JSON.stringify({ typ: 'vnd.backstage.limited-user', alg: 'ES256' }),
      ).toString('base64url'),
      Buffer.from(JSON.stringify({ sub: 'user:default/jane' })).toString(
        'base64url',
      ),
      'sig',
    ].join('.');
    const principal = await principalFromRequest(
      request(`Bearer ${limitedJwt}`),
      {
        ...services,
        httpAuth: mockServices.httpAuth.mock({
          credentials: jest
            .fn()
            .mockResolvedValue(mockCredentials.user('user:default/jane')),
        }),
      },
    );
    expect(principal.delegated).toBe(true);
  });

  it('does not mark principal.delegated for a normal interactive Backstage user JWT with ent', async () => {
    const normalJwt = [
      Buffer.from(
        JSON.stringify({ typ: 'vnd.backstage.user', alg: 'ES256' }),
      ).toString('base64url'),
      Buffer.from(
        JSON.stringify({
          sub: 'user:default/jane',
          ent: ['user:default/jane'],
        }),
      ).toString('base64url'),
      'sig',
    ].join('.');
    const principal = await principalFromRequest(
      request(`Bearer ${normalJwt}`),
      {
        ...services,
        httpAuth: mockServices.httpAuth.mock({
          credentials: jest
            .fn()
            .mockResolvedValue(mockCredentials.user('user:default/jane')),
        }),
      },
      { requireOwnershipClaim: true },
    );
    expect(principal.delegated).toBeUndefined();
  });

  it('marks principal.delegated when credentials.principal carries an OBO actor', async () => {
    const oboCreds = {
      $$type: '@backstage/BackstageCredentials' as const,
      principal: {
        type: 'user' as const,
        userEntityRef: 'user:default/jane',
        actor: { type: 'service' as const, subject: 'plugin:other' },
      },
    };
    const normalJwt = [
      Buffer.from(
        JSON.stringify({ typ: 'vnd.backstage.user', alg: 'ES256' }),
      ).toString('base64url'),
      Buffer.from(
        JSON.stringify({
          sub: 'user:default/jane',
          ent: ['user:default/jane'],
        }),
      ).toString('base64url'),
      'sig',
    ].join('.');
    const principal = await principalFromRequest(
      request(`Bearer ${normalJwt}`),
      {
        ...services,
        httpAuth: mockServices.httpAuth.mock({
          credentials: jest.fn().mockResolvedValue(oboCreds),
        }),
      },
    );
    expect(principal.delegated).toBe(true);
  });

  it('marks principal.delegated for vnd.backstage.plugin tokens and tokens carrying an obo claim', async () => {
    const pluginJwt = [
      Buffer.from(
        JSON.stringify({ typ: 'vnd.backstage.plugin', alg: 'ES256' }),
      ).toString('base64url'),
      Buffer.from(JSON.stringify({ sub: 'user:default/jane' })).toString(
        'base64url',
      ),
      'sig',
    ].join('.');
    const oboClaimJwt = [
      Buffer.from(
        JSON.stringify({ typ: 'vnd.backstage.user', alg: 'ES256' }),
      ).toString('base64url'),
      Buffer.from(
        JSON.stringify({
          sub: 'user:default/jane',
          ent: ['user:default/jane'],
          obo: { sub: 'plugin:other' },
        }),
      ).toString('base64url'),
      'sig',
    ].join('.');
    const mockedHttpAuth = mockServices.httpAuth.mock({
      credentials: jest
        .fn()
        .mockResolvedValue(mockCredentials.user('user:default/jane')),
    });
    expect(
      (
        await principalFromRequest(request(`Bearer ${pluginJwt}`), {
          ...services,
          httpAuth: mockedHttpAuth,
        })
      ).delegated,
    ).toBe(true);
    expect(
      (
        await principalFromRequest(request(`Bearer ${oboClaimJwt}`), {
          ...services,
          httpAuth: mockedHttpAuth,
        })
      ).delegated,
    ).toBe(true);
  });

  it('marks principal.delegated for unexpected JWT typ and missing ent claim when requireOwnershipClaim is true', async () => {
    const unknownTypJwt = [
      Buffer.from(
        JSON.stringify({ typ: 'vnd.backstage.custom', alg: 'ES256' }),
      ).toString('base64url'),
      Buffer.from(JSON.stringify({ sub: 'user:default/jane' })).toString(
        'base64url',
      ),
      'sig',
    ].join('.');
    const missingEntJwt = [
      Buffer.from(
        JSON.stringify({ typ: 'vnd.backstage.user', alg: 'ES256' }),
      ).toString('base64url'),
      Buffer.from(JSON.stringify({ sub: 'user:default/jane' })).toString(
        'base64url',
      ),
      'sig',
    ].join('.');
    const mockedHttpAuth = mockServices.httpAuth.mock({
      credentials: jest
        .fn()
        .mockResolvedValue(mockCredentials.user('user:default/jane')),
    });
    expect(
      (
        await principalFromRequest(request(`Bearer ${unknownTypJwt}`), {
          ...services,
          httpAuth: mockedHttpAuth,
        })
      ).delegated,
    ).toBe(true);
    expect(
      (
        await principalFromRequest(
          request(`Bearer ${missingEntJwt}`),
          { ...services, httpAuth: mockedHttpAuth },
          { requireOwnershipClaim: true },
        )
      ).delegated,
    ).toBe(true);
    expect(
      (
        await principalFromRequest(
          request(`Bearer ${missingEntJwt}`),
          { ...services, httpAuth: mockedHttpAuth },
          { requireOwnershipClaim: false },
        )
      ).delegated,
    ).toBeUndefined();
    expect(
      (
        await principalFromRequest(request(`Bearer ${missingEntJwt}`), {
          ...services,
          httpAuth: mockedHttpAuth,
        })
      ).delegated,
    ).toBeUndefined();
  });

  it('marks the guest user when guestUserRef matches, and nobody when it is omitted', async () => {
    const guestHeader = mockCredentials.user.header('user:default/guest');
    const guest = await principalFromRequest(request(guestHeader), services, {
      guestUserRef: 'user:default/guest',
    });
    expect(guest.guest).toBe(true);
    const jane = await principalFromRequest(
      request(mockCredentials.user.header('user:default/jane')),
      services,
      { guestUserRef: 'user:default/guest' },
    );
    expect(jane.guest).toBeUndefined();
    const nobody = await principalFromRequest(request(guestHeader), services);
    expect(nobody.guest).toBeUndefined();
  });
});

describe('guestUserRefFromConfig', () => {
  it('is undefined when auth.providers.guest is not configured', () => {
    expect(
      guestUserRefFromConfig(mockServices.rootConfig({ data: {} })),
    ).toBeUndefined();
    expect(
      guestUserRefFromConfig(
        mockServices.rootConfig({ data: { auth: { providers: {} } } }),
      ),
    ).toBeUndefined();
  });

  it('uses user:development/guest when the provider is set without a ref', () => {
    expect(
      guestUserRefFromConfig(
        mockServices.rootConfig({
          data: { auth: { providers: { guest: {} } } },
        }),
      ),
    ).toBe('user:development/guest');
  });

  it('completes a short ref the same way login does', () => {
    const configOf = (userEntityRef: string) =>
      mockServices.rootConfig({
        data: { auth: { providers: { guest: { userEntityRef } } } },
      });
    expect(guestUserRefFromConfig(configOf('user:guest'))).toBe(
      'user:default/guest',
    );
    expect(guestUserRefFromConfig(configOf('guest'))).toBe(
      'user:default/guest',
    );
    expect(guestUserRefFromConfig(configOf('user:development/guest'))).toBe(
      'user:development/guest',
    );
  });
});
