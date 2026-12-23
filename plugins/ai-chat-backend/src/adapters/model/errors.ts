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

import {
  APICallError,
  InvalidResponseDataError,
  JSONParseError,
  NoOutputGeneratedError,
  StreamProviderError,
  TypeValidationError,
} from 'ai';
import type { ModelFailureReason } from '@kwkevinchan/ai-chat-harness';

/** Marker `createProviderStreamError` puts on a gateway stream error. */
const PROVIDER_STREAM_ERROR = Symbol.for('vercel.ai.providerStreamError');

/**
 * An error of a model call that is safe to log: the class name, an HTTP
 * status, a fixed reason, a retry delay, and a request id. Never the body of
 * the server, the URL, or conversation content (O-01).
 */
export class ModelRequestError extends Error {
  readonly status?: number;
  readonly reason?: ModelFailureReason;
  readonly retryAfterMs?: number;
  readonly requestId?: string;

  constructor(
    message: string,
    options: {
      status?: number;
      reason?: ModelFailureReason;
      retryAfterMs?: number;
      requestId?: string;
    } = {},
  ) {
    super(message);
    this.name = 'ModelRequestError';
    if (options.status !== undefined) this.status = options.status;
    if (options.reason !== undefined) this.reason = options.reason;
    if (options.retryAfterMs !== undefined) {
      this.retryAfterMs = options.retryAfterMs;
    }
    if (options.requestId !== undefined) this.requestId = options.requestId;
  }
}

/** What the adapter knows when it turns an SDK error into ours. */
export type ModelRequestContext = {
  /**
   * Non-whitespace text, non-whitespace reasoning, or a tool call was already
   * given to the loop.
   */
  emitted?: boolean;
};

type HeaderBag = Record<string, string | undefined>;

/**
 * Turns an SDK or fetch error into {@link ModelRequestError}. The message
 * never includes the response body, the request URL, or secrets.
 *
 * The reason follows a fixed order. The first match wins. A stop by the
 * user, the deadline of the run, or shutdown is not a failure: `caller`
 * aborted, and the reason stays unset.
 */
export function toModelRequestError(
  error: unknown,
  timeout: AbortSignal,
  caller?: AbortSignal,
  context: ModelRequestContext = {},
): ModelRequestError {
  if (error instanceof ModelRequestError) return error;
  const meta = errorMeta(error);
  if (caller?.aborted) {
    return new ModelRequestError(
      'The request to the model server was cancelled',
      meta,
    );
  }
  if (
    timeout.aborted ||
    (error instanceof Error &&
      (error.name === 'AbortError' || error.name === 'TimeoutError') &&
      timeout.aborted)
  ) {
    return new ModelRequestError('The model server did not answer in time', {
      ...meta,
      reason: 'timeout',
    });
  }
  if (error instanceof Error && error.name === 'TimeoutError') {
    return new ModelRequestError('The model server did not answer in time', {
      ...meta,
      reason: 'timeout',
    });
  }
  const reason = classify(error, context.emitted === true);
  const reported = reportedMeta(error, meta, reason);
  if (!reason) {
    return new ModelRequestError('The model call failed.', reported);
  }
  return new ModelRequestError(messageFor(reason, reported.status), {
    ...reported,
    reason,
  });
}

/**
 * Reads `retry-after-ms` (milliseconds) or `retry-after` (seconds, or an
 * HTTP date) from response headers. `retry-after-ms` wins. Absent or
 * unreadable headers give `undefined`.
 */
export function retryAfterMsOf(
  headers: HeaderBag | undefined,
): number | undefined {
  const millis = header(headers, 'retry-after-ms');
  if (millis !== undefined) {
    const parsed = nonNegative(millis);
    if (parsed !== undefined) return Math.round(parsed);
  }
  const after = header(headers, 'retry-after');
  if (after === undefined) return undefined;
  if (/^\d+(\.\d+)?$/.test(after)) {
    const seconds = Number(after);
    if (Number.isFinite(seconds) && seconds >= 0)
      return Math.round(seconds * 1000);
  }
  const date = Date.parse(after);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, date - Date.now());
}

