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
  LeaseLost,
  type AdvanceRunRequest,
  type Clock,
  type HarnessEvent,
  type IdGenerator,
  type ItemLog,
  type RunOutcome,
} from '@kwkevinchan/ai-chat-harness';
import type { AgentRuntime } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { abortableSleep } from '../abort';
import type {
  AttachmentStore,
  EntityReader,
  ExternalThreadRepository,
  Logger,
  ModelCallLimiter,
} from '../ports';
import type { ExternalOutputSettings } from './sanitizeOutput';
import { ThreadPointer } from './threadPointer';
import { buildTurnInput, findLatestUserMessage } from './turnInput';
import { TurnRecorder } from './turnRecorder';

const EXTERNAL_RUNTIME_ERROR_MESSAGE =
  'The external agent could not complete the request.';

export type ExternalRuntimeRunnerDeps = {
  runtimes: ReadonlyMap<string, AgentRuntime>;
  items: ItemLog;
  externalThreads: ExternalThreadRepository;
  attachments?: AttachmentStore;
  entities?: EntityReader;
  dispatchAuth?: { current(): { idpToken?: string } | undefined };
  modelLimiter?: {
    limiter: ModelCallLimiter;
    requestsPerMinute?: number;
  };
  toolOutput?: ExternalOutputSettings;
  clock: Clock;
  ids: IdGenerator;
  logger: Logger;
};

/**
 * Executes a single turn for an agent configured with an external
 * {@link AgentRuntime}. Reuses the surrounding RunSupervisor lifecycle
 * (permissions, leases, concurrency limits, auditing, cancellation) while
 * persisting all assistant replies, tool progress, artifacts, and async task
 * handoffs to PostgreSQL `ItemLog`.
 */
export class ExternalRuntimeRunner {
  constructor(private readonly deps: ExternalRuntimeRunnerDeps) {}

  async *execute(
    req: AdvanceRunRequest,
  ): AsyncGenerator<HarnessEvent, RunOutcome, void> {
    const runtimeId = req.agent.runtime;
    const runtime = runtimeId ? this.deps.runtimes.get(runtimeId) : undefined;
    const { sessionId, runId } = req.ctx;

    yield { type: 'run.started', runId };

    if (!runtime || !runtimeId) {
      this.deps.logger.error('External agent runtime is not registered', {
        sessionId,
        runId,
        agentId: req.agent.id,
        runtimeId,
      });
      return yield* endRun({
        status: 'failed',
        message: EXTERNAL_RUNTIME_ERROR_MESSAGE,
      });
    }

    const thread = new ThreadPointer(
      await this.deps.externalThreads.get(sessionId),
      { sessionId, runtimeId },
      this.deps.clock,
    );
    const onAbort = () => this.cancelTurn(req, runtime, thread);
    req.signal.addEventListener('abort', onAbort, { once: true });

    try {
      return yield* endRun(yield* this.runTurn(req, runtime, thread));
    } catch (error) {
      if (error instanceof LeaseLost) throw error;
      if (req.signal.aborted) return yield* endRun({ status: 'cancelled' });
      this.deps.logger.error('External agent runtime turn failed', {
        sessionId,
        runId,
        agentId: req.agent.id,
        runtimeId,
        error: safeErrorSummary(error),
      });
      return yield* endRun({
        status: 'failed',
        message: EXTERNAL_RUNTIME_ERROR_MESSAGE,
        cause: error,
      });
    } finally {
      req.signal.removeEventListener('abort', onAbort);
    }
  }

