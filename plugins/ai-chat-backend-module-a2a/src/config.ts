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

/**
 * Static authentication configuration for an A2A agent endpoint.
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
  /** Optional static auth credentials (never forwards Backstage user tokens). */
  auth?: A2AAuthOptions;
  /**
   * Set to `false` to force synchronous `SendMessage` even when the remote
   * Agent Card advertises streaming support. Defaults to `true`.
   */
  streaming: boolean;
  /** Cache TTL for discovered Agent Cards in seconds. Defaults to `300`. */
  cardCacheTtlSeconds: number;
  /** Allow `http:` endpoints in addition to `https:`. Defaults to `false`. */
  allowHttp: boolean;
  /** Allow loopback / private network endpoints. Defaults to `false`. */
  allowPrivateNetwork: boolean;
};

const DEFAULT_CARD_CACHE_TTL_SECONDS = 300;
const DEFAULT_API_KEY_HEADER = 'X-API-Key';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readOptionalString(
  record: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new Error(`A2A runtimeOptions.${key} must be a string`);
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readOptionalBoolean(
  record: Record<string, unknown>,
  key: string,
  fallback: boolean,
): boolean {
  const value = record[key];
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') {
    throw new Error(`A2A runtimeOptions.${key} must be a boolean`);
  }
  return value;
}

function parseAuth(raw: unknown): A2AAuthOptions | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    throw new Error('A2A runtimeOptions.auth must be an object');
  }
  const type = raw.type;
  if (type === 'bearer') {
    const token = readOptionalString(raw, 'token');
    if (!token) {
      throw new Error(
        'A2A runtimeOptions.auth.token is required when auth.type is "bearer"',
      );
    }
    return { type: 'bearer', token };
  }
  if (type === 'apiKey') {
    const apiKey = readOptionalString(raw, 'apiKey');
    if (!apiKey) {
      throw new Error(
        'A2A runtimeOptions.auth.apiKey is required when auth.type is "apiKey"',
      );
    }
    const headerName =
      readOptionalString(raw, 'headerName') ?? DEFAULT_API_KEY_HEADER;
    return { type: 'apiKey', headerName, apiKey };
  }
  throw new Error('A2A runtimeOptions.auth.type must be "bearer" or "apiKey"');
}

/**
 * Parses and validates `aiChat.agents.<id>.runtimeOptions` for the A2A runtime.
 *
 * @public
 */
export function parseA2ARuntimeOptions(
  raw: Readonly<Record<string, unknown>> | undefined,
): A2ARuntimeOptions {
  if (!raw || !isRecord(raw)) {
    throw new Error('A2A runtime requires runtimeOptions.agentCardUrl');
  }
  const agentCardUrl = readOptionalString(raw, 'agentCardUrl');
  if (!agentCardUrl) {
    throw new Error(
      'A2A runtime requires a non-empty runtimeOptions.agentCardUrl',
    );
  }

  const agentCardPath = readOptionalString(raw, 'agentCardPath');
  const auth = parseAuth(raw.auth);
  const streaming = readOptionalBoolean(raw, 'streaming', true);
  const allowHttp = readOptionalBoolean(raw, 'allowHttp', false);
  const allowPrivateNetwork = readOptionalBoolean(
    raw,
    'allowPrivateNetwork',
    false,
  );

  let cardCacheTtlSeconds = DEFAULT_CARD_CACHE_TTL_SECONDS;
  if (raw.cardCacheTtlSeconds !== undefined) {
    if (
      typeof raw.cardCacheTtlSeconds !== 'number' ||
      !Number.isFinite(raw.cardCacheTtlSeconds) ||
      raw.cardCacheTtlSeconds < 0
    ) {
      throw new Error(
        'A2A runtimeOptions.cardCacheTtlSeconds must be a non-negative number',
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
    allowHttp,
    allowPrivateNetwork,
  };
}

export function buildAuthHeaders(
  auth: A2AAuthOptions | undefined,
): Record<string, string> {
  if (!auth) return {};
  if (auth.type === 'bearer') {
    return { Authorization: `Bearer ${auth.token}` };
  }
  return {
    [auth.headerName ?? DEFAULT_API_KEY_HEADER]: auth.apiKey,
  };
}

export function collectSecrets(auth: A2AAuthOptions | undefined): string[] {
  if (!auth) return [];
  if (auth.type === 'bearer') return [auth.token];
  return [auth.apiKey];
}

/**
 * Redacts configured credential values and bearer tokens from an error summary
 * before writing it to logs.
 */
export function sanitizeErrorForLog(
  err: unknown,
  secrets: readonly string[] = [],
): string {
  let raw: string;
  if (err instanceof Error) {
    raw = `${err.name}: ${err.message}`;
  } else if (typeof err === 'string') {
    raw = err;
  } else {
    raw = 'Unknown error';
  }

  let sanitized = raw.replace(
    /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
    'Bearer [REDACTED]',
  );
  for (const secret of secrets) {
    if (secret.length > 0) {
      sanitized = sanitized.split(secret).join('[REDACTED]');
    }
  }
  return sanitized.length > 300 ? `${sanitized.slice(0, 300)}...` : sanitized;
}
