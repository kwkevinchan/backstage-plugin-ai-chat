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

import type { RootConfigService } from '@backstage/backend-plugin-api';
import { InputError } from '@backstage/errors';
import type { OAuth2ClientCredentialsAuthConfig } from '@kwkevinchan/backstage-plugin-ai-chat-node';

/**
 * RFC 8693 Token Exchange authentication configuration for an A2A agent
 * (`runtime: a2a`; action targets do not support it). Exchanges the caller's IdP token for a target-scoped Bearer
 * token without interactive login prompts.
 *
 * @public
 */
export type A2ATokenExchangeAuthOptions = {
  type: 'oauth2-token-exchange';
  audience: string;
  tokenUrl?: string;
  clientId?: string;
  clientSecret?: string;
  scope?: string;
};

/**
 * Per-user OAuth 2.1 Authorization Code + PKCE authentication configuration
 * for an A2A agent or action target.
 *
 * @public
 */
export type A2AOAuthUserAuthOptions = {
  type: 'oauth2-user';
  clientId: string;
  clientSecret?: string;
  expectedIssuer?: string;
  scopes?: string[];
  authorizationUrl?: string;
  tokenUrl?: string;
  revocationUrl?: string;
  allowHttp: boolean;
  allowPrivateNetwork: boolean;
};

/**
 * Authentication configuration for an A2A agent or action target.
 * Secrets should be injected from environment variables in `app-config.yaml`.
 *
 * @public
 */
export type A2AAuthOptions =
  | {
      type: 'bearer';
      token: string;
    }
  | {
      type: 'apiKey';
      /** Header name to send the API key in. Defaults to `X-API-Key`. */
      headerName?: string;
      apiKey: string;
    }
  | OAuth2ClientCredentialsAuthConfig
  | A2ATokenExchangeAuthOptions
  | A2AOAuthUserAuthOptions;

/**
 * Global OAuth 2.1 settings under `aiChat.a2a.oauth`.
 *
 * @public
 */
export type A2AOAuthGlobalConfig = {
  encryptionKey: Buffer;
  redirectUri: string;
  frontendReturnBaseUrl: string;
};

/**
 * Parsed `runtimeOptions` for an agent using the `a2a` runtime.
 *
 * @public
 */
export type A2ARuntimeOptions = {
  /** Base URL or full Agent Card URL (for example `https://agent.example.com`). */
  agentCardUrl: string;
  /** Optional custom Agent Card path when `agentCardUrl` is a base URL. */
  agentCardPath?: string;
  /** Optional authentication configuration (static, M2M, token exchange, or per-user OAuth). */
  auth?: A2AAuthOptions;
  /**
   * Set to `false` to force synchronous `SendMessage` even when the remote
   * Agent Card advertises streaming support. Defaults to `true`.
   */
  streaming: boolean;
  /** Cache TTL for discovered Agent Cards in seconds. Defaults to `300`. */
  cardCacheTtlSeconds: number;
  /**
   * Per-request timeout in seconds for A2A actions (`a2a:send-message`,
   * `a2a:get-task`, `a2a:cancel-task`). Defaults to `30`.
   */
  timeoutSeconds?: number;
  /**
   * Total synchronous wait budget in seconds for streaming + single
   * `resubscribeTask` before handing off a `WORKING`/`SUBMITTED` task.
   * Defaults to `60`.
   */
  syncWaitSeconds?: number;
  /**
   * Optional async task source id (matching `aiChat.asyncTasks.<id>`) used
   * when handing off a long-running `WORKING`/`SUBMITTED` task to the async
   * task panel.
   */
  asyncTaskSource?: string;
  /**
   * Optional URL template used to build `detailUrl` for handed-off tasks
   * (for example `https://agent.example.com/tasks/{taskId}`).
   */
  detailUrlTemplate?: string;
  /**
   * Set to `true` to forward image attachments to the A2A agent when its Agent
   * Card declares `image/*` in `defaultInputModes`. Defaults to `false`.
   */
  images?: boolean;
  /** Allow `http:` endpoints in addition to `https:`. Defaults to `false`. */
  allowHttp: boolean;
  /** Allow loopback / private network endpoints. Defaults to `false`. */
  allowPrivateNetwork: boolean;
};

const DEFAULT_CARD_CACHE_TTL_SECONDS = 300;
const DEFAULT_TIMEOUT_SECONDS = 30;
const DEFAULT_SYNC_WAIT_SECONDS = 60;
const DEFAULT_API_KEY_HEADER = 'X-API-Key';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readOptionalString(
  record: Record<string, unknown>,
  key: string,
  prefix: string,
): string | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new Error(`${prefix}.${key} must be a string`);
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readOptionalStringArray(
  record: Record<string, unknown>,
  key: string,
  prefix: string,
): string[] | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw new Error(`${prefix}.${key} must be an array of strings`);
  }
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !item.trim()) {
      throw new Error(`${prefix}.${key} must contain only non-empty strings`);
    }
    out.push(item.trim());
  }
  return out;
}

