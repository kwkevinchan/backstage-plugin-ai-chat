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

import type {
  AuthService,
  HttpAuthService,
  UserInfoService,
  BackstageCredentials,
  BackstageUserPrincipal,
} from '@backstage/backend-plugin-api';
import type { Config } from '@backstage/config';
import type { Request } from 'express';
import { isDelegatedRequest } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { normalizeEntityRef, type Principal } from '../../domain';

const DEFAULT_GUEST_USER_REF = 'user:development/guest';

export type PrincipalFromRequestOptions = {
  /**
   * When true (when `auth.omitIdentityTokenOwnershipClaim` is explicitly set
   * to `false` — Backstage 1.56 defaults it to `true`), a `vnd.backstage.user`
   * token lacking an array `ent` claim is treated as delegated.
   */
  requireOwnershipClaim?: boolean;
  /**
   * The normalized guest user entity ref, when `auth.providers.guest` is
   * configured. A user whose ref equals this is marked `guest`.
   */
  guestUserRef?: string;
};

/**
 * Reads the signed-in user from a request: only a user is accepted, never a
 * service. `credentials` is what the tools run with; `credentialsExpireAt` is
 * when the token of the user stops working, so a run can end before that (V-06).
 * The expiry is left out when the token cannot tell it.
 *
 * `principal.delegated` follows `isDelegatedRequest`: true for any token that
 * is not an interactive user identity token.
 */
export async function principalFromRequest(
  req: Request,
  services: {
    httpAuth: HttpAuthService;
    userInfo: UserInfoService;
    auth: AuthService;
  },
  options?: PrincipalFromRequestOptions,
): Promise<Principal> {
  const credentials = await services.httpAuth.credentials(req, {
    allow: ['user'],
  });
  const delegated = isDelegatedRequest(req, credentials, {
    requireOwnershipClaim: options?.requireOwnershipClaim === true,
  });
  return principalFromCredentials(credentials, services, {
    delegated,
    guestUserRef: options?.guestUserRef,
  });
}

/**
 * The principal of the credentials of a user, as `principalFromRequest` makes
 * it once it has them.
 */
export async function principalFromCredentials(
  credentials: BackstageCredentials,
  services: { userInfo: UserInfoService; auth: AuthService },
  options: { delegated: boolean; guestUserRef?: string },
): Promise<Principal> {
  const info = await services.userInfo.getUserInfo(credentials);
  let credentialsExpireAt: string | undefined;
  try {
    const { expiresAt } = await services.auth.getLimitedUserToken(
      credentials as BackstageCredentials<BackstageUserPrincipal>,
    );
    credentialsExpireAt = expiresAt.toISOString();
  } catch {
    // A token that cannot say when it expires: the configured limit applies.
  }
  const guest =
    options.guestUserRef !== undefined &&
    info.userEntityRef === options.guestUserRef;
  return {
    userRef: info.userEntityRef,
    ownershipRefs: info.ownershipEntityRefs,
    credentials,
    ...(credentialsExpireAt !== undefined && { credentialsExpireAt }),
    ...(options.delegated && { delegated: true }),
    ...(guest && { guest: true }),
  };
}

/**
 * The guest user entity ref from `auth.providers.guest`, or `undefined` when
 * that provider is not configured so nobody is treated as a guest. Completes
 * a short ref (`guest`, `user:guest`) the same way login does, then
 * normalizes it.
 */
export function guestUserRefFromConfig(config: Config): string | undefined {
  if (!config.has('auth.providers.guest')) return undefined;
  const raw =
    config.getOptionalString('auth.providers.guest.userEntityRef') ??
    DEFAULT_GUEST_USER_REF;
  const trimmed = raw.trim();
  const withKind = trimmed.includes(':') ? trimmed : `user:${trimmed}`;
  return normalizeEntityRef(withKind);
}
