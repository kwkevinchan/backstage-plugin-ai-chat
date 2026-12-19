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

function withDelegatedClaim(ctx: AuthResolverContext): AuthResolverContext {
  return {
    findCatalogUser: query => ctx.findCatalogUser(query),
    resolveOwnershipEntityRefs: entity =>
      ctx.resolveOwnershipEntityRefs(entity),
    issueToken: params =>
      ctx.issueToken({
        ...params,
        claims: {
          ...params.claims,
          delegated: true,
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
            delegated: true,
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
            delegated: true,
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
    return (info, ctx) => resolver(info, withDelegatedClaim(ctx));
  }) as SignInResolverFactory<TAuthResult, TOptions>;
  if (factory.optionsJsonSchema) {
    wrapped.optionsJsonSchema = factory.optionsJsonSchema;
  }
  return wrapped;
}

/**
 * Built-in sign-in resolvers for the `keycloak-bearer` proxy auth provider.
 * Every issued Backstage user token carries a signed `delegated: true` claim so
 * downstream plugins can distinguish delegated credentials from interactive
 * browser sessions.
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
          return withDelegatedClaim(ctx).signInWithCatalogUser({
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
