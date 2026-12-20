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

import http from 'node:http';
import {
  coreServices,
  createBackendPlugin,
  createServiceFactory,
} from '@backstage/backend-plugin-api';
import { authServiceFactory } from '@backstage/backend-defaults/auth';
import { httpAuthServiceFactory } from '@backstage/backend-defaults/httpAuth';
import { mockServices, startTestBackend } from '@backstage/backend-test-utils';
import authPlugin from '@backstage/plugin-auth-backend';
import { catalogServiceRef } from '@backstage/plugin-catalog-node';
import express from 'express';
import { exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import { authModuleKeycloakBearerProvider } from './module';

describe('authModuleKeycloakBearerProvider', () => {
  let jwksServer: http.Server;
  let jwksPort: number;
  let privateKey: KeyLike;
  let wrongPrivateKey: KeyLike;

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256');
    privateKey = pair.privateKey;
    const publicJwk = await exportJWK(pair.publicKey);
    publicJwk.kid = 'test-key-1';
    publicJwk.use = 'sig';
    publicJwk.alg = 'RS256';

    const otherPair = await generateKeyPair('RS256');
    wrongPrivateKey = otherPair.privateKey;

    jwksServer = http.createServer((req, res) => {
      if (req.url === '/realms/demo/protocol/openid-connect/certs') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ keys: [publicJwk] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>(resolve => {
      jwksServer.listen(0, '127.0.0.1', () => {
        const addr = jwksServer.address();
        jwksPort = typeof addr === 'object' && addr ? addr.port : 0;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>(resolve => jwksServer.close(() => resolve()));
  });

  it('exchanges a valid Keycloak Bearer JWT for a Backstage user token and rejects wrong audience, issuer, or signature', async () => {
    const issuer = `http://127.0.0.1:${jwksPort}/realms/demo`;
    const audience = 'orchestrator';

    const probePlugin = createBackendPlugin({
      pluginId: 'whoami-probe',
      register(env) {
        env.registerInit({
          deps: {
            httpRouter: coreServices.httpRouter,
            httpAuth: coreServices.httpAuth,
            auth: coreServices.auth,
          },
          async init({ httpRouter, httpAuth, auth }) {
            const router = express.Router();
            router.get('/me', async (req, res) => {
              const creds = await httpAuth.credentials(req, {
                allow: ['user'],
              });
              res.json({
                isUser: auth.isPrincipal(creds, 'user'),
                principal: creds.principal,
              });
            });
            httpRouter.use(router);
          },
        });
      },
    });

    const aliceEntity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'User',
      metadata: { name: 'alice', namespace: 'default' },
      spec: { profile: { email: 'alice@example.com' } },
    };

    const mockCatalogFactory = createServiceFactory({
      service: catalogServiceRef,
      deps: {},
      factory: () =>
        ({
          getEntityByRef: async (ref: unknown) => {
            if (typeof ref === 'string') {
              return ref.toLowerCase() === 'user:default/alice'
                ? aliceEntity
                : undefined;
            }
            if (ref && typeof ref === 'object') {
              const name = (ref as { name?: string }).name;
              return name === 'alice' ? aliceEntity : undefined;
            }
            return undefined;
          },
          queryEntities: async () => ({
            items: [aliceEntity],
            totalItems: 1,
            pageInfo: {},
          }),
          getEntities: async () => ({
            items: [aliceEntity],
          }),
          getEntitiesByRefs: async () => ({
            items: [aliceEntity],
          }),
        } as any),
    });

    const { server } = await startTestBackend({
      features: [
        mockServices.rootConfig.factory({
          data: {
            app: { baseUrl: 'http://localhost:3000' },
            backend: { baseUrl: 'http://localhost:7007' },
            auth: {
              providers: {
                'keycloak-bearer': {
                  issuer,
                  audience,
                  authorizedParties: ['orchestrator'],
                  signIn: {
                    resolvers: [
                      {
                        resolver: 'preferredUsernameMatchingUserEntityName',
                      },
                    ],
                  },
                },
              },
            },
          },
        }),
        mockCatalogFactory,
        authServiceFactory,
        httpAuthServiceFactory,
        authPlugin,
        authModuleKeycloakBearerProvider,
        probePlugin,
      ],
    });

    try {
      const baseUrl = `http://127.0.0.1:${server.port()}`;

      // 1. Missing Authorization header -> 401.
      const missingRes = await fetch(
        `${baseUrl}/api/auth/keycloak-bearer/refresh`,
      );
      expect(missingRes.status).toBe(401);

      // 2. Wrong audience -> 401.
      const wrongAudJwt = await new SignJWT({
        sub: 'kc-alice',
        email: 'alice@example.com',
        preferred_username: 'alice',
        azp: 'orchestrator',
        typ: 'Bearer',
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1' })
        .setIssuer(issuer)
        .setAudience('some-other-client')
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);

      const wrongAudRes = await fetch(
        `${baseUrl}/api/auth/keycloak-bearer/refresh`,
        {
          headers: { Authorization: `Bearer ${wrongAudJwt}` },
        },
      );
      expect(wrongAudRes.status).toBe(401);

      // 2b. Correct audience, but azp is the browser login client (not in authorizedParties) -> 401.
      const wrongAzpJwt = await new SignJWT({
        sub: 'kc-alice',
        email: 'alice@example.com',
        preferred_username: 'alice',
        azp: 'backstage-login',
        typ: 'Bearer',
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1' })
        .setIssuer(issuer)
        .setAudience(audience)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);

      const wrongAzpRes = await fetch(
        `${baseUrl}/api/auth/keycloak-bearer/refresh`,
        {
          headers: { Authorization: `Bearer ${wrongAzpJwt}` },
        },
      );
      expect(wrongAzpRes.status).toBe(401);

      // 2c. Wrong issuer -> 401.
      const wrongIssJwt = await new SignJWT({
        sub: 'kc-alice',
        email: 'alice@example.com',
        preferred_username: 'alice',
        azp: 'orchestrator',
        typ: 'Bearer',
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1' })
        .setIssuer('http://evil.example/realms/demo')
        .setAudience(audience)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);

      const wrongIssRes = await fetch(
        `${baseUrl}/api/auth/keycloak-bearer/refresh`,
        {
          headers: { Authorization: `Bearer ${wrongIssJwt}` },
        },
      );
      expect(wrongIssRes.status).toBe(401);

      // 2d. Expired token -> 401.
      const expiredJwt = await new SignJWT({
        sub: 'kc-alice',
        email: 'alice@example.com',
        preferred_username: 'alice',
        azp: 'orchestrator',
        typ: 'Bearer',
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1' })
        .setIssuer(issuer)
        .setAudience(audience)
        .setIssuedAt(Math.floor(Date.now() / 1000) - 600)
        .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
        .sign(privateKey);

      const expiredRes = await fetch(
        `${baseUrl}/api/auth/keycloak-bearer/refresh`,
        {
          headers: { Authorization: `Bearer ${expiredJwt}` },
        },
      );
      expect(expiredRes.status).toBe(401);

      // 3. Wrong signing key -> 401.
      const badSigJwt = await new SignJWT({
        sub: 'kc-alice',
        email: 'alice@example.com',
        azp: 'orchestrator',
        typ: 'Bearer',
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1' })
        .setIssuer(issuer)
        .setAudience(audience)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(wrongPrivateKey);

      const badSigRes = await fetch(
        `${baseUrl}/api/auth/keycloak-bearer/refresh`,
        {
          headers: { Authorization: `Bearer ${badSigJwt}` },
        },
      );
      expect(badSigRes.status).toBe(401);

      // 4. Valid JWT -> 200 with Backstage user token accepted by httpAuth as user principal.
      const validJwt = await new SignJWT({
        sub: 'kc-alice',
        email: 'alice@example.com',
        preferred_username: 'alice',
        azp: 'orchestrator',
        typ: 'Bearer',
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1' })
        .setIssuer(issuer)
        .setAudience(audience)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);

      const okRes = await fetch(`${baseUrl}/api/auth/keycloak-bearer/refresh`, {
        headers: { Authorization: `Bearer ${validJwt}` },
      });
      if (okRes.status !== 200) {
        throw new Error(`Unexpected ${okRes.status}: ${await okRes.text()}`);
      }
      expect(okRes.status).toBe(200);
      const okBody = (await okRes.json()) as {
        backstageIdentity: {
          token: string;
          expiresInSeconds: number;
          identity: { type: string; userEntityRef: string };
        };
      };
      expect(okBody.backstageIdentity.identity.type).toBe('user');
      expect(okBody.backstageIdentity.identity.userEntityRef).toBe(
        'user:default/alice',
      );
      expect(okBody.backstageIdentity.expiresInSeconds).toBeGreaterThanOrEqual(
        3590,
      );
      expect(okBody.backstageIdentity.expiresInSeconds).toBeLessThanOrEqual(
        3600,
      );

      // 5. Returned Backstage token carries signed `delegated: true`, omits `scope` when absent, and authenticates as a real user principal.
      const [, payloadPart] = okBody.backstageIdentity.token.split('.');
      const decodedPayload = JSON.parse(
        Buffer.from(payloadPart, 'base64url').toString('utf8'),
      ) as { sub?: string; delegated?: boolean; scope?: string };
      expect(decodedPayload.sub).toBe('user:default/alice');
      expect(decodedPayload.delegated).toBe(true);
      expect(decodedPayload.scope).toBeUndefined();

      // 5b. Valid JWT with Keycloak `scope` claim -> Backstage token copies normalized `scope` alongside `delegated: true`.
      const scopedJwt = await new SignJWT({
        sub: 'kc-alice',
        email: 'alice@example.com',
        preferred_username: 'alice',
        azp: 'orchestrator',
        typ: 'Bearer',
        scope:
          'openid backstage-actions:read  backstage-actions:write backstage-actions:read',
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1' })
        .setIssuer(issuer)
        .setAudience(audience)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);

      const scopedRes = await fetch(
        `${baseUrl}/api/auth/keycloak-bearer/refresh`,
        {
          headers: { Authorization: `Bearer ${scopedJwt}` },
        },
      );
      expect(scopedRes.status).toBe(200);
      const scopedBody = (await scopedRes.json()) as {
        backstageIdentity: { token: string };
      };
      const [, scopedPayloadPart] =
        scopedBody.backstageIdentity.token.split('.');
      const decodedScopedPayload = JSON.parse(
        Buffer.from(scopedPayloadPart, 'base64url').toString('utf8'),
      ) as { sub?: string; delegated?: boolean; scope?: string };
      expect(decodedScopedPayload.sub).toBe('user:default/alice');
      expect(decodedScopedPayload.delegated).toBe(true);
      expect(decodedScopedPayload.scope).toBe(
        'openid backstage-actions:read backstage-actions:write',
      );

      const probeRes = await fetch(`${baseUrl}/api/whoami-probe/me`, {
        headers: {
          Authorization: `Bearer ${okBody.backstageIdentity.token}`,
        },
      });
      expect(probeRes.status).toBe(200);
      const probeBody = await probeRes.json();
      expect(probeBody).toEqual({
        isUser: true,
        principal: {
          type: 'user',
          userEntityRef: 'user:default/alice',
        },
      });
    } finally {
      await server.stop();
    }
  });
});
