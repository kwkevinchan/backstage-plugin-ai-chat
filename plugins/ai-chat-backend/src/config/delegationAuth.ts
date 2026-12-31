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

import type { Config } from '@backstage/config';
import { InputError } from '@backstage/errors';
import { ASYNC_TASK_GRANT_MAX_TTL_SECONDS } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type {
  DelegationGrantConfig,
  DelegationOfflineAuthConfig,
} from '../domain';
import {
  assertHttpUrl,
  readEncryptionKey,
  readRange,
  requiredString,
} from './readers';
import {
  DEFAULT_TOKEN_EXCHANGE_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  MIN_TIMEOUT_MS,
} from './tokenExchange';

const DEFAULT_DELEGATION_GRANT_AUDIENCE = 'code-agent-worker';
const DEFAULT_DELEGATION_GRANT_ACTION = 'temporal:start-workflow';
const DEFAULT_DELEGATION_GRANT_TTL_SECONDS = 300;
const DEFAULT_DELEGATION_TICKET_TTL_SECONDS = 300;
export const DEFAULT_DELEGATION_OFFLINE_READ_SCOPES = [
  'openid',
  'offline_access',
  'backstage-actions:read',
  'backstage-actions:deliver',
] as const;
export const DEFAULT_DELEGATION_OFFLINE_WRITE_SCOPES = [
  'backstage-actions:write',
] as const;

export function readGrantConfig(
  block: Config | undefined,
  path: string,
): DelegationGrantConfig | undefined {
  if (!block) return undefined;
  const secret = block.getOptionalString('secret')?.trim();
  if (!secret) {
    throw new InputError(`${path}.secret must be a non-empty string`);
  }
  if (Buffer.byteLength(secret, 'utf8') < 32) {
    throw new InputError(`${path}.secret must be at least 32 bytes`);
  }
  const audience =
    block.getOptionalString('audience')?.trim() ||
    DEFAULT_DELEGATION_GRANT_AUDIENCE;
  const action =
    block.getOptionalString('action')?.trim() ||
    DEFAULT_DELEGATION_GRANT_ACTION;
  const ttlSeconds = readRange(
    block,
    'ttlSeconds',
    path,
    DEFAULT_DELEGATION_GRANT_TTL_SECONDS,
    30,
    ASYNC_TASK_GRANT_MAX_TTL_SECONDS,
  );
  return { secret, audience, action, ttlSeconds };
}

export function readOfflineAuthConfig(
  block: Config | undefined,
  path: string,
  root: Config,
): DelegationOfflineAuthConfig | undefined {
  if (!block || block.getOptionalBoolean('enabled') !== true) {
    return undefined;
  }
  const { authorizationUrl, tokenUrl } = readOAuthEndpoints(block, path);
  const clientId = requiredString(block, 'clientId', path);
  const clientSecret = requiredString(block, 'clientSecret', path);
  const rawRedirectUri = block.getOptionalString('redirectUri')?.trim();
  const backendBase = root
    .getOptionalString('backend.baseUrl')
    ?.trim()
    ?.replace(/\/+$/, '');
  const redirectUri =
    rawRedirectUri ??
    (backendBase
      ? `${backendBase}/api/ai-chat/delegations/oauth/callback`
      : '');
  if (!redirectUri) {
    throw new InputError(
      `${path}.redirectUri (or backend.baseUrl) is required when ${path}.enabled is true`,
    );
  }
  assertHttpUrl(redirectUri, `${path}.redirectUri`);

  const encryptionKey = readEncryptionKey(block, path);
  const readScopes = readScopeList(
    block,
    'readScopes',
    path,
    DEFAULT_DELEGATION_OFFLINE_READ_SCOPES,
  );
  const writeScopes = readScopeList(
    block,
    'writeScopes',
    path,
    DEFAULT_DELEGATION_OFFLINE_WRITE_SCOPES,
  );
  const ticketTtlSeconds = readRange(
    block,
    'ticketTtlSeconds',
    path,
    DEFAULT_DELEGATION_TICKET_TTL_SECONDS,
    60,
    86_400,
  );
  const timeoutMs = readRange(
    block,
    'timeoutMs',
    path,
    DEFAULT_TOKEN_EXCHANGE_TIMEOUT_MS,
    MIN_TIMEOUT_MS,
    MAX_TIMEOUT_MS,
  );
  const rawReturnBase =
    block.getOptionalString('frontendReturnBaseUrl')?.trim() ??
    root.getOptionalString('app.baseUrl')?.trim();
  if (rawReturnBase) {
    assertHttpUrl(rawReturnBase, `${path}.frontendReturnBaseUrl`);
  }

  const revokeOpaqueTokens =
    block.getOptionalBoolean('revokeOpaqueTokens') ?? false;
  const requireOfflineToken =
    block.getOptionalBoolean('requireOfflineToken') ?? false;

  return {
    enabled: true,
    revokeOpaqueTokens,
    requireOfflineToken,
    authorizationUrl,
    tokenUrl,
    clientId,
    clientSecret,
    redirectUri,
    encryptionKey,
    readScopes,
    writeScopes,
    ticketTtlSeconds,
    timeoutMs,
    ...(rawReturnBase
      ? { frontendReturnBaseUrl: rawReturnBase.replace(/\/+$/, '') }
      : {}),
  };
}