  /** The turn itself. Returns how the run ends; an error is for `execute`. */
  private async *runTurn(
    req: AdvanceRunRequest,
    runtime: AgentRuntime,
    thread: ThreadPointer,
  ): AsyncGenerator<HarnessEvent, RunOutcome, void> {
    const { sessionId } = req.ctx;
    const runtimeId = thread.runtimeId;
    if (req.signal.aborted) return { status: 'cancelled' };
    await this.acquireRateLimit(runtimeId, req.signal);
    if (req.signal.aborted) return { status: 'cancelled' };

    const log = await this.deps.items.read(sessionId);
    const principal = req.ctx.principal as
      | { userEntityRef?: string }
      | undefined;
    const recorder = new TurnRecorder(
      this.deps,
      {
        sessionId,
        ownerRef: principal?.userEntityRef ?? 'user:default/unknown',
        runtimeId,
        fence: req.fence,
        readUpToSeq: log.reduce((max, item) => Math.max(max, item.seq), 0),
      },
      thread,
    );
    const turnInput = await buildTurnInput(this.deps, {
      req,
      userMessage: findLatestUserMessage(log),
      isFirstTurn:
        !thread.current && !log.some(item => item.kind === 'agent_message'),
      thread: thread.current,
    });

    yield { type: 'step.started', step: 1 };
    const iterator = runtime.runTurn(turnInput)[Symbol.asyncIterator]();
    let onAbortResolve: (() => void) | undefined;
    const abortRace = new Promise<'aborted'>(resolve => {
      if (req.signal.aborted) {
        resolve('aborted');
        return;
      }
      onAbortResolve = () => resolve('aborted');
      req.signal.addEventListener('abort', onAbortResolve, { once: true });
    });

    try {
      for (;;) {
        if (req.signal.aborted) {
          this.closeIteratorBestEffort(iterator);
          return { status: 'cancelled' };
        }
        const nextPromise = iterator.next();
        const raced = await Promise.race([
          nextPromise.then(result => ({ kind: 'next' as const, result })),
          abortRace.then(() => ({ kind: 'aborted' as const })),
        ]);
        if (raced.kind === 'aborted' || req.signal.aborted) {
          void nextPromise.catch(() => {});
          this.closeIteratorBestEffort(iterator);
          return { status: 'cancelled' };
        }
        if (raced.result.done) break;
        const recorded = await recorder.record(raced.result.value);
        yield* recorded.events;
        if (recorded.errorMessage !== undefined) {
          this.closeIteratorBestEffort(iterator);
          yield* recorder.finish();
          if (thread.toStore) {
            await this.deps.externalThreads.upsert(thread.toStore);
          }
          yield { type: 'step.ended', step: 1 };
          if (req.signal.aborted) return { status: 'cancelled' };
          return {
            status: 'failed',
            message: recorded.errorMessage || EXTERNAL_RUNTIME_ERROR_MESSAGE,
          };
        }
        if (recorded.asyncTaskHandoff) {
          this.closeIteratorBestEffort(iterator);
          break;
        }
      }
    } finally {
      if (onAbortResolve) {
        req.signal.removeEventListener('abort', onAbortResolve);
      }
    }

    if (req.signal.aborted) return { status: 'cancelled' };
    const answered = yield* recorder.finish();
    if (req.signal.aborted) return { status: 'cancelled' };
    if (thread.toStore) await this.deps.externalThreads.upsert(thread.toStore);
    yield { type: 'step.ended', step: 1 };
    if (req.signal.aborted) return { status: 'cancelled' };
    return answered
      ? { status: 'completed' }
      : { status: 'failed', message: EXTERNAL_RUNTIME_ERROR_MESSAGE };
  }

  private closeIteratorBestEffort(
    iterator: AsyncIterator<unknown, unknown, undefined>,
  ): void {
    if (typeof iterator.return !== 'function') return;
    try {
      void Promise.resolve(iterator.return()).catch(() => {});
    } catch {
      // Best-effort iterator cleanup; never block run cancellation or teardown.
    }
  }

  /** Tells the runtime that the run was stopped. A failure is only a log line. */
  private cancelTurn(
    req: AdvanceRunRequest,
    runtime: AgentRuntime,
    thread: ThreadPointer,
  ): void {
    if (!runtime.cancel) return;
    const { externalConversationId, externalTaskId } = thread.current ?? {};
    void runtime
      .cancel({
        ...(externalConversationId !== undefined && { externalConversationId }),
        ...(externalTaskId !== undefined && { externalTaskId }),
        ...(req.agent.runtimeOptions !== undefined && {
          options: req.agent.runtimeOptions,
        }),
      })
      .catch(err => {
        this.deps.logger.warn('External runtime cancel failed', {
          sessionId: req.ctx.sessionId,
          runId: req.ctx.runId,
          runtimeId: thread.runtimeId,
          error: safeErrorSummary(err),
        });
      });
  }

  private async acquireRateLimit(
    runtimeId: string,
    signal: AbortSignal,
  ): Promise<void> {
    const config = this.deps.modelLimiter;
    if (!config?.requestsPerMinute) return;
    const key = `runtime:${runtimeId}`;
    for (;;) {
      const result = await config.limiter.tryAcquire(
        key,
        config.requestsPerMinute,
        this.deps.clock.now(),
      );
      if (result.acquired) return;
      const waitMs = Math.max(
        50,
        result.retryAt.getTime() - this.deps.clock.now().getTime(),
      );
      await abortableSleep(waitMs, signal);
      if (signal.aborted) return;
    }
  }
}

/** Tells the subscribers how the run ended. */
function* endRun(
  outcome: RunOutcome,
): Generator<HarnessEvent, RunOutcome, void> {
  yield { type: 'run.ended', outcome };
  return outcome;
}

function safeErrorSummary(error: unknown): string {
  if (error instanceof Error) {
    return error.name || 'Error';
  }
  return 'UnknownError';
}