function hasControlChar(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/** `x-request-id`, when it is a short token and not a body. */
export function requestIdOf(
  headers: HeaderBag | undefined,
): string | undefined {
  const value = header(headers, 'x-request-id');
  if (value === undefined) return undefined;
  // A body, a folded header, or a control character is not an id.
  if (value.length > 200 || hasControlChar(value)) return undefined;
  return value;
}

function classify(
  error: unknown,
  emitted: boolean,
): ModelFailureReason | undefined {
  const status = statusOfError(error);
  if (status === 429) return 'rate_limited';
  if (
    status === 408 ||
    status === 409 ||
    (status !== undefined && status >= 500)
  ) {
    return 'server_error';
  }
  if (status !== undefined && status >= 400 && status < 500) return 'rejected';
  if (isTransportFailure(error, status)) {
    return emitted ? 'interrupted' : 'unreachable';
  }
  if (InvalidResponseDataError.isInstance(error) && error.data === undefined) {
    return 'interrupted';
  }
  if (NoOutputGeneratedError.isInstance(error)) return 'interrupted';
  if (JSONParseError.isInstance(error)) return 'invalid_response';
  if (TypeValidationError.isInstance(error)) {
    return isGatewayErrorValue(error.value)
      ? 'server_error'
      : 'invalid_response';
  }
  if (InvalidResponseDataError.isInstance(error)) return 'invalid_response';
  if (
    APICallError.isInstance(error) &&
    status !== undefined &&
    status >= 200 &&
    status < 300
  ) {
    return 'invalid_response';
  }
  // A gateway error frame (`StreamProviderError`, or `{ error: { ... } }`)
  // with no status is a server error. Status was already applied above.
  if (
    StreamProviderError.isInstance(error) ||
    isProviderStreamError(error) ||
    isGatewayErrorValue(error)
  ) {
    return 'server_error';
  }
  return undefined;
}

/**
 * A 2xx status on a socket teardown is the response that had already
 * started, not an error status. The failure is `interrupted` or
 * `unreachable`, and the status stays unset.
 */
function reportedMeta(
  error: unknown,
  meta: { status?: number; retryAfterMs?: number; requestId?: string },
  reason: ModelFailureReason | undefined,
): { status?: number; retryAfterMs?: number; requestId?: string } {
  if (
    meta.status !== undefined &&
    meta.status >= 200 &&
    meta.status < 300 &&
    (reason === 'interrupted' || reason === 'unreachable') &&
    isSocketFailure(error)
  ) {
    const { status: _status, ...rest } = meta;
    return rest;
  }
  return meta;
}

/**
 * An `APICallError` with no HTTP status, a fetch `TypeError`, or a socket
 * error code. SDK parse errors are not transport failures: they have their
 * own reasons.
 */
function isTransportFailure(
  error: unknown,
  status: number | undefined,
): boolean {
  if (isSdkParseError(error) || StreamProviderError.isInstance(error))
    return false;
  // A socket reset after HTTP 200 is still a transport failure. The 2xx
  // status is the response that started, not an error status.
  if (isSocketFailure(error)) return true;
  if (APICallError.isInstance(error)) return status === undefined;
  return false;
}

/**
 * A fetch or socket failure: a `TypeError`, or a Node/undici code such as
 * `UND_ERR_SOCKET`, on the error or its `cause`. Parse errors are not
 * socket failures even when a cause carries a code.
 */
function isSocketFailure(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (let depth = 0; depth < 6; depth++) {
    if (typeof current !== 'object' || current === null || seen.has(current)) {
      return false;
    }
    seen.add(current);
    if (isSdkParseError(current) || StreamProviderError.isInstance(current)) {
      return false;
    }
    if (current instanceof TypeError || isNodeCode(ownCode(current)))
      return true;
    if (!('cause' in current)) return false;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

function isSdkParseError(error: unknown): boolean {
  return (
    InvalidResponseDataError.isInstance(error) ||
    JSONParseError.isInstance(error) ||
    TypeValidationError.isInstance(error) ||
    NoOutputGeneratedError.isInstance(error)
  );
}

function isProviderStreamError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { [PROVIDER_STREAM_ERROR]?: unknown })[PROVIDER_STREAM_ERROR] ===
      true
  );
}

