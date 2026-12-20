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

import { decodeJwt, decodeProtectedHeader } from 'jose';

const BACKSTAGE_USER_TOKEN_TYP = 'vnd.backstage.user';

export type InspectedToken =
  | { kind: 'pass-through' }
  | { kind: 'delegated-without-scope'; sub?: string }
  | {
      kind: 'scoped-user';
      sub?: string;
      delegated: boolean;
      scopes: Set<string>;
    };

function parseScopes(raw: unknown): Set<string> {
  const scopes = new Set<string>();
  if (typeof raw === 'string') {
    for (const part of raw.trim().split(/\s+/)) {
      if (part) scopes.add(part);
    }
  } else if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (typeof entry === 'string') {
        for (const part of entry.trim().split(/\s+/)) {
          if (part) scopes.add(part);
        }
      }
    }
  }
  return scopes;
}

/**
 * Inspects an HTTP `Authorization` header to classify whether the request
 * carries a scoped or delegated Backstage user token (`typ: vnd.backstage.user`).
 *
 * - Missing, non-Bearer, opaque (e.g. static `externalAccess`), or non-user JWTs
 *   (e.g. internal `vnd.backstage.plugin` service tokens) return `pass-through`.
 * - Interactive user tokens (`vnd.backstage.user` with neither `scope` nor
 *   `delegated: true`) return `pass-through`.
 * - Downstream Backstage `httpAuth` always performs cryptographic JWT
 *   verification, so any forged or modified token is rejected with 401.
 */
export function inspectAuthorizationHeader(
  authHeader: string | undefined,
): InspectedToken {
  if (!authHeader) {
    return { kind: 'pass-through' };
  }
  const match = authHeader.match(/^Bearer\s+(\S+)$/i);
  if (!match) {
    return { kind: 'pass-through' };
  }
  const token = match[1];
  if (token.split('.').length !== 3) {
    return { kind: 'pass-through' };
  }

  let header: { typ?: unknown };
  let payload: Record<string, unknown>;
  try {
    header = decodeProtectedHeader(token);
    payload = decodeJwt(token) as Record<string, unknown>;
  } catch {
    return { kind: 'pass-through' };
  }

  if (header.typ !== BACKSTAGE_USER_TOKEN_TYP) {
    return { kind: 'pass-through' };
  }

  const sub = typeof payload.sub === 'string' ? payload.sub : undefined;
  const delegated = payload.delegated === true;
  const scopes = parseScopes(payload.scope);

  if (scopes.size > 0) {
    return { kind: 'scoped-user', sub, delegated, scopes };
  }
  if (delegated) {
    return { kind: 'delegated-without-scope', sub };
  }
  return { kind: 'pass-through' };
}
