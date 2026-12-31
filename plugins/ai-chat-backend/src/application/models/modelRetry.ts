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

import type {
  ModelChunk,
  ModelFailureReason,
  ModelFinishReason,
} from '@kwkevinchan/ai-chat-harness';
import { errorStatusOf } from './modelErrors';

/** A server that asks for longer than this is not waited for. */
export const MAX_RETRY_AFTER_MS = 10_000;

/** Added on top of `Retry-After`, and never past this many milliseconds. */
export const RETRY_AFTER_JITTER_MS = 250;

const MODEL_FAILURE_REASONS: readonly ModelFailureReason[] = [
  'unreachable',
  'timeout',
  'rate_limited',
  'server_error',
  'rejected',
  'invalid_response',
  'interrupted',
  'output_limit',
  'content_filter',
  'empty',
];

const REASON_SET: ReadonlySet<string> = new Set(MODEL_FAILURE_REASONS);

const RETRYABLE: ReadonlySet<string> = new Set<ModelFailureReason>([
  'unreachable',
  'rate_limited',
  'server_error',
  'invalid_response',
  'interrupted',
]);

const FINISH_REASONS: ReadonlySet<string> = new Set<ModelFinishReason>([
  'stop',
  'length',
  'content_filter',
  'tool_calls',
  'other',
]);

/**
 * The failure reason an error carries, when it is one of the fixed values.
 * A reason nested on `cause`, or any other value, is not a reason.
 */
export function modelFailureReason(
  error: unknown,
): ModelFailureReason | undefined {
  if (typeof error !== 'object' || error === null || !('reason' in error)) {
    return undefined;
  }
  const reason = (error as { reason?: unknown }).reason;
  return typeof reason === 'string' && REASON_SET.has(reason)
    ? (reason as ModelFailureReason)
    : undefined;
}

/** Whether a failed request with this reason may be sent again. */
export function isRetryableReason(
  reason: ModelFailureReason | undefined,
): boolean {
  return reason !== undefined && RETRYABLE.has(reason);
}

/**
 * How long to wait before the next attempt.
 *
 * `undefined` only when the server asked for more than 10 seconds: the
 * request is not retried. A `retryAfterMs` that is missing, negative, or not
 * finite uses the exponential delay instead. The delay is never shorter than
 * what the server asked.
 */
export function retryWaitMs(
  error: unknown,
  attempt: number,
  random: () => number = Math.random,
): number | undefined {
  const asked = retryAfterMsOf(error);
  if (asked !== undefined) {
    if (asked > MAX_RETRY_AFTER_MS) return undefined;
    return asked + Math.floor(random() * (RETRY_AFTER_JITTER_MS + 1));
  }
  const base = 1000 * 2 ** (attempt - 1);
  const factor = 0.5 + random() * 0.5;
  return Math.round(base * factor);
}

function retryAfterMsOf(error: unknown): number | undefined {
  if (
    typeof error !== 'object' ||
    error === null ||
    !('retryAfterMs' in error)
  ) {
    return undefined;
  }
  const value = (error as { retryAfterMs?: unknown }).retryAfterMs;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

/** Text, reasoning, or a tool call the screen can already show. */
export function isModelOutput(chunk: ModelChunk): boolean {
  if (chunk.type === 'text' || chunk.type === 'reasoning') {
    return chunk.text.trim().length > 0;
  }
  return chunk.type === 'tool_call';
}

/** The first visible text or reasoning. A tool call is not a token. */
export function isFirstToken(chunk: ModelChunk): boolean {
  if (chunk.type === 'text' || chunk.type === 'reasoning') {
    return chunk.text.trim().length > 0;
  }
  return false;
}

export function isFinishReason(value: string): value is ModelFinishReason {
  return FINISH_REASONS.has(value);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/** What one attempt has shown so far. Not yielded until it may be kept. */
export type AttemptNotes = {
  sawText: boolean;
  sawTool: boolean;
  firstTokenAt?: number;
  finishReason?: ModelFinishReason;
  rawFinishReason?: string;
  requestId?: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteTokens?: number;
};

export function emptyAttemptNotes(): AttemptNotes {
  return { sawText: false, sawTool: false };
}

/** Remembers tokens, finish, and the first visible token. Does not yield. */
export function noteChunk(
  notes: AttemptNotes,
  chunk: ModelChunk,
  nowMs: number,
): void {
  if (chunk.type === 'text' && chunk.text.trim().length > 0)
    notes.sawText = true;
  if (chunk.type === 'tool_call') notes.sawTool = true;
  if (notes.firstTokenAt === undefined && isFirstToken(chunk)) {
    notes.firstTokenAt = nowMs;
  }
  if (chunk.type === 'finish' && isFinishReason(chunk.reason)) {
    notes.finishReason = chunk.reason;
    if (chunk.rawReason) notes.rawFinishReason = chunk.rawReason;
    if (chunk.requestId) notes.requestId = chunk.requestId;
  }
  if (
    chunk.type === 'usage' &&
    isCount(chunk.inputTokens) &&
    isCount(chunk.outputTokens)
  ) {
    notes.inputTokens = chunk.inputTokens;
    notes.outputTokens = chunk.outputTokens;
    notes.cachedInputTokens = isCount(chunk.cachedInputTokens)
      ? chunk.cachedInputTokens
      : undefined;
    notes.cacheWriteTokens = isCount(chunk.cacheWriteTokens)
      ? chunk.cacheWriteTokens
      : undefined;
  }
}

/**
 * The same classes as a model call that finished its stream. A cut-off answer
 * that kept text or a tool call is `truncated`. An answer with neither that
 * ended normally is `empty`. A cut-off answer with nothing kept is `failed`.
 * Reasoning alone is not kept text.
 */
export function outcomeOfCompleted(input: {
  sawText: boolean;
  sawTool: boolean;
  finishReason?: ModelFinishReason;
}): {
  outcome: 'ok' | 'truncated' | 'empty' | 'failed';
  errorType?: ModelFailureReason;
} {
  const cutOff =
    input.finishReason === 'length' || input.finishReason === 'content_filter';
  const kept = input.sawText || input.sawTool;
  if (!kept) {
    if (input.finishReason === 'length') {
      return { outcome: 'failed', errorType: 'output_limit' };
    }
    if (input.finishReason === 'content_filter') {
      return { outcome: 'failed', errorType: 'content_filter' };
    }
    return { outcome: 'empty' };
  }
  return { outcome: cutOff ? 'truncated' : 'ok' };
}

/**
 * HTTP status of one request. The error's own status wins. A request that
 * produced output or ended normally is `200`. No response omits it.
 */
export function requestStatusCode(
  error: unknown,
  opts: { producedOutput: boolean; completed: boolean },
): string | undefined {
  const status = error === undefined ? undefined : errorStatusOf(error);
  if (status !== undefined) return String(status);
  if (opts.producedOutput || opts.completed) return '200';
  return undefined;
}

/** `requestId` on the error, when it is a non-empty string. */
export function requestIdOfError(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('requestId' in error)) {
    return undefined;
  }
  const id = (error as { requestId?: unknown }).requestId;
  return typeof id === 'string' && id.length > 0 ? id : undefined;
}

/** Usage and finish only. Blank text and blank reasoning stay out. */
export function* measurableChunks(
  held: readonly ModelChunk[],
): Generator<ModelChunk> {
  for (const chunk of held) {
    if (chunk.type === 'usage' || chunk.type === 'finish') yield chunk;
  }
}
