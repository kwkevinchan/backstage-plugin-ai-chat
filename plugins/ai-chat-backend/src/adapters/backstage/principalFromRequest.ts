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
} from '@backstage/backend-plugin-api';
import type { Config } from '@backstage/config';
import type { Request } from 'express';
import { normalizeEntityRef, type Principal } from '../../domain';

const DEFAULT_GUEST_USER_REF = 'user:development/guest';

const USER_TOKEN_TYP = 'vnd.backstage.user';
const LIMITED_USER_TOKEN_TYP = 'vnd.backstage.limited-user';
const PLUGIN_TOKEN_TYP = 'vnd.backstage.plugin';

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
 * After `httpAuth.credentials` cryptographically verifies the Backstage token,
 * marks `principal.delegated = true` for any token that is not an interactive
 * user identity token:
 * - `delegated: true` claim (issued by `keycloak-bearer`)
 * - `vnd.backstage.limited-user` tokens (uip downgrade strips custom claims)
 * - `vnd.backstage.plugin` / OBO tokens (`credentials.principal.actor` or `obo` claim)
 * - any unexpected JWT `typ` other than `vnd.backstage.user`
 * - `vnd.backstage.user` tokens missing the `ent` array when ownership claims
 *   are expected (blocks DCR/CIMD OIDC-minted tokens that drop `delegated`)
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
  const info = await services.userInfo.getUserInfo(credentials);
  let credentialsExpireAt: string | undefined;
  try {
    const { expiresAt } = await services.auth.getLimitedUserToken(credentials);
    credentialsExpireAt = expiresAt.toISOString();
  } catch {
    // A token that cannot say when it expires: the configured limit applies.
  }
  const hasActor =
    (credentials.principal as { actor?: unknown }).actor !== undefined;
  const delegated =
    hasActor ||
    isDelegatedRequestToken(req, options?.requireOwnershipClaim === true);
  const guest =
    options?.guestUserRef !== undefined &&
    info.userEntityRef === options.guestUserRef;
  return {
    userRef: info.userEntityRef,
    ownershipRefs: info.ownershipEntityRefs,
    credentials,
    ...(credentialsExpireAt !== undefined && { credentialsExpireAt }),
    ...(delegated && { delegated: true }),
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

function isDelegatedRequestToken(
  req: Request,
  requireOwnershipClaim: boolean,
): boolean {
  const token = extractRequestToken(req);
  if (!token) {
    return false;
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    return false;
  }
  try {
    const header = JSON.parse(
      Buffer.from(parts[0], 'base64url').toString('utf8'),
    ) as { typ?: unknown };
    if (
      header.typ === LIMITED_USER_TOKEN_TYP ||
      header.typ === PLUGIN_TOKEN_TYP
    ) {
      return true;
    }
    if (header.typ !== undefined && header.typ !== USER_TOKEN_TYP) {
      return true;
    }
    const payload = JSON.parse(
      Buffer.from(parts[1], 'base64url').toString('utf8'),
    ) as { delegated?: unknown; obo?: unknown; ent?: unknown };
    if (payload.delegated === true || payload.obo !== undefined) {
      return true;
    }
    if (
      requireOwnershipClaim &&
      header.typ === USER_TOKEN_TYP &&
      !Array.isArray(payload.ent)
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function readHeader(req: Request, name: string): string | undefined {
  if (typeof req.header === 'function') {
    return req.header(name);
  }
  const value = req.headers?.[name.toLowerCase()];
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value[0];
  return undefined;
}

function extractRequestToken(req: Request): string | undefined {
  const authHeader = readHeader(req, 'authorization');
  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(\S+)$/i);
    if (match) return match[1];
  }
  const cookieHeader = readHeader(req, 'cookie');
  if (cookieHeader) {
    for (const part of cookieHeader.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const name = part.slice(0, idx).trim();
      if (name === 'backstage-user-cookie') {
        const value = part.slice(idx + 1).trim();
        if (value) {
          try {
            return decodeURIComponent(value);
          } catch {
            return value;
          }
        }
      }
    }
  }
  return undefined;
}
