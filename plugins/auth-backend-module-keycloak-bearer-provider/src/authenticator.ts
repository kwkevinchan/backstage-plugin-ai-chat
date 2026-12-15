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

import { AuthenticationError } from '@backstage/errors';
import { createProxyAuthenticator } from '@backstage/plugin-auth-node';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';

/**
 * Verified Keycloak JWT payload returned by {@link keycloakBearerAuthenticator}.
 *
 * @public
 */
export interface KeycloakBearerResult {
  claims: JWTPayload;
}

/**
 * Proxy authenticator that extracts a Bearer JWT from the `Authorization`
 * header and cryptographically verifies its signature (via Keycloak JWKS),
 * `issuer`, and `audience`.
 *
 * @public
 */
export const keycloakBearerAuthenticator = createProxyAuthenticator({
  defaultProfileTransform: async (result: KeycloakBearerResult) => {
    const { claims } = result;
    const email = typeof claims.email === 'string' ? claims.email : undefined;
    let displayName: string | undefined;
    if (typeof claims.name === 'string') {
      displayName = claims.name;
    } else if (typeof claims.preferred_username === 'string') {
      displayName = claims.preferred_username;
    }
    const picture =
      typeof claims.picture === 'string' ? claims.picture : undefined;

    return {
      profile: {
        ...(email ? { email } : {}),
        ...(displayName ? { displayName } : {}),
        ...(picture ? { picture } : {}),
      },
    };
  },

  initialize({ config }) {
    const issuer = config.getString('issuer').trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(issuer)) {
      throw new Error(
        'Invalid auth.providers.keycloak-bearer.issuer: must start with http:// or https://',
      );
    }

    const audience = config.getString('audience').trim();
    if (!audience) {
      throw new Error(
        'Invalid auth.providers.keycloak-bearer.audience: must be a non-empty client id',
      );
    }

    const authorizedParties = config
      .getStringArray('authorizedParties')
      .map(s => s.trim())
      .filter(Boolean);
    if (authorizedParties.length === 0) {
      throw new Error(
        'Invalid auth.providers.keycloak-bearer.authorizedParties: must be a non-empty list of allowed azp client ids',
      );
    }

    const jwksUri =
      config.getOptionalString('jwksUri')?.trim() ||
      `${issuer}/protocol/openid-connect/certs`;
    if (!/^https?:\/\//i.test(jwksUri)) {
      throw new Error(
        'Invalid auth.providers.keycloak-bearer.jwksUri: must start with http:// or https://',
      );
    }

    return {
      issuer,
      audience,
      authorizedParties: new Set(authorizedParties),
      jwks: createRemoteJWKSet(new URL(jwksUri)),
    };
  },

  async authenticate({ req }, ctx) {
    const authHeader = req.header('authorization');
    if (!authHeader) {
      throw new AuthenticationError(
        'Missing Authorization header for keycloak-bearer authentication',
      );
    }

    const match = authHeader.match(/^Bearer\s+(\S+)$/i);
    if (!match) {
      throw new AuthenticationError(
        'Invalid Authorization header format; expected Bearer token',
      );
    }

    let payload: JWTPayload;
    try {
      const verified = await jwtVerify(match[1], ctx.jwks, {
        issuer: ctx.issuer,
        audience: ctx.audience,
        requiredClaims: ['exp'],
        clockTolerance: 5,
      });
      payload = verified.payload;
    } catch (err) {
      throw new AuthenticationError(
        `Keycloak bearer token verification failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    if (
      typeof payload.typ === 'string' &&
      payload.typ.toLowerCase() !== 'bearer'
    ) {
      throw new AuthenticationError(
        `Keycloak bearer token has unexpected typ claim "${payload.typ}"`,
      );
    }

    const azp = typeof payload.azp === 'string' ? payload.azp : '';
    if (!azp || !ctx.authorizedParties.has(azp)) {
      throw new AuthenticationError(
        'Keycloak bearer token azp claim is not in authorizedParties',
      );
    }

    return {
      result: { claims: payload },
      providerInfo: {
        sub: payload.sub,
      },
    };
  },
});
