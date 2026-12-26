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

import { DelegationOAuthStateInvalid } from '../../domain';

/**
 * Throws unless a token names the owner, so that nobody starts a delegation
 * with the offline token of another user.
 */
export function assertTokenOfOwner(
  ownerRef: string,
  idToken?: string,
  accessToken?: string,
): void {
  const candidates = [idToken, accessToken]
    .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    .map(t => decodeJwtClaims(t))
    .filter((c): c is Record<string, unknown> => c !== undefined);

  if (candidates.length === 0) {
    throw new DelegationOAuthStateInvalid(
      'OAuth token is missing or malformed; cannot verify delegation owner',
    );
  }

  const expectedName = extractEntityName(ownerRef);
  for (const claims of candidates) {
    const sub = typeof claims.sub === 'string' ? claims.sub.trim() : undefined;
    const preferredUsername =
      typeof claims.preferred_username === 'string'
        ? claims.preferred_username.trim()
        : undefined;

    if (sub && sub.toLowerCase() === ownerRef.toLowerCase()) {
      return;
    }
    if (
      preferredUsername &&
      expectedName &&
      preferredUsername.toLowerCase() === expectedName.toLowerCase()
    ) {
      return;
    }
    if (
      preferredUsername &&
      preferredUsername.toLowerCase() === ownerRef.toLowerCase()
    ) {
      return;
    }
  }

  throw new DelegationOAuthStateInvalid(
    'Authenticated OAuth user does not match the delegation owner',
  );
}

function decodeJwtClaims(token: string): Record<string, unknown> | undefined {
  const parts = token.split('.');
  if (parts.length < 2 || !parts[1]) return undefined;
  try {
    const parsed = JSON.parse(
      Buffer.from(parts[1], 'base64url').toString('utf8'),
    );
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function extractEntityName(entityRef: string): string | undefined {
  const slash = entityRef.lastIndexOf('/');
  if (slash >= 0 && slash < entityRef.length - 1) {
    return entityRef.slice(slash + 1);
  }
  const colon = entityRef.lastIndexOf(':');
  if (colon >= 0 && colon < entityRef.length - 1) {
    return entityRef.slice(colon + 1);
  }
  return entityRef || undefined;
}