function readOptionalBoolean(
  record: Record<string, unknown>,
  key: string,
  fallback: boolean,
  prefix: string,
): boolean {
  const value = record[key];
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') {
    throw new Error(`${prefix}.${key} must be a boolean`);
  }
  return value;
}

function readOptionalPositiveNumber(
  record: Record<string, unknown>,
  key: string,
  fallback: number,
  prefix: string,
): number {
  const value = record[key];
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(`${prefix}.${key} must be a positive number`);
  }
  return value;
}

function readOptionalNonNegativeInteger(
  record: Record<string, unknown>,
  key: string,
  prefix: string,
): number | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new Error(`${prefix}.${key} must be a non-negative integer`);
  }
  return value;
}

function parseAuth(raw: unknown, prefix: string): A2AAuthOptions | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    throw new Error(`${prefix}.auth must be an object`);
  }
  const authPrefix = `${prefix}.auth`;
  const type = raw.type;

  if (type === 'bearer') {
    const token = readOptionalString(raw, 'token', authPrefix);
    if (!token) {
      throw new Error(
        `${authPrefix}.token is required when auth.type is "bearer"`,
      );
    }
    return { type: 'bearer', token };
  }

  if (type === 'apiKey') {
    const apiKey = readOptionalString(raw, 'apiKey', authPrefix);
    if (!apiKey) {
      throw new Error(
        `${authPrefix}.apiKey is required when auth.type is "apiKey"`,
      );
    }
    const headerName =
      readOptionalString(raw, 'headerName', authPrefix) ??
      DEFAULT_API_KEY_HEADER;
    return { type: 'apiKey', headerName, apiKey };
  }

  if (type === 'oauth2-client-credentials') {
    const tokenUrl = readOptionalString(raw, 'tokenUrl', authPrefix);
    const clientId = readOptionalString(raw, 'clientId', authPrefix);
    const clientSecret = readOptionalString(raw, 'clientSecret', authPrefix);
    if (!tokenUrl || !clientId || !clientSecret) {
      throw new Error(
        `${authPrefix} requires tokenUrl, clientId, and clientSecret when auth.type is "oauth2-client-credentials"`,
      );
    }
    const scope = readOptionalString(raw, 'scope', authPrefix);
    const audience = readOptionalString(raw, 'audience', authPrefix);
    const refreshSkewSeconds = readOptionalNonNegativeInteger(
      raw,
      'refreshSkewSeconds',
      authPrefix,
    );
    return {
      type: 'oauth2-client-credentials',
      tokenUrl,
      clientId,
      clientSecret,
      ...(scope !== undefined && { scope }),
      ...(audience !== undefined && { audience }),
      ...(refreshSkewSeconds !== undefined && { refreshSkewSeconds }),
    };
  }

  if (type === 'oauth2-token-exchange') {
    const audience = readOptionalString(raw, 'audience', authPrefix);
    if (!audience) {
      throw new Error(
        `${authPrefix}.audience is required when auth.type is "oauth2-token-exchange"`,
      );
    }
    const tokenUrl = readOptionalString(raw, 'tokenUrl', authPrefix);
    const clientId = readOptionalString(raw, 'clientId', authPrefix);
    const clientSecret = readOptionalString(raw, 'clientSecret', authPrefix);
    const scope = readOptionalString(raw, 'scope', authPrefix);
    return {
      type: 'oauth2-token-exchange',
      audience,
      ...(tokenUrl !== undefined && { tokenUrl }),
      ...(clientId !== undefined && { clientId }),
      ...(clientSecret !== undefined && { clientSecret }),
      ...(scope !== undefined && { scope }),
    };
  }

  if (type === 'oauth2-user') {
    const clientId = readOptionalString(raw, 'clientId', authPrefix);
    if (!clientId) {
      throw new Error(
        `${authPrefix}.clientId is required when auth.type is "oauth2-user"`,
      );
    }
    const clientSecret = readOptionalString(raw, 'clientSecret', authPrefix);
    const expectedIssuer = readOptionalString(
      raw,
      'expectedIssuer',
      authPrefix,
    );
    const scopes = readOptionalStringArray(raw, 'scopes', authPrefix);
    const authorizationUrl = readOptionalString(
      raw,
      'authorizationUrl',
      authPrefix,
    );
    const tokenUrl = readOptionalString(raw, 'tokenUrl', authPrefix);
    const revocationUrl = readOptionalString(raw, 'revocationUrl', authPrefix);
    const allowHttp = readOptionalBoolean(raw, 'allowHttp', false, authPrefix);
    const allowPrivateNetwork = readOptionalBoolean(
      raw,
      'allowPrivateNetwork',
      false,
      authPrefix,
    );
    return {
      type: 'oauth2-user',
      clientId,
      ...(clientSecret !== undefined && { clientSecret }),
      ...(expectedIssuer !== undefined && { expectedIssuer }),
      ...(scopes !== undefined && { scopes }),
      ...(authorizationUrl !== undefined && { authorizationUrl }),
      ...(tokenUrl !== undefined && { tokenUrl }),
      ...(revocationUrl !== undefined && { revocationUrl }),
      allowHttp,
      allowPrivateNetwork,
    };
  }

  throw new Error(
    `${authPrefix}.type must be "bearer", "apiKey", "oauth2-client-credentials", "oauth2-token-exchange", or "oauth2-user"`,
  );
}

