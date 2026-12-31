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

import type { Item, RunUsage, ToolCallItem } from '../../domain';
import type {
  ModelCallOutcome,
  ModelCallRecord,
  RunObserver,
  ToolCallRecord,
  ToolDeniedReason,
} from '../ports/RunObserver';
import type { AdvanceRunDeps, AdvanceRunRequest } from '../types';

/** The name of the reason the loop aborts its signal with at the deadline. */
const DEADLINE_REASON_NAME = 'TimeoutError';

/** The reason of the abort at the deadline of the run. */
export function deadlineReason(): Error {
  const reason = new Error('The working time of the run is used up.');
  reason.name = DEADLINE_REASON_NAME;
  return reason;
}

/**
 * How a model call that the signal aborted ended: the deadline of the run, or
 * the user.
 */
export function abortedOutcome(signal: AbortSignal): ModelCallOutcome {
  const reason: unknown = signal.reason;
  return reason instanceof Error && reason.name === DEADLINE_REASON_NAME
    ? 'timeout'
    : 'cancelled';
}

/** The HTTP status an error carries in `status` or `statusCode`, if it has one. */
export function errorStatusOf(error: unknown): number | undefined {
  const record = error as
    | { status?: unknown; statusCode?: unknown }
    | null
    | undefined;
  const status = record?.status ?? record?.statusCode;
  return typeof status === 'number' &&
    Number.isInteger(status) &&
    status >= 100 &&
    status <= 599
    ? status
    : undefined;
}

/** The tokens one model call reported. The cache counts are optional. */
export type ReportedUsage = {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
  cacheWriteTokens?: number;
};

/** The tokens of a `usage` chunk, or `undefined` when they are not counts. */
export function usageOf(chunk: {
  inputTokens: unknown;
  outputTokens: unknown;
  cachedInputTokens?: unknown;
  cacheWriteTokens?: unknown;
}): ReportedUsage | undefined {
  const count = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0;
  if (!count(chunk.inputTokens) || !count(chunk.outputTokens)) return undefined;
  return {
    inputTokens: chunk.inputTokens,
    outputTokens: chunk.outputTokens,
    ...(count(chunk.cachedInputTokens) && {
      cachedInputTokens: chunk.cachedInputTokens,
    }),
    ...(count(chunk.cacheWriteTokens) && {
      cacheWriteTokens: chunk.cacheWriteTokens,
    }),
  };
}

/**
 * Adds the tokens one model call reported to the usage of the run. A call that
 * reported none leaves the usage as it is, and so does a missing cache count.
 * When `options.recordLastInput` is true (conversation step calls, not
 * summaries), also updates `usage.lastInputTokens` to this single call's input
 * token count.
 */
export function countTokens(
  usage: RunUsage,
  reported: ReportedUsage | undefined,
  options?: { recordLastInput?: boolean },
): void {
  if (!reported) return;
  usage.inputTokens = (usage.inputTokens ?? 0) + reported.inputTokens;
  usage.outputTokens = (usage.outputTokens ?? 0) + reported.outputTokens;
  if (reported.cachedInputTokens !== undefined) {
    usage.cachedInputTokens =
      (usage.cachedInputTokens ?? 0) + reported.cachedInputTokens;
  }
  if (reported.cacheWriteTokens !== undefined) {
    usage.cacheWriteTokens =
      (usage.cacheWriteTokens ?? 0) + reported.cacheWriteTokens;
  }
  if (options?.recordLastInput) {
    usage.lastInputTokens = reported.inputTokens;
  }
}

/**
 * Gives a record to the observer. What the observer throws is ignored: a
 * measurement never changes a run.
 */
function tell(
  observer: RunObserver | undefined,
  send: (observer: RunObserver) => unknown,
): void {
  if (!observer) return;
  try {
    const returned = send(observer);
    // An observer written as an async function returns a promise; its
    // rejection must not become an unhandled one.
    if (
      typeof (returned as PromiseLike<unknown> | undefined)?.then === 'function'
    ) {
      Promise.resolve(returned).catch(() => {});
    }
  } catch {
    // The observer is the host's; its failure is not the run's.
  }
}

export function observeModelCall(
  deps: AdvanceRunDeps,
  req: AdvanceRunRequest,
  record: Omit<ModelCallRecord, 'sessionId' | 'runId' | 'agentId' | 'modelId'>,
): void {
  tell(deps.observer, observer =>
    observer.modelCall({
      sessionId: req.ctx.sessionId,
      runId: req.fence.runId,
      agentId: req.agent.id,
      ...(req.modelId !== undefined && { modelId: req.modelId }),
      ...record,
    }),
  );
}

/** What the loop knows of a result besides the item: why it was denied, how long it ran. */
export type ResultMeasure = {
  reason?: ToolDeniedReason;
  durationMs?: number;
  /**
   * The model named a tool that is not offered. The name is the model's
   * text, so the record says `unknown` instead.
   */
  unknownTool?: true;
};

/** The tool id of the record of a call to a tool that is not offered. */
const UNKNOWN_TOOL_ID = 'unknown';

/**
 * Gives the observer one record for each `tool_result` among `written`, with
 * the call it answers.
 */
export function observeResults(
  deps: AdvanceRunDeps,
  req: AdvanceRunRequest,
  written: readonly Item[],
  callOf: (
    callId: string,
  ) =>
    | Pick<ToolCallItem, 'step' | 'position' | 'toolId' | 'readOnly'>
    | undefined,
  measureOf: (callId: string) => ResultMeasure | undefined,
): void {
  if (!deps.observer) return;
  for (const item of written) {
    if (item.kind !== 'tool_result') continue;
    const call = callOf(item.callId);
    if (!call) continue;
    const measure = measureOf(item.callId);
    const record: ToolCallRecord = {
      sessionId: req.ctx.sessionId,
      runId: req.fence.runId,
      agentId: req.agent.id,
      step: call.step,
      position: call.position,
      callId: item.callId,
      toolId: measure?.unknownTool ? UNKNOWN_TOOL_ID : call.toolId,
      readOnly: call.readOnly === true,
      status: item.status,
      ...(item.status === 'denied' &&
        measure?.reason !== undefined && { reason: measure.reason }),
      ...(measure?.durationMs !== undefined && {
        durationMs: measure.durationMs,
      }),
      ...(item.truncated !== undefined && { truncated: item.truncated }),
    };
    tell(deps.observer, observer => observer.toolCall(record));
  }
}

/** Milliseconds from `start` to now, by the clock of the loop. */
export function msSince(deps: AdvanceRunDeps, start: number): number {
  return Math.max(0, deps.clock.now().getTime() - start);
}
