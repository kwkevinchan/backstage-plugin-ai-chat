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

import type { IncomingHttpHeaders } from 'node:http';
import type { BackstageCredentials } from '@backstage/backend-plugin-api';

const USER_TOKEN_TYP = 'vnd.backstage.user';
const LIMITED_USER_TOKEN_TYP = 'vnd.backstage.limited-user';
const PLUGIN_TOKEN_TYP = 'vnd.backstage.plugin';

/**
 * Whether a request of a user comes with a delegated credential: any token
 * that is not an interactive user identity token. Such a request may read and
 * must not change anything. Call it only after `httpAuth.credentials` verified
 * the token of the request, and pass the credentials it returned.
 *
 * Delegated are:
 * - `delegated: true` claim (issued by `keycloak-bearer`)
 * - `vnd.backstage.limited-user` tokens (uip downgrade strips custom claims)
 * - `vnd.backstage.plugin` / OBO tokens (`credentials.principal.actor` or `obo` claim)
 * - any unexpected JWT `typ` other than `vnd.backstage.user`
 * - `vnd.backstage.user` tokens missing the `ent` array when
 *   `requireOwnershipClaim` is true (blocks DCR/CIMD OIDC-minted tokens that
 *   drop `delegated`). Set it when `auth.omitIdentityTokenOwnershipClaim` is
 *   explicitly `false`.
 *
 * @public
 */
export function isDelegatedRequest(
  req: { headers: IncomingHttpHeaders },
  credentials: BackstageCredentials,
  options?: { requireOwnershipClaim?: boolean },
): boolean {
  if ((credentials.principal as { actor?: unknown }).actor !== undefined) {
    return true;
  }
  return isDelegatedRequestToken(req, options?.requireOwnershipClaim === true);
}

function isDelegatedRequestToken(
  req: { headers: IncomingHttpHeaders },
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

function readHeader(
  req: { headers: IncomingHttpHeaders },
  name: string,
): string | undefined {
  const value = req.headers?.[name.toLowerCase()];
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value[0];
  return undefined;
}

function extractRequestToken(req: {
  headers: IncomingHttpHeaders;
}): string | undefined {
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