/**
 * Decodes a 32-byte encryption key from base64 or 64-character hex.
 */
export function parseEncryptionKey(raw: string, keyPath: string): Buffer {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  const buf = Buffer.from(trimmed, 'base64');
  if (buf.length === 32) {
    return buf;
  }
  throw new Error(
    `${keyPath} must decode to exactly 32 bytes (base64 or 64-char hex)`,
  );
}

/**
 * Reads `aiChat.a2a.oauth` from root config. When `requireKey` is true (any
 * A2A target or agent uses `oauth2-user`), fails fast if `encryptionKey` or
 * `redirectUri` is missing or invalid.
 */
export function readA2AOAuthConfig(
  config: RootConfigService,
  options: { requireKey?: boolean } = {},
): A2AOAuthGlobalConfig | undefined {
  const oauthBlock = config
    .getOptionalConfig('aiChat')
    ?.getOptionalConfig('a2a')
    ?.getOptionalConfig('oauth');
  const rawKey = oauthBlock?.getOptionalString('encryptionKey')?.trim();
  if (!rawKey) {
    if (options.requireKey) {
      throw new Error(
        'aiChat.a2a.oauth.encryptionKey is required when any A2A target or agent uses auth.type "oauth2-user"',
      );
    }
    return undefined;
  }
  const encryptionKey = parseEncryptionKey(
    rawKey,
    'aiChat.a2a.oauth.encryptionKey',
  );
  const backendBaseUrl = config
    .getOptionalString('backend.baseUrl')
    ?.trim()
    .replace(/\/+$/, '');
  const redirectUri =
    oauthBlock?.getOptionalString('redirectUri')?.trim() ||
    (backendBaseUrl
      ? `${backendBaseUrl}/api/ai-chat/a2a/oauth/callback`
      : undefined);
  if (!redirectUri) {
    throw new Error(
      'aiChat.a2a.oauth.redirectUri (or backend.baseUrl) is required for A2A OAuth',
    );
  }
  const frontendReturnBaseUrl =
    oauthBlock?.getOptionalString('frontendReturnBaseUrl')?.trim() ||
    config.getOptionalString('app.baseUrl')?.trim() ||
    'http://localhost:3000';
  return {
    encryptionKey,
    redirectUri,
    frontendReturnBaseUrl: frontendReturnBaseUrl.replace(/\/+$/, ''),
  };
}

/**
 * Reads A2A agents declared under `aiChat.agents.<id>` with `runtime: a2a` so
 * `oauth2-user` agents are registered for OAuth routes and startup fail-fast
 * validation alongside `aiChat.a2a.targets.<id>`.
 */
export function readA2AAgentsFromConfig(
  config: RootConfigService,
): Readonly<Record<string, A2ARuntimeOptions>> {
  const agentsBlock = config
    .getOptionalConfig('aiChat')
    ?.getOptionalConfig('agents');
  if (!agentsBlock) return {};
  const agents: Record<string, A2ARuntimeOptions> = {};
  for (const id of agentsBlock.keys()) {
    const agentCfg = agentsBlock.getOptionalConfig(id);
    if (agentCfg?.getOptionalString('runtime') !== 'a2a') continue;
    const rawOptions =
      agentCfg.getOptional<Record<string, unknown>>('runtimeOptions');
    agents[id] = parseA2AEndpointOptions(
      rawOptions,
      `aiChat.agents.${id}.runtimeOptions`,
    );
  }
  return agents;
}

/**
 * Internal parser shared by `aiChat.agents.<id>.runtimeOptions` and
 * `aiChat.a2a.targets.<id>` so validation errors name the actual config key.
 */
