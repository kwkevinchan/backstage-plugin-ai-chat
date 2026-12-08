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
 * Static authentication configuration for a workflow webhook endpoint.
 *
 * @public
 */
export type WorkflowAuthOptions =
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
 * Parsed `runtimeOptions` for an agent using the `workflow-webhook` runtime.
 *
 * @public
 */
export type WorkflowRuntimeOptions = {
  /** Target HTTP endpoint to POST turn payloads to. */
  endpoint: string;
  /**
   * Seconds to wait synchronously for an immediate answer before handing off to
   * an `async.task` progress card and releasing the run slot. Defaults to `10`.
   */
  syncWaitSeconds: number;
  /** Source identifier used on emitted `async.task` snapshots. Defaults to `workflow-webhook`. */
  source: string;
  /** Optional static auth credentials injected from environment variables. */
  auth?: WorkflowAuthOptions;
  /**
   * Optional template for constructing a task `detailUrl` on timeout fallback
   * (for example `https://workflows.example.com/runs/{taskId}`).
   */
  detailUrlTemplate?: string;
  /** Allow `http:` endpoints in addition to `https:`. Defaults to `false`. */
  allowHttp: boolean;
  /** Allow loopback / private network endpoints. Defaults to `false`. */
  allowPrivateNetwork: boolean;
};

const DEFAULT_SYNC_WAIT_SECONDS = 10;
const DEFAULT_SOURCE = 'workflow-webhook';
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
    throw new Error(`Workflow runtimeOptions.${key} must be a string`);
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
    throw new Error(`Workflow runtimeOptions.${key} must be a boolean`);
  }
  return value;
}

function parseAuth(raw: unknown): WorkflowAuthOptions | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    throw new Error('Workflow runtimeOptions.auth must be an object');
  }
  if (raw.type === 'bearer') {
    const token = readOptionalString(raw, 'token');
    if (!token) {
      throw new Error(
        'Workflow runtimeOptions.auth.token is required when auth.type is "bearer"',
      );
    }
    return { type: 'bearer', token };
  }
  if (raw.type === 'apiKey') {
    const apiKey = readOptionalString(raw, 'apiKey');
    if (!apiKey) {
      throw new Error(
        'Workflow runtimeOptions.auth.apiKey is required when auth.type is "apiKey"',
      );
    }
    const headerName =
      readOptionalString(raw, 'headerName') ?? DEFAULT_API_KEY_HEADER;
    return { type: 'apiKey', headerName, apiKey };
  }
  throw new Error(
    'Workflow runtimeOptions.auth.type must be "bearer" or "apiKey"',
  );
}

/**
 * Parses and validates `aiChat.agents.<id>.runtimeOptions` for the
 * `workflow-webhook` runtime.
 *
 * @public
 */
export function parseWorkflowRuntimeOptions(
  raw: Readonly<Record<string, unknown>> | undefined,
): WorkflowRuntimeOptions {
  if (!raw || !isRecord(raw)) {
    throw new Error('Workflow runtime requires runtimeOptions.endpoint');
  }
  const endpoint = readOptionalString(raw, 'endpoint');
  if (!endpoint) {
    throw new Error(
      'Workflow runtime requires a non-empty runtimeOptions.endpoint',
    );
  }

  let syncWaitSeconds = DEFAULT_SYNC_WAIT_SECONDS;
  if (raw.syncWaitSeconds !== undefined) {
    if (
      typeof raw.syncWaitSeconds !== 'number' ||
      !Number.isFinite(raw.syncWaitSeconds) ||
      raw.syncWaitSeconds <= 0
    ) {
      throw new Error(
        'Workflow runtimeOptions.syncWaitSeconds must be a positive number',
      );
    }
    syncWaitSeconds = raw.syncWaitSeconds;
  }

  const source = readOptionalString(raw, 'source') ?? DEFAULT_SOURCE;
  const auth = parseAuth(raw.auth);
  const detailUrlTemplate = readOptionalString(raw, 'detailUrlTemplate');
  const allowHttp = readOptionalBoolean(raw, 'allowHttp', false);
  const allowPrivateNetwork = readOptionalBoolean(
    raw,
    'allowPrivateNetwork',
    false,
  );

  return {
    endpoint,
    syncWaitSeconds,
    source,
    ...(auth !== undefined && { auth }),
    ...(detailUrlTemplate !== undefined && { detailUrlTemplate }),
    allowHttp,
    allowPrivateNetwork,
  };
}

export function buildAuthHeaders(
  auth: WorkflowAuthOptions | undefined,
): Record<string, string> {
  if (!auth) return {};
  if (auth.type === 'bearer') {
    return { Authorization: `Bearer ${auth.token}` };
  }
  return {
    [auth.headerName ?? DEFAULT_API_KEY_HEADER]: auth.apiKey,
  };
}

export function collectSecrets(
  auth: WorkflowAuthOptions | undefined,
): string[] {
  if (!auth) return [];
  if (auth.type === 'bearer') return [auth.token];
  return [auth.apiKey];
}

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