/** A gateway payload `{ error: { ... } }`, before or after schema checks. */
function isGatewayErrorValue(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  if (!('error' in value)) return false;
  const inner = (value as { error?: unknown }).error;
  return typeof inner === 'object' && inner !== null && !Array.isArray(inner);
}

function messageFor(
  reason: ModelFailureReason,
  status: number | undefined,
): string {
  if (status !== undefined) return `The model server answered ${status}`;
  switch (reason) {
    case 'unreachable':
      return 'Could not reach the model server.';
    case 'timeout':
      return 'The model server did not answer in time';
    case 'interrupted':
      return 'The connection to the model server ended before the answer was complete.';
    case 'invalid_response':
      return 'The model server sent an answer that could not be read.';
    case 'server_error':
      return 'The model server had an error.';
    case 'rate_limited':
      return 'The model server is receiving too many requests. Wait a moment, then retry.';
    case 'rejected':
      return 'The model server refused the request. If it happens again, contact your administrator.';
    default:
      return 'The model call failed.';
  }
}

function errorMeta(error: unknown): {
  status?: number;
  retryAfterMs?: number;
  requestId?: string;
} {
  const status = statusOfError(error);
  const headers = headersOf(error);
  const retryAfterMs = retryAfterMsOf(headers);
  const requestId = requestIdOf(headers);
  return {
    ...(status !== undefined && { status }),
    ...(retryAfterMs !== undefined && { retryAfterMs }),
    ...(requestId !== undefined && { requestId }),
  };
}

/**
 * The HTTP status on the error or one nested provider payload. Looks at
 * `statusCode`, then `status`, then `code`, and only an integer 100..599.
 * Does not read `cause`, the message, the URL, or the response body.
 */
function statusOfError(error: unknown): number | undefined {
  const seen = new Set<unknown>();
  const queue: unknown[] = [error];
  while (queue.length > 0 && seen.size < 8) {
    const current = queue.shift();
    if (typeof current !== 'object' || current === null || seen.has(current)) {
      continue;
    }
    seen.add(current);
    const record = current as Record<string, unknown>;
    const status =
      httpStatus(record.statusCode) ??
      httpStatus(record.status) ??
      httpStatus(record.code);
    if (status !== undefined) return status;
    for (const key of ['data', 'value', 'error', 'response'] as const) {
      if (key in record) queue.push(record[key]);
    }
  }
  return undefined;
}

function headersOf(error: unknown): HeaderBag | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const record = error as {
    responseHeaders?: unknown;
    response?: { headers?: unknown };
  };
  const direct = asHeaders(record.responseHeaders);
  if (direct) return direct;
  return asHeaders(record.response?.headers);
}

function asHeaders(value: unknown): HeaderBag | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const headers: HeaderBag = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') headers[key] = entry;
  }
  return headers;
}

function header(
  headers: HeaderBag | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  const key = Object.keys(headers).find(item => item.toLowerCase() === name);
  if (key === undefined) return undefined;
  const value = headers[key]?.trim();
  return value ? value : undefined;
}

function httpStatus(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 100 && value <= 599
      ? value
      : undefined;
  }
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (!/^\d+$/.test(text)) return undefined;
  const parsed = Number(text);
  return parsed >= 100 && parsed <= 599 ? parsed : undefined;
}

function nonNegative(value: string): number | undefined {
  if (!/^\d+(\.\d+)?$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function ownCode(error: unknown): unknown {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return undefined;
  }
  return (error as { code?: unknown }).code;
}

/** A Node.js or undici socket code, such as `ECONNREFUSED`. Not an HTTP status. */
function isNodeCode(value: unknown): boolean {
  return typeof value === 'string' && /^[A-Z][A-Z0-9_]+$/.test(value);
}
