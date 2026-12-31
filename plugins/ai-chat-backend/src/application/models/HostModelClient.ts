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
  Clock,
  ModelChunk,
  ModelClient,
  ModelImage,
  ModelImageData,
  ModelInput,
  ModelStreamOptions,
} from '@kwkevinchan/ai-chat-harness';
import { AttachmentNotFound } from '../../domain';
import {
  emptyAttemptNotes,
  isModelOutput,
  isRetryableReason,
  measurableChunks,
  modelFailureReason,
  noteChunk,
  outcomeOfCompleted,
  requestIdOfError,
  requestStatusCode,
  retryWaitMs,
  type AttemptNotes,
} from './modelRetry';
import type { AttachmentStore, ModelCallLimiter } from '../ports';
import type { ModelRequestRecord, RunTelemetry } from '../RunTelemetry';
import { abortableSleep } from '../abort';

/** The most the wait for a minute is moved later, so backends do not all retry at once. */
const RETRY_JITTER_MS = 250;

/**
 * The client of one model as the host gives it to the loop and to the titles
 * (X-09, P-06):
 *
 * - `readImage` reads an image of the input from the attachments of the
 *   session of the call; an image that is gone is `undefined`. A client of a
 *   module gets the bytes this way.
 * - With `perMinute`, every call first takes a turn from the limiter, shared
 *   by all backends. Without a turn it waits for the next minute and asks
 *   again; when the signal aborts while it waits, the call throws (the check
 *   at the top of the loop) and the model is not called. Each attempt,
 *   including a retry, takes its own turn.
 * - A failed attempt that has not produced output yet (non-whitespace text,
 *   non-whitespace reasoning, or a tool call) is sent again, up to
 *   `maxRetries`. Blank reasoning is held back until the attempt has output,
 *   so a retry does not mix the signature of the failed request into the
 *   answer. `0` sends the request once. A client with no setting is not
 *   retried.
 */
export class HostModelClient implements ModelClient {
  readonly capabilities: ModelClient['capabilities'];

  constructor(
    private readonly inner: ModelClient,
    private readonly deps: {
      modelId: string;
      attachments: Pick<AttachmentStore, 'get'>;
      clock: Clock;
      /** Extra attempts after the first. Omitted means no retry. */
      maxRetries?: number;
      rate?: { limiter: ModelCallLimiter; perMinute: number };
      sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
      /**
       * Measures the wait for the rate limit and one record per request
       * (O-01). `modelRequest` is optional so a caller that only measures the
       * wait still type-checks.
       */
      telemetry?: Pick<RunTelemetry, 'rateLimitWaited'> &
        Partial<Pick<RunTelemetry, 'modelRequest'>>;
    },
  ) {
    this.capabilities = inner.capabilities;
  }

  async *stream(
    input: ModelInput,
    opts: ModelStreamOptions,
  ): AsyncIterable<ModelChunk> {
    const { attachments, clock } = this.deps;
    const maxRetries = this.deps.maxRetries ?? 0;
    const sleep = this.deps.sleep ?? abortableSleep;
    const readImage = async (
      image: ModelImage,
    ): Promise<ModelImageData | undefined> => {
      try {
        const { bytes, meta } = await attachments.get(
          opts.sessionId,
          image.attachmentId,
          { signal: opts.signal },
        );
        return { mediaType: meta.mediaType, bytes };
      } catch (error) {
        if (error instanceof AttachmentNotFound) return undefined;
        throw error;
      }
    };
    const streamOpts: ModelStreamOptions = { ...opts, readImage };

    for (let attempt = 1; ; attempt++) {
      // A turn that the signal aborts is not a request.
      await this.takeTurn(opts.signal);
      const startedAt = clock.now().getTime();
      const held: ModelChunk[] = [];
      const notes = emptyAttemptNotes();
      let committed = false;
      try {
        for await (const chunk of this.inner.stream(input, streamOpts)) {
          if (opts.signal.aborted) opts.signal.throwIfAborted();
          noteChunk(notes, chunk, clock.now().getTime());
          if (!committed && isModelOutput(chunk)) {
            committed = true;
            yield* held;
            held.length = 0;
          }
          if (committed) yield chunk;
          else held.push(chunk);
        }
        const completed = outcomeOfCompleted(notes);
        this.recordRequest(opts, attempt, startedAt, notes, {
          outcome: completed.outcome,
          completed: true,
          producedOutput: committed,
          errorType: completed.errorType,
        });
        // A successful attempt keeps every chunk, including blank reasoning
        // that carries only a signature.
        if (!committed) yield* held;
        return;
      } catch (error) {
        if (opts.signal.aborted) {
          this.recordRequest(opts, attempt, startedAt, notes, {
            outcome: 'cancelled',
            completed: false,
            producedOutput: committed,
            error,
          });
          if (!committed) yield* measurableChunks(held);
          throw error;
        }
        const reason = modelFailureReason(error);
        const retryable =
          !committed && attempt <= maxRetries && isRetryableReason(reason);
        const waitMs = retryable ? retryWaitMs(error, attempt) : undefined;
        const willRetry = retryable && waitMs !== undefined;
        this.recordRequest(opts, attempt, startedAt, notes, {
          outcome: 'failed',
          completed: false,
          producedOutput: committed,
          error,
          ...(willRetry && { retryInMs: waitMs }),
        });
        // The failure path stores no text. Blank reasoning of this attempt
        // must not leak its signature. Usage and finish still reach the loop.
        if (!willRetry && !committed) yield* measurableChunks(held);
        if (!willRetry || waitMs === undefined) throw error;
        await sleep(waitMs, opts.signal);
        if (opts.signal.aborted) opts.signal.throwIfAborted();
      }
    }
  }

