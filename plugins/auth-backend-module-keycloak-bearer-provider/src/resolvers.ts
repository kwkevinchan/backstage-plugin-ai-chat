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
import {
  commonSignInResolvers,
  createSignInResolverFactory,
  type AuthResolverContext,
  type SignInInfo,
  type SignInResolverFactory,
} from '@backstage/plugin-auth-node';
import type { KeycloakBearerResult } from './authenticator';

function extractScopeClaim(
  claims: Record<string, unknown>,
): string | undefined {
  const raw = claims.scope;
  let parts: string[];
  if (typeof raw === 'string') {
    parts = raw.trim().split(/\s+/).filter(Boolean);
  } else if (Array.isArray(raw)) {
    parts = raw
      .filter((entry): entry is string => typeof entry === 'string')
      .flatMap(entry => entry.trim().split(/\s+/))
      .filter(Boolean);
  } else {
    return undefined;
  }
  if (parts.length === 0) {
    return undefined;
  }
  return Array.from(new Set(parts)).join(' ');
}

function withDelegatedClaim(
  ctx: AuthResolverContext,
  scope?: string,
): AuthResolverContext {
  const extraClaims: Record<string, string | boolean> = {
    delegated: true,
    ...(scope ? { scope } : {}),
  };
  return {
    findCatalogUser: query => ctx.findCatalogUser(query),
    resolveOwnershipEntityRefs: entity =>
      ctx.resolveOwnershipEntityRefs(entity),
    issueToken: params =>
      ctx.issueToken({
        ...params,
        claims: {
          ...params.claims,
          ...extraClaims,
        },
      }),
    signInWithCatalogUser: async (query, options) => {
      try {
        const { entity } = await ctx.findCatalogUser(query);
        const { ownershipEntityRefs } = await ctx.resolveOwnershipEntityRefs(
          entity,
        );
        const kind = entity.kind.toLowerCase();
        const namespace = (
          entity.metadata.namespace ?? 'default'
        ).toLowerCase();
        const sub = `${kind}:${namespace}/${entity.metadata.name}`;
        return await ctx.issueToken({
          claims: {
            sub,
            ent: ownershipEntityRefs,
            ...extraClaims,
          },
        });
      } catch (error) {
        if (
          !(error instanceof Error && error.name === 'NotFoundError') ||
          !options?.dangerousEntityRefFallback
        ) {
          throw error;
        }
        const raw = options.dangerousEntityRefFallback.entityRef;
        let sub: string;
        if (typeof raw === 'string') {
          sub = raw.includes(':') ? raw : `user:default/${raw}`;
        } else {
          sub = `${(raw.kind ?? 'user').toLowerCase()}:${(
            raw.namespace ?? 'default'
          ).toLowerCase()}/${raw.name}`;
        }
        return ctx.issueToken({
          claims: {
            sub,
            ent: [sub],
            ...extraClaims,
          },
        });
      }
    },
  };
}

function withDelegatedSignInResolver<TAuthResult, TOptions>(
  factory: SignInResolverFactory<TAuthResult, TOptions>,
): SignInResolverFactory<TAuthResult, TOptions> {
  const wrapped = ((...args: Parameters<typeof factory>) => {
    const resolver = factory(...args);
    return (info, ctx) => {
      const claims =
        info &&
        typeof info === 'object' &&
        'result' in info &&
        info.result &&
        typeof info.result === 'object' &&
        'claims' in info.result &&
        info.result.claims &&
        typeof info.result.claims === 'object'
          ? (info.result.claims as Record<string, unknown>)
          : {};
      const scope = extractScopeClaim(claims);
      return resolver(info, withDelegatedClaim(ctx, scope));
    };
  }) as SignInResolverFactory<TAuthResult, TOptions>;
  if (factory.optionsJsonSchema) {
    wrapped.optionsJsonSchema = factory.optionsJsonSchema;
  }
  return wrapped;
}

/**
 * Built-in sign-in resolvers for the `keycloak-bearer` proxy auth provider.
 * Every issued Backstage user token carries a signed `delegated: true` claim
 * and copies any `scope` claim from the verified Keycloak JWT so downstream
 * gateways can enforce scope-based action restrictions.
 *
 * @public
 */
export namespace keycloakBearerSignInResolvers {
  /**
   * Matches the Keycloak `preferred_username` JWT claim against a Catalog User
   * entity's `metadata.name`.
   */
  export const preferredUsernameMatchingUserEntityName =
    createSignInResolverFactory({
      create() {
        return async (info: SignInInfo<KeycloakBearerResult>, ctx) => {
          const username = info.result.claims.preferred_username;
          if (typeof username !== 'string' || !username.trim()) {
            throw new AuthenticationError(
              'Keycloak bearer token is missing a preferred_username claim',
            );
          }
          const scope = extractScopeClaim(
            info.result.claims as Record<string, unknown>,
          );
          return withDelegatedClaim(ctx, scope).signInWithCatalogUser({
            entityRef: { name: username.trim() },
          });
        };
      },
    });

  /**
   * Matches the JWT `email` profile claim against a Catalog User entity's
   * `spec.profile.email`.
   */
  export const emailMatchingUserEntityProfileEmail =
    withDelegatedSignInResolver(
      commonSignInResolvers.emailMatchingUserEntityProfileEmail,
    );

  /**
   * Matches the local part of the JWT `email` profile claim against a Catalog
   * User entity's `metadata.name`.
   */
  export const emailLocalPartMatchingUserEntityName =
    withDelegatedSignInResolver(
      commonSignInResolvers.emailLocalPartMatchingUserEntityName,
    );
}
