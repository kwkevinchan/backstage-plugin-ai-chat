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
  type Item,
  type ItemLog,
  type JsonObject,
  type JsonValue,
  type RunOutcome,
  type UserMessageBody,
} from '@kwkevinchan/ai-chat-harness';
import {
  ASYNC_TASK_CONTRACT_VERSION,
  ASYNC_TASK_KIND,
  type AsyncTaskSnapshot,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type {
  AgentRuntime,
  AgentRuntimeTurnInput,
  ExternalRuntimeEvent,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  redactFields,
  toolOutputLimits,
  type Principal,
  type ToolOutputRule,
} from '../domain';
import type {
  AttachmentStore,
  EntityReader,
  ExternalThread,
  ExternalThreadRepository,
  Logger,
  ModelCallLimiter,
} from './ports';

const EXTERNAL_RUNTIME_ERROR_MESSAGE =
  'The external agent could not complete the request.';
const DEFAULT_MAX_TOOL_OUTPUT_CHARS = 20_000;
const REDACTION_FAILED_MESSAGE = 'The output could not be redacted.';

export type ExternalRuntimeRunnerDeps = {
  runtimes: ReadonlyMap<string, AgentRuntime>;
  items: ItemLog;
  externalThreads: ExternalThreadRepository;
  attachments?: AttachmentStore;
  entities?: EntityReader;
  modelLimiter?: {
    limiter: ModelCallLimiter;
    requestsPerMinute?: number;
  };
  toolOutput?: {
    rules: readonly ToolOutputRule[];
    maxChars: number;
  };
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
      const outcome: RunOutcome = {
        status: 'failed',
        message: EXTERNAL_RUNTIME_ERROR_MESSAGE,
      };
      yield { type: 'run.ended', outcome };
      return outcome;
    }

    const existingThread = await this.deps.externalThreads.get(sessionId);
    let latestThread: ExternalThread | undefined = existingThread;
    let threadDirty = false;

    const onAbort = () => {
      if (!runtime.cancel) return;
      void runtime
        .cancel({
          ...(latestThread?.externalConversationId !== undefined && {
            externalConversationId: latestThread.externalConversationId,
          }),
          ...(latestThread?.externalTaskId !== undefined && {
            externalTaskId: latestThread.externalTaskId,
          }),
          ...(req.agent.runtimeOptions !== undefined && {
            options: req.agent.runtimeOptions,
          }),
        })
        .catch(err => {
          this.deps.logger.warn('External runtime cancel failed', {
            sessionId,
            runId,
            runtimeId,
            error: safeErrorSummary(err),
          });
        });
    };
    req.signal.addEventListener('abort', onAbort, { once: true });

    try {
      if (req.signal.aborted) {
        const outcome: RunOutcome = { status: 'cancelled' };
        yield { type: 'run.ended', outcome };
        return outcome;
      }

      await this.acquireRateLimit(runtimeId, req.signal);
      if (req.signal.aborted) {
        const outcome: RunOutcome = { status: 'cancelled' };
        yield { type: 'run.ended', outcome };
        return outcome;
      }

      const log = await this.deps.items.read(sessionId);
      const readUpToSeq = log.reduce((max, item) => Math.max(max, item.seq), 0);
      const userMessage = findLatestUserMessage(log);
      const isFirstTurn =
        !existingThread && !log.some(item => item.kind === 'agent_message');
      const turnInput = await this.buildTurnInput(
        req,
        userMessage,
        isFirstTurn,
        existingThread,
      );

      yield { type: 'step.started', step: 1 };

      let textDraftId: string | undefined;
      let textBuffer = '';
      let reasoningDraftId: string | undefined;
      let reasoningBuffer = '';
      const startedToolCalls = new Set<string>();
      let toolPosition = 0;
      let readMarked = false;
      let lastArtifactSummary: string | undefined;

      const eventState = {
        req,
        runtimeId,
        sessionId,
        readUpToSeq,
        startedToolCalls,
        markRead: () => {
          readMarked = true;
        },
        recordArtifactSummary: (summary: string) => {
          lastArtifactSummary = summary;
        },
        nextToolPosition: () => {
          const pos = toolPosition;
          toolPosition += 1;
          return pos;
        },
        getTextDraft: () => {
          if (!textDraftId) textDraftId = this.deps.ids.next();
          return textDraftId;
        },
        getReasoningDraft: () => {
          if (!reasoningDraftId) reasoningDraftId = this.deps.ids.next();
          return reasoningDraftId;
        },
        hasTextStarted: () => textDraftId !== undefined,
        hasReasoningStarted: () => reasoningDraftId !== undefined,
        appendText: (chunk: string) => {
          textBuffer += chunk;
        },
        appendReasoning: (chunk: string) => {
          reasoningBuffer += chunk;
        },
        updateThread: (patch: {
          externalConversationId?: string;
          externalTaskId?: string;
          awaitingInput?: boolean;
          state?: Record<string, unknown>;
        }) => {
          latestThread = {
            sessionId,
            runtimeId,
            externalConversationId:
              patch.externalConversationId ??
              latestThread?.externalConversationId,
            externalTaskId:
              patch.externalTaskId ?? latestThread?.externalTaskId,
            awaitingInput:
              patch.awaitingInput ?? latestThread?.awaitingInput ?? false,
            state: patch.state ?? latestThread?.state,
            updatedAt: this.deps.clock.now().toISOString(),
          };
          threadDirty = true;
        },
      };

      const flushReasoning = async (): Promise<Item | undefined> => {
        if (!reasoningBuffer) return undefined;
        const [item] = await this.deps.items.append(
          sessionId,
          [{ kind: 'reasoning', text: reasoningBuffer, readUpToSeq }],
          req.fence,
        );
        reasoningBuffer = '';
        return item;
      };

      const flushText = async (): Promise<Item | undefined> => {
        if (!textBuffer) return undefined;
        const [item] = await this.deps.items.append(
          sessionId,
          [{ kind: 'agent_message', text: textBuffer, readUpToSeq }],
          req.fence,
        );
        readMarked = true;
        textBuffer = '';
        return item;
      };

      for await (const event of runtime.runTurn(turnInput)) {
        if (req.signal.aborted) {
          const outcome: RunOutcome = { status: 'cancelled' };
          yield { type: 'run.ended', outcome };
          return outcome;
        }

        const handled = await this.handleEvent(event, eventState);

        for (const out of handled.events) {
          yield out;
        }

        if (handled.asyncTaskHandoff) {
          break;
        }
      }

      if (reasoningBuffer) {
        const draftId = reasoningDraftId;
        const item = await flushReasoning();
        if (item) yield { type: 'item.completed', draftId, item };
      }

      if (textBuffer) {
        const draftId = textDraftId;
        const item = await flushText();
        if (item) yield { type: 'item.completed', draftId, item };
      }

      if (!readMarked && readUpToSeq > 0) {
        if (lastArtifactSummary !== undefined) {
          const [item] = await this.deps.items.append(
            sessionId,
            [{ kind: 'agent_message', text: lastArtifactSummary, readUpToSeq }],
            req.fence,
          );
          readMarked = true;
          if (item) yield { type: 'item.completed', item };
        } else {
          if (threadDirty && latestThread) {
            await this.deps.externalThreads.upsert(latestThread);
          }
          yield { type: 'step.ended', step: 1 };
          const outcome: RunOutcome = {
            status: 'failed',
            message: EXTERNAL_RUNTIME_ERROR_MESSAGE,
          };
          yield { type: 'run.ended', outcome };
          return outcome;
        }
      }

      if (threadDirty && latestThread) {
        await this.deps.externalThreads.upsert(latestThread);
      }

      yield { type: 'step.ended', step: 1 };
      const outcome: RunOutcome = { status: 'completed' };
      yield { type: 'run.ended', outcome };
      return outcome;
    } catch (error) {
      if (error instanceof LeaseLost) throw error;
      if (req.signal.aborted) {
        const outcome: RunOutcome = { status: 'cancelled' };
        yield { type: 'run.ended', outcome };
        return outcome;
      }
      this.deps.logger.error('External agent runtime turn failed', {
        sessionId,
        runId,
        agentId: req.agent.id,
        runtimeId,
        error: safeErrorSummary(error),
      });
      const outcome: RunOutcome = {
        status: 'failed',
        message: EXTERNAL_RUNTIME_ERROR_MESSAGE,
        cause: error,
      };
      yield { type: 'run.ended', outcome };
      return outcome;
    } finally {
      req.signal.removeEventListener('abort', onAbort);
    }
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
      await waitFor(waitMs, signal);
      if (signal.aborted) return;
    }
  }

  private async buildTurnInput(
    req: AdvanceRunRequest,
    userMessage: (Item & UserMessageBody) | undefined,
    isFirstTurn: boolean,
    thread: ExternalThread | undefined,
  ): Promise<AgentRuntimeTurnInput> {
    const principal = req.ctx.principal as Principal;
    const { sessionId, runId, page, sessionEntityRef } = req.ctx;
    let entitySummary: string | undefined;
    if (sessionEntityRef && this.deps.entities) {
      try {
        const entity = await this.deps.entities.read(
          sessionEntityRef,
          principal,
        );
        if (entity) {
          const parts = [
            entity.title ?? sessionEntityRef,
            entity.description,
          ].filter(Boolean);
          if (parts.length > 0) entitySummary = parts.join(' — ');
        }
      } catch {
        // Best-effort entity summary; never block the turn.
      }
    }

    const references = userMessage?.references
      ?.map(ref => {
        if (ref.kind === 'entity') {
          const summary = ref.readable
            ? [ref.entity.title ?? ref.entityRef, ref.entity.description]
                .filter(Boolean)
                .join(' — ')
            : ref.entityRef;
          return { ref: ref.entityRef, summary };
        }
        return {
          ref: ref.title ?? ref.url ?? 'snippet',
          summary: ref.text,
        };
      })
      .filter(ref => ref.summary.length > 0);

    const attachments =
      userMessage?.attachments && this.deps.attachments
        ? userMessage.attachments.map(att => ({
            id: att.id,
            mediaType: att.mediaType,
            bytes: async () => {
              const stored = await this.deps.attachments!.get(
                sessionId,
                att.id,
                { signal: req.signal },
              );
              return Buffer.from(stored.bytes);
            },
          }))
        : undefined;

    return {
      sessionId,
      runId,
      agentId: req.agent.id,
      message: {
        text: userMessage?.text ?? '',
        ...(attachments && attachments.length > 0 && { attachments }),
      },
      isFirstTurn,
      context: {
        userEntityRef: principal.userRef,
        ...(sessionEntityRef !== undefined && { sessionEntityRef }),
        ...(page !== undefined && { page }),
        ...(entitySummary !== undefined && { entitySummary }),
        ...(references && references.length > 0 && { references }),
      },
      ...(thread && {
        thread: {
          ...(thread.externalConversationId !== undefined && {
            externalConversationId: thread.externalConversationId,
          }),
          ...(thread.externalTaskId !== undefined && {
            externalTaskId: thread.externalTaskId,
          }),
          awaitingInput: thread.awaitingInput,
          ...(thread.state !== undefined && { state: thread.state }),
        },
      }),
      ...(req.agent.runtimeOptions !== undefined && {
        options: req.agent.runtimeOptions,
      }),
      signal: req.signal,
    };
  }

  private async handleEvent(
    event: ExternalRuntimeEvent,
    state: {
      req: AdvanceRunRequest;
      runtimeId: string;
      sessionId: string;
      readUpToSeq: number;
      startedToolCalls: Set<string>;
      markRead: () => void;
      recordArtifactSummary: (summary: string) => void;
      nextToolPosition: () => number;
      getTextDraft: () => string;
      getReasoningDraft: () => string;
      hasTextStarted: () => boolean;
      hasReasoningStarted: () => boolean;
      appendText: (chunk: string) => void;
      appendReasoning: (chunk: string) => void;
      updateThread: (patch: {
        externalConversationId?: string;
        externalTaskId?: string;
        awaitingInput?: boolean;
        state?: Record<string, unknown>;
      }) => void;
    },
  ): Promise<{ events: HarnessEvent[]; asyncTaskHandoff?: boolean }> {
    const out: HarnessEvent[] = [];

    switch (event.type) {
      case 'text.delta': {
        if (!event.text) return { events: out };
        const started = state.hasTextStarted();
        const draftId = state.getTextDraft();
        if (!started) {
          out.push({ type: 'item.started', draftId, kind: 'agent_message' });
        }
        state.appendText(event.text);
        out.push({ type: 'item.delta', draftId, text: event.text });
        return { events: out };
      }

      case 'reasoning.delta': {
        if (!event.text) return { events: out };
        const started = state.hasReasoningStarted();
        const draftId = state.getReasoningDraft();
        if (!started) {
          out.push({ type: 'item.started', draftId, kind: 'reasoning' });
        }
        state.appendReasoning(event.text);
        out.push({ type: 'item.delta', draftId, text: event.text });
        return { events: out };
      }

      case 'tool.progress': {
        const callId = event.callId || this.deps.ids.next();
        if (!state.startedToolCalls.has(callId)) {
          state.startedToolCalls.add(callId);
          const input = toJsonObject(event.input);
          const [callItem] = await this.deps.items.append(
            state.sessionId,
            [
              {
                kind: 'tool_call',
                callId,
                toolId: event.toolName,
                input,
                schemaHash: '',
                readOnly: true,
                policy: 'allow',
                step: 1,
                position: state.nextToolPosition(),
                readUpToSeq: state.readUpToSeq,
              },
            ],
            state.req.fence,
          );
          state.markRead();
          out.push({
            type: 'item.started',
            draftId: callId,
            kind: 'tool_call',
          });
          out.push({ type: 'item.completed', draftId: callId, item: callItem });
        }
        if (event.status === 'completed' || event.status === 'failed') {
          const sanitized = this.sanitizeOutput(event.toolName, event.output);
          const [resultItem] = await this.deps.items.append(
            state.sessionId,
            [
              {
                kind: 'tool_result',
                callId,
                status:
                  event.status === 'failed' || sanitized.failed
                    ? 'error'
                    : 'ok',
                ...(sanitized.output !== undefined && {
                  output: sanitized.output,
                }),
                ...(sanitized.truncated && { truncated: true }),
                ...(sanitized.message !== undefined && {
                  message: sanitized.message,
                }),
              },
            ],
            state.req.fence,
          );
          out.push({ type: 'item.completed', item: resultItem });
        }
        return { events: out };
      }

      case 'artifact': {
        const sanitized = this.sanitizeOutput(
          `${state.runtimeId}:artifact`,
          event.data,
        );
        const header = event.name
          ? `Artifact: ${event.name}${
              event.mimeType ? ` (${event.mimeType})` : ''
            }`
          : 'Artifact';
        let body: string;
        if (sanitized.failed) {
          body = REDACTION_FAILED_MESSAGE;
        } else if (typeof sanitized.output === 'string') {
          body = sanitized.output;
        } else {
          body = JSON.stringify(sanitized.output ?? null);
        }
        const text = `${header}\n${body}`;
        const [noteItem] = await this.deps.items.append(
          state.sessionId,
          [{ kind: 'note', text }],
          state.req.fence,
        );
        state.recordArtifactSummary(text);
        out.push({ type: 'item.completed', item: noteItem });
        return { events: out };
      }

      case 'thread.state': {
        state.updateThread(event);
        return { events: out };
      }

      case 'async.task': {
        const now = this.deps.clock.now().toISOString();
        const callId = this.deps.ids.next();
        const toolId = `${state.runtimeId}:dispatch-task`;
        const snapshot: AsyncTaskSnapshot = {
          version: ASYNC_TASK_CONTRACT_VERSION,
          kind: ASYNC_TASK_KIND,
          sourceId: event.source,
          sessionId: state.sessionId,
          taskId: event.taskId,
          status: event.status,
          ...(event.detailUrl !== undefined && { detailUrl: event.detailUrl }),
          ...(event.summary !== undefined && { summary: event.summary }),
          ...(event.ids !== undefined && {
            ids: event.ids,
            ...(event.ids.workflowId !== undefined && {
              workflowId: event.ids.workflowId,
            }),
            ...(event.ids.runId !== undefined && { runId: event.ids.runId }),
            ...(event.ids.namespace !== undefined && {
              namespace: event.ids.namespace,
            }),
          }),
          createdAt: now,
          updatedAt: now,
        };
        const [callItem, resultItem] = await this.deps.items.append(
          state.sessionId,
          [
            {
              kind: 'tool_call',
              callId,
              toolId,
              input: { source: event.source, taskId: event.taskId },
              schemaHash: '',
              readOnly: true,
              policy: 'allow',
              step: 1,
              position: state.nextToolPosition(),
              readUpToSeq: state.readUpToSeq,
            },
            {
              kind: 'tool_result',
              callId,
              status: 'ok',
              output: snapshot as unknown as JsonValue,
            },
          ],
          state.req.fence,
        );
        state.markRead();
        out.push({ type: 'item.started', draftId: callId, kind: 'tool_call' });
        out.push({ type: 'item.completed', draftId: callId, item: callItem });
        out.push({ type: 'item.completed', item: resultItem });
        return { events: out, asyncTaskHandoff: true };
      }

      default:
        return { events: out };
    }
  }

  private sanitizeOutput(
    toolName: string,
    raw: unknown,
  ): {
    output?: JsonValue;
    truncated?: boolean;
    message?: string;
    failed?: boolean;
  } {
    if (raw === undefined) return {};
    const json = toJsonValue(raw);
    const rules = this.deps.toolOutput?.rules ?? [];
    const maxChars =
      this.deps.toolOutput?.maxChars ?? DEFAULT_MAX_TOOL_OUTPUT_CHARS;
    const limits = toolOutputLimits(toolName, rules, maxChars);

    let redacted: JsonValue;
    try {
      redacted = redactFields(json, limits.redact);
    } catch {
      return { failed: true, message: REDACTION_FAILED_MESSAGE };
    }

    const serialized =
      typeof redacted === 'string' ? redacted : JSON.stringify(redacted);
    if (serialized.length <= limits.maxChars) {
      return { output: redacted };
    }
    return {
      output: `${serialized.slice(0, limits.maxChars)}… [truncated]`,
      truncated: true,
      message: `Output was truncated to ${limits.maxChars} characters.`,
    };
  }
}

function findLatestUserMessage(
  items: readonly Item[],
): (Item & UserMessageBody) | undefined {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.kind === 'user_message') {
      return item as Item & UserMessageBody;
    }
  }
  return undefined;
}

function toJsonObject(value: unknown): JsonObject {
  const json = toJsonValue(value);
  if (json && typeof json === 'object' && !Array.isArray(json)) {
    return json;
  }
  return {};
}

function toJsonValue(value: unknown): JsonValue {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  try {
    return JSON.parse(JSON.stringify(value)) as JsonValue;
  } catch {
    return String(value);
  }
}

function safeErrorSummary(error: unknown): string {
  if (error instanceof Error) {
    return error.name || 'Error';
  }
  return 'UnknownError';
}

function waitFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      resolve();
    }
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