  /**
   * One record for the attempt that just finished. The clock read is the end
   * of the request: the rate-limit wait is already over, and the wait before
   * a retry has not started.
   */
  private recordRequest(
    opts: ModelStreamOptions,
    attempt: number,
    startedAt: number,
    notes: AttemptNotes,
    fields: {
      outcome: ModelRequestRecord['outcome'];
      completed: boolean;
      producedOutput: boolean;
      error?: unknown;
      errorType?: ModelRequestRecord['errorType'];
      retryInMs?: number;
    },
  ): void {
    const nowMs = this.deps.clock.now().getTime();
    const statusCode = requestStatusCode(fields.error, {
      producedOutput: fields.producedOutput,
      completed: fields.completed,
    });
    const errorType =
      fields.outcome === 'failed'
        ? fields.errorType ??
          (fields.error !== undefined
            ? modelFailureReason(fields.error)
            : undefined)
        : undefined;
    const requestId =
      notes.requestId ??
      (fields.error !== undefined ? requestIdOfError(fields.error) : undefined);
    const firstTokenMs =
      notes.firstTokenAt === undefined
        ? undefined
        : Math.max(0, notes.firstTokenAt - startedAt);
    this.deps.telemetry?.modelRequest?.({
      sessionId: opts.sessionId,
      ...(opts.runId ? { runId: opts.runId } : {}),
      modelId: this.deps.modelId,
      attempt,
      durationMs: Math.max(0, nowMs - startedAt),
      ...(firstTokenMs !== undefined && { firstTokenMs }),
      outcome: fields.outcome,
      ...(statusCode !== undefined && { statusCode }),
      ...(errorType !== undefined && { errorType }),
      ...(notes.finishReason !== undefined && {
        finishReason: notes.finishReason,
      }),
      ...(notes.rawFinishReason !== undefined && {
        rawFinishReason: notes.rawFinishReason,
      }),
      ...(requestId !== undefined && { requestId }),
      ...(notes.inputTokens !== undefined && {
        inputTokens: notes.inputTokens,
      }),
      ...(notes.outputTokens !== undefined && {
        outputTokens: notes.outputTokens,
      }),
      ...(notes.cachedInputTokens !== undefined && {
        cachedInputTokens: notes.cachedInputTokens,
      }),
      ...(notes.cacheWriteTokens !== undefined && {
        cacheWriteTokens: notes.cacheWriteTokens,
      }),
      ...(fields.retryInMs !== undefined && { retryInMs: fields.retryInMs }),
    });
  }

  private async takeTurn(signal: AbortSignal): Promise<void> {
    const { rate, clock, modelId, telemetry } = this.deps;
    if (!rate) return;
    const sleep = this.deps.sleep ?? abortableSleep;
    const startedAt = clock.now().getTime();
    const waited = (outcome: 'acquired' | 'cancelled') =>
      telemetry?.rateLimitWaited({
        modelId,
        waitMs: Math.max(0, clock.now().getTime() - startedAt),
        outcome,
      });
    try {
      for (;;) {
        signal.throwIfAborted();
        const turn = await rate.limiter.tryAcquire(
          modelId,
          rate.perMinute,
          clock.now(),
        );
        if (turn.acquired) {
          waited('acquired');
          return;
        }
        const wait =
          Math.max(0, turn.retryAt.getTime() - clock.now().getTime()) +
          Math.floor(Math.random() * RETRY_JITTER_MS);
        await sleep(wait, signal);
      }
    } catch (error) {
      if (signal.aborted) waited('cancelled');
      throw error;
    }
  }
}