export function parseA2AEndpointOptions(
  raw: Readonly<Record<string, unknown>> | undefined,
  prefix: string,
): A2ARuntimeOptions {
  if (!raw || !isRecord(raw)) {
    throw new Error(
      prefix === 'A2A runtimeOptions'
        ? 'A2A runtime requires runtimeOptions.agentCardUrl'
        : `${prefix} requires agentCardUrl`,
    );
  }
  const agentCardUrl = readOptionalString(raw, 'agentCardUrl', prefix);
  if (!agentCardUrl) {
    throw new Error(
      prefix === 'A2A runtimeOptions'
        ? 'A2A runtime requires a non-empty runtimeOptions.agentCardUrl'
        : `${prefix} requires a non-empty agentCardUrl`,
    );
  }

  const agentCardPath = readOptionalString(raw, 'agentCardPath', prefix);
  const auth = parseAuth(raw.auth, prefix);
  const streaming = readOptionalBoolean(raw, 'streaming', true, prefix);
  const images = readOptionalBoolean(raw, 'images', false, prefix);
  const allowHttp = readOptionalBoolean(raw, 'allowHttp', false, prefix);
  const allowPrivateNetwork = readOptionalBoolean(
    raw,
    'allowPrivateNetwork',
    false,
    prefix,
  );
  const timeoutSeconds = readOptionalPositiveNumber(
    raw,
    'timeoutSeconds',
    DEFAULT_TIMEOUT_SECONDS,
    prefix,
  );
  const syncWaitSeconds = readOptionalPositiveNumber(
    raw,
    'syncWaitSeconds',
    DEFAULT_SYNC_WAIT_SECONDS,
    prefix,
  );
  const asyncTaskSource = readOptionalString(raw, 'asyncTaskSource', prefix);
  const detailUrlTemplate = readOptionalString(
    raw,
    'detailUrlTemplate',
    prefix,
  );

  let cardCacheTtlSeconds = DEFAULT_CARD_CACHE_TTL_SECONDS;
  if (raw.cardCacheTtlSeconds !== undefined) {
    if (
      typeof raw.cardCacheTtlSeconds !== 'number' ||
      !Number.isFinite(raw.cardCacheTtlSeconds) ||
      raw.cardCacheTtlSeconds < 0
    ) {
      throw new Error(
        `${prefix}.cardCacheTtlSeconds must be a non-negative number`,
      );
    }
    cardCacheTtlSeconds = raw.cardCacheTtlSeconds;
  }

  return {
    agentCardUrl,
    ...(agentCardPath !== undefined && { agentCardPath }),
    ...(auth !== undefined && { auth }),
    streaming,
    cardCacheTtlSeconds,
    timeoutSeconds,
    syncWaitSeconds,
    ...(asyncTaskSource !== undefined && { asyncTaskSource }),
    ...(detailUrlTemplate !== undefined && { detailUrlTemplate }),
    images,
    allowHttp,
    allowPrivateNetwork,
  };
}

/**
 * Parses `aiChat.a2a.targets.<id>`. A target is called through Backstage
 * Actions, which cannot pass the IdP token of the user, so it cannot use
 * `oauth2-token-exchange`.
 */
export function parseA2ATargetOptions(
  raw: Readonly<Record<string, unknown>> | undefined,
  id: string,
): A2ARuntimeOptions {
  const prefix = `aiChat.a2a.targets.${id}`;
  const options = parseA2AEndpointOptions(raw, prefix);
  if (options.auth?.type === 'oauth2-token-exchange') {
    throw new InputError(
      `${prefix}.auth.type "oauth2-token-exchange" is not supported by Backstage Actions; use "oauth2-user", "oauth2-client-credentials", "bearer" or "apiKey" ("oauth2-token-exchange" works only for an agent with runtime "a2a")`,
    );
  }
  return options;
}

/**
 * Parses and validates `aiChat.agents.<id>.runtimeOptions` for the A2A runtime.
 *
 * @public
 */
export function parseA2ARuntimeOptions(
  raw: Readonly<Record<string, unknown>> | undefined,
): A2ARuntimeOptions {
  return parseA2AEndpointOptions(raw, 'A2A runtimeOptions');
}

export function buildAuthHeaders(
  auth: A2AAuthOptions | undefined,
): Record<string, string> {
  if (!auth) return {};
  if (auth.type === 'bearer') {
    return { Authorization: `Bearer ${auth.token}` };
  }
  if (auth.type === 'apiKey') {
    return {
      [auth.headerName ?? DEFAULT_API_KEY_HEADER]: auth.apiKey,
    };
  }
  return {};
}

export function collectSecrets(auth: A2AAuthOptions | undefined): string[] {
  if (!auth) return [];
  switch (auth.type) {
    case 'bearer':
      return [auth.token];
    case 'apiKey':
      return [auth.apiKey];
    case 'oauth2-client-credentials':
      return [auth.clientSecret];
    case 'oauth2-token-exchange':
      return auth.clientSecret ? [auth.clientSecret] : [];
    case 'oauth2-user':
      return auth.clientSecret ? [auth.clientSecret] : [];
    default:
      return [];
  }
}

export { sanitizeErrorForLog } from '@kwkevinchan/backstage-plugin-ai-chat-node';
