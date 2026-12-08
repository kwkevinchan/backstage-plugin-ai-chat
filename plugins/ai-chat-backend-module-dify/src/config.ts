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
 * Response mode sent to Dify's `/v1/chat-messages` endpoint.
 *
 * @public
 */
export type DifyResponseMode = 'streaming' | 'blocking';

/**
 * Parsed `runtimeOptions` for an agent using the `dify` runtime.
 *
 * @public
 */
export type DifyRuntimeOptions = {
  /** Base URL of the Dify API (for example `https://api.dify.ai`). */
  baseUrl: string;
  /** Dify App API key injected via environment variable (`Authorization: Bearer`). */
  apiKey: string;
  /** Response mode (`streaming` or `blocking`). Defaults to `streaming`. */
  responseMode: DifyResponseMode;
  /**
   * Optional Dify `inputs` variable name to populate with Backstage entity
   * context on the first turn (`isFirstTurn === true`).
   */
  entityContextInputKey?: string;
  /** Optional static default key-value pairs merged into `inputs` on the first turn. */
  defaultInputs?: Readonly<Record<string, string>>;
  /** Allow `http:` endpoints in addition to `https:`. Defaults to `false`. */
  allowHttp: boolean;
  /** Allow loopback / private network endpoints. Defaults to `false`. */
  allowPrivateNetwork: boolean;
};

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
    throw new Error(`Dify runtimeOptions.${key} must be a string`);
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
    throw new Error(`Dify runtimeOptions.${key} must be a boolean`);
  }
  return value;
}

function parseDefaultInputs(
  raw: unknown,
): Readonly<Record<string, string>> | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    throw new Error('Dify runtimeOptions.defaultInputs must be an object');
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v !== 'string') {
      throw new Error(
        `Dify runtimeOptions.defaultInputs.${k} must be a string`,
      );
    }
    out[k] = v;
  }
  return out;
}

/**
 * Parses and validates `aiChat.agents.<id>.runtimeOptions` for the `dify` runtime.
 *
 * @public
 */
export function parseDifyRuntimeOptions(
  raw: Readonly<Record<string, unknown>> | undefined,
): DifyRuntimeOptions {
  if (!raw || !isRecord(raw)) {
    throw new Error('Dify runtime requires runtimeOptions.baseUrl and apiKey');
  }
  const baseUrlRaw = readOptionalString(raw, 'baseUrl');
  if (!baseUrlRaw) {
    throw new Error('Dify runtime requires a non-empty runtimeOptions.baseUrl');
  }
  const baseUrl = baseUrlRaw.replace(/\/+$/, '');

  const apiKey = readOptionalString(raw, 'apiKey');
  if (!apiKey) {
    throw new Error('Dify runtime requires a non-empty runtimeOptions.apiKey');
  }

  let responseMode: DifyResponseMode = 'streaming';
  if (raw.responseMode !== undefined) {
    if (raw.responseMode !== 'streaming' && raw.responseMode !== 'blocking') {
      throw new Error(
        'Dify runtimeOptions.responseMode must be "streaming" or "blocking"',
      );
    }
    responseMode = raw.responseMode;
  }

  const entityContextInputKey = readOptionalString(
    raw,
    'entityContextInputKey',
  );
  const defaultInputs = parseDefaultInputs(raw.defaultInputs);
  const allowHttp = readOptionalBoolean(raw, 'allowHttp', false);
  const allowPrivateNetwork = readOptionalBoolean(
    raw,
    'allowPrivateNetwork',
    false,
  );

  return {
    baseUrl,
    apiKey,
    responseMode,
    ...(entityContextInputKey !== undefined && { entityContextInputKey }),
    ...(defaultInputs !== undefined && { defaultInputs }),
    allowHttp,
    allowPrivateNetwork,
  };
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