function readOAuthEndpoints(
  block: Config,
  path: string,
): { authorizationUrl: string; tokenUrl: string } {
  const authorizationUrl = block.getOptionalString('authorizationUrl')?.trim();
  const tokenUrl = block.getOptionalString('tokenUrl')?.trim();
  const baseUrl = block.getOptionalString('baseUrl')?.trim();
  const realm = block.getOptionalString('realm')?.trim();

  if ((authorizationUrl || tokenUrl) && (baseUrl || realm)) {
    throw new InputError(
      `${path}.authorizationUrl/${path}.tokenUrl cannot be combined with ${path}.baseUrl or ${path}.realm`,
    );
  }
  if (authorizationUrl || tokenUrl) {
    if (!authorizationUrl || !tokenUrl) {
      throw new InputError(
        `${path}.authorizationUrl and ${path}.tokenUrl must both be set when ${path}.baseUrl/${path}.realm are omitted`,
      );
    }
    assertHttpUrl(authorizationUrl, `${path}.authorizationUrl`);
    assertHttpUrl(tokenUrl, `${path}.tokenUrl`);
    return {
      authorizationUrl: authorizationUrl.replace(/\/+$/, ''),
      tokenUrl: tokenUrl.replace(/\/+$/, ''),
    };
  }
  if (!baseUrl || !realm) {
    throw new InputError(
      `${path}.baseUrl and ${path}.realm (or ${path}.authorizationUrl and ${path}.tokenUrl) are required when ${path}.enabled is true`,
    );
  }
  assertHttpUrl(baseUrl, `${path}.baseUrl`);
  const base = baseUrl.replace(/\/+$/, '');
  const encodedRealm = encodeURIComponent(realm);
  return {
    authorizationUrl: `${base}/realms/${encodedRealm}/protocol/openid-connect/auth`,
    tokenUrl: `${base}/realms/${encodedRealm}/protocol/openid-connect/token`,
  };
}

function readScopeList(
  block: Config,
  key: string,
  path: string,
  defaults: readonly string[],
): string[] {
  const raw = block.getOptionalStringArray(key);
  if (!raw) return [...defaults];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const scope = item.trim();
    if (!scope || /\s/.test(scope)) {
      throw new InputError(
        `${path}.${key} must contain non-empty scope names without whitespace`,
      );
    }
    if (!seen.has(scope)) {
      seen.add(scope);
      out.push(scope);
    }
  }
  return out;
}
