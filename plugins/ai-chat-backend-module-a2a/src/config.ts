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

function parseAuth(raw: unknown, prefix: string): A2AAuthOptions | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    throw new Error(`${prefix}.auth must be an object`);
  }
  const type = raw.type;
  if (type === 'bearer') {
    const token = readOptionalString(raw, 'token', `${prefix}.auth`);
    if (!token) {
      throw new Error(
        `${prefix}.auth.token is required when auth.type is "bearer"`,
      );
    }
    return { type: 'bearer', token };
  }
  if (type === 'apiKey') {
    const apiKey = readOptionalString(raw, 'apiKey', `${prefix}.auth`);
    if (!apiKey) {
      throw new Error(
        `${prefix}.auth.apiKey is required when auth.type is "apiKey"`,
      );
    }
    const headerName =
      readOptionalString(raw, 'headerName', `${prefix}.auth`) ??
      DEFAULT_API_KEY_HEADER;
    return { type: 'apiKey', headerName, apiKey };
  }
  throw new Error(`${prefix}.auth.type must be "bearer" or "apiKey"`);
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
  return {
    [auth.headerName ?? DEFAULT_API_KEY_HEADER]: auth.apiKey,
  };
}

export function collectSecrets(auth: A2AAuthOptions | undefined): string[] {
  if (!auth) return [];
  if (auth.type === 'bearer') return [auth.token];
  return [auth.apiKey];
}

export { sanitizeErrorForLog } from '@kwkevinchan/backstage-plugin-ai-chat-node';
