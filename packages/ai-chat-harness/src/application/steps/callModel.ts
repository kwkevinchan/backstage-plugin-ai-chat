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
  baseSystemPromptOf,
  modelInputOf,
  planSummary,
  unreadInserted,
  type Item,
  type ModelInput,
  type RunUsage,
} from '../../domain';
import type { HarnessEvent, RunOutcome } from '../events';
import {
  failureReasonOf,
  modelFailureMessage,
  type ModelFailureReason,
} from '../modelFailure';
import type { ItemDraft } from '../ports/ItemLog';
import type { ModelFinishReason } from '../ports/ModelClient';
import type { ModelCallRecord } from '../ports/RunObserver';
import {
  collectAllToolIds,
  computeToolLoadingRecord,
} from '../toolLoading/revealedTools';
import type { AdvanceRunDeps, AdvanceRunRequest } from '../types';
import { untilAborted } from './abortable';
import { classifyCalls, type ClassifiedCall } from './classifyToolCall';
import {
  abortedOutcome,
  countTokens,
  errorStatusOf,
  msSince,
  observeModelCall,
  observeResults,
} from './observe';
import { prepareStep } from './prepareStep';
import {
  emptyAnswer,
  readModelStream,
  type ModelAnswer,
} from './readModelStream';
import { summarize } from './summarize';

/** What one model call left: how many calls the model asked for, or an end. */
type CallModelResult = {
  toolCallsRequested: number;
  /** Set when the run ends here. */
  outcome?: RunOutcome;
  /** The summary failed: the loop does not try again in this call. */
  summaryFailed?: true;
  /**
   * What the model input left out, as a key (`earlier`, `steps`, both joined
   * with a comma, or empty). The loop passes it back as `trimmed` of the next
   * call, so the same notice is not sent at every step.
   */
  trimmed?: string;
  /** The call ended while it made the summary, before a step began. */
  noStep?: true;
};

/**
 * One model call: sends the model input, turns the answer into events, and
 * writes the answer to the log in one append, the reasoning and the text
 * first (D-17).
 *
 * - `callId` comes from the `IdGenerator`, never from the model, and is taken
 *   when the call arrives: it is the `draftId` of the call in the events. The
 *   id of the model is the `modelCallId` of `item.started`.
 * - The policy of a call is always `decidePolicy` of the descriptor and the
 *   settings of the request.
 * - A call that cannot run gets its `tool_result` in the same append: `invalid`
 *   for an unknown tool, for input that is not an object, or for input that
 *   fails the schema (T-05; no approval is asked); `denied` when the policy
 *   says deny, and `denied` with the message "tool call limit" for every call
 *   beyond the calls the run may still make (H-05), or "tool call limit per
 *   step" for every call beyond `maxToolCallsPerStep` (P-05). Both count as
 *   requested calls of the run. A call that has its result
 *   at once is stored with policy `ask` when it was refused, as the item type
 *   has no `deny`; the result closes it.
 * - The reasoning the model sent (`reasoning` chunks) is written as one
 *   `reasoning` item before the text, in the same append, for the reader of
 *   the session (D-33). Opaque `providerMetadata` on those chunks is stored
 *   with the item and sent back only inside the same turn. Blank reasoning is
 *   not an item. The `providerMetadata` of a `tool_call` chunk is stored with
 *   its item, with the same rule.
 * - A model call with neither text nor calls writes nothing and fails the
 *   run, its reasoning included: asking again would give the same input.
 * - Each item of the model output has `readUpToSeq`: the largest `seq` of the
 *   log as the loop read it for this call (`items`). The summary this call may
 *   write is not counted: a message inserted while it was made is not read.
 * - `message.read` is sent, before `step.started`, for each inserted message
 *   this call is the first to give to the model (`unreadInserted(items)`).
 * - Every step offers the built-in `update_plan` with the other tools (X-06).
 *   The current plan comes into the context through the context provider
 *   `plan` (`planContextProvider`), like every other provider: after the
 *   `beforeModelCall` hooks, before the budget is checked (X-03). Provider
 *   text is a message after the newest messages, not part of the system
 *   prefix. The first
 *   step of a run of an agent with `planning: 'required'` offers only
 *   `update_plan`; a call of another tool there is `invalid` (X-07).
 * - When the input would be over the budget even with the old tool outputs
 *   shortened, the old steps are summarized first (`summarize`; H-09), unless
 *   `summarize` is false. The summary is not a step. If it fails, the model is
 *   called anyway with the old steps left out, and the result says so.
 * - The tokens each model call reports, the summary's included, are added to
 *   `usage` (the caller stores it with the run).
 * - After `step.started` and before the model is called, the record of the
 *   input (what the log cannot give again, D-34) goes to `modelInputs`, and
 *   the call waits for it.
 */
export async function* callModel(
  deps: AdvanceRunDeps,
  req: AdvanceRunRequest,
  items: readonly Item[],
  usage: RunUsage,
  opts: { summarize: boolean; trimmed?: string },
): AsyncGenerator<HarnessEvent, CallModelResult> {
  // `usage.stepsUsed` already counts the steps the log shows for this run.
  const step = usage.stepsUsed + 1;
  const prepared = await prepareStep(deps, req, items, step);
  if ('status' in prepared) {
    return { toolCallsRequested: 0, outcome: prepared, noStep: true };
  }
  const { tools, native, provided, extra } = prepared;

  let current = items;
  let summaryFailed = false;
  const plan = opts.summarize
    ? planSummary(items, req.agent, extra, req.budget)
    : undefined;
  if (plan) {
    const made = yield* summarize(deps, req, plan, step, usage);
    let stopped = made.status === 'aborted';
    if (made.status === 'written') {
      current = [...items, made.item];
      // The summary took time: a stop request that came in meanwhile counts.
      stopped = (await deps.run.heartbeat(req.fence)).cancelRequested;
    }
    if (stopped) {
      return {
        toolCallsRequested: 0,
        outcome: { status: 'cancelled' },
        noStep: true,
      };
    }
    summaryFailed = made.status === 'failed';
  }
  const {
    input,
    trimmed,
    size: context,
    layout,
  } = modelInputOf(current, req.agent, extra, req.budget);
  const streamInput: ModelInput = tools.onDemand
    ? { ...input, allToolIds: collectAllToolIds(tools.offered, current) }
    : input;
  const toolLoading = tools.onDemand
    ? computeToolLoadingRecord({
        baseOffered: tools.base,
        onDemandCount: tools.onDemand.tools.length,
        nativeTools: input.tools,
        revealedCount: native.revealedCount,
        evictedCount: native.evictedCount,
        directoryText: prepared.directory,
      })
    : undefined;
  const parts = [
    ...(trimmed.earlier ? (['earlier'] as const) : []),
    ...(trimmed.steps ? (['steps'] as const) : []),
  ];
  const trimmedKey = parts.join(',');
  // Only a change is reported: the same parts at every step would repeat the
  // notice on the screen.
  if (parts.length > 0 && trimmedKey !== (opts.trimmed ?? '')) {
    yield { type: 'context.trimmed', parts };
  }

  // What the log holds now is what this call reads. Items that arrive later
  // are for the next call, whatever the summary or the model take in between.
  const readUpToSeq = items.reduce((max, item) => Math.max(max, item.seq), 0);
  for (const message of unreadInserted(items)) {
    yield { type: 'message.read', item: message };
  }

  yield { type: 'step.started', step };
  const { instructions, planNotice } = prepared;
  await deps.modelInputs?.record(
    req.ctx.sessionId,
    {
      step,
      system: baseSystemPromptOf(req.agent, deps.prompts),
      instructions: [...instructions, ...planNotice],
      ...(provided.prefixText !== undefined && {
        prefixProvided: provided.prefixText,
      }),
      ...(provided.text !== undefined && { provided: provided.text }),
      ...(extra.boundaryNonce !== undefined && {
        boundaryNonce: extra.boundaryNonce,
      }),
      tools: input.tools,
      layout:
        planNotice.length > 0
          ? { ...layout, staticInstructions: instructions.length }
          : layout,
    },
    req.fence,
  );

  const answer = emptyAnswer();
  const startedAt = deps.clock.now().getTime();
  const observe = (
    outcome: ModelCallRecord['outcome'],
    errorStatus?: number,
  ) => {
    countTokens(usage, answer.usage, { recordLastInput: true });
    observeModelCall(deps, req, {
      purpose: 'step',
      step,
      durationMs: msSince(deps, startedAt),
      outcome,
      ...(answer.finishReason !== undefined && {
        finishReason: answer.finishReason,
      }),
      ...(errorStatus !== undefined && { errorStatus }),
      ...answer.usage,
      toolCallsRequested: answer.calls.length,
      context,
      ...(provided.providers.length > 0 && { providers: provided.providers }),
      ...(toolLoading !== undefined && { toolLoading }),
    });
  };
  try {
    // A client that does not look at the signal must not keep the run going.
    const chunks = untilAborted(
      req.model.stream(streamInput, {
        signal: req.signal,
        sessionId: req.ctx.sessionId,
        runId: req.ctx.runId,
        ...(req.reasoningEffort !== undefined && {
          reasoningEffort: req.reasoningEffort,
        }),
      }),
      req.signal,
    );
    yield* readModelStream(chunks, deps.ids, answer);
  } catch (error) {
    if (!req.signal.aborted) {
      observe('failed', errorStatusOf(error));
      return {
        toolCallsRequested: 0,
        outcome: failedOutcome(failureReasonOf(error), error),
      };
    }
  }
  if (req.signal.aborted) {
    observe(abortedOutcome(req.signal));
    return { toolCallsRequested: 0, outcome: { status: 'cancelled' } };
  }

  const cutOff = cutOffReason(answer.finishReason);
  // Nothing to keep: a cut-off answer fails, and so does an empty one.
  if (answer.message.text.trim().length === 0 && answer.calls.length === 0) {
    const reason: ModelFailureReason = cutOff ?? 'empty';
    observe(cutOff ? 'failed' : 'empty');
    yield { type: 'step.ended', step };
    return {
      toolCallsRequested: 0,
      outcome: {
        status: 'failed',
        message: modelFailureMessage(reason),
        reason,
      },
    };
  }
  observe(cutOff ? 'truncated' : 'ok');

  const classified = await classifyCalls(deps, req, prepared, answer.calls, {
    step,
    remaining: Math.max(0, req.limits.maxToolCallsPerRun - usage.toolCallsUsed),
    cutOff: cutOff !== undefined,
  });
  // Classifying awaits the validation, so the signal may have aborted since.
  if (!classified || req.signal.aborted) {
    return { toolCallsRequested: 0, outcome: { status: 'cancelled' } };
  }

  const entries = entriesOf(answer, classified, readUpToSeq);
  const written = await deps.items.append(
    req.ctx.sessionId,
    entries.map(entry => entry.draft),
    req.fence,
  );
  const byCallId = new Map(classified.map(call => [call.body.callId, call]));
  observeResults(
    deps,
    req,
    written,
    callId => byCallId.get(callId)?.body,
    callId => byCallId.get(callId)?.measure,
  );
  for (let i = 0; i < written.length; i++) {
    const { draftId } = entries[i];
    yield {
      type: 'item.completed',
      ...(draftId ? { draftId } : {}),
      item: written[i],
    };
  }
  yield { type: 'step.ended', step };
  return {
    toolCallsRequested: answer.calls.length,
    ...(cutOff
      ? { outcome: { status: 'completed', endReason: cutOff } }
      : { trimmed: trimmedKey }),
    ...(summaryFailed ? { summaryFailed: true as const } : {}),
  };
}

type Entry = { draft: ItemDraft; draftId?: string };

/**
 * What one answer writes to the log, in order: the reasoning, the text, the
 * calls, then the results of the calls that cannot run.
 */
function entriesOf(
  { message, reasoning }: ModelAnswer,
  classified: readonly ClassifiedCall[],
  readUpToSeq: number,
): Entry[] {
  const entries: Entry[] = [];
  const { providerMetadata } = reasoning;
  // Reasoning that is sealed (metadata without text) is kept as well.
  if (reasoning.text.trim().length > 0 || providerMetadata !== undefined) {
    entries.push({
      draft: {
        kind: 'reasoning',
        text: reasoning.text,
        readUpToSeq,
        ...(providerMetadata && { providerMetadata }),
      },
      draftId: reasoning.draftId,
    });
  }
  if (message.text.trim().length > 0) {
    entries.push({
      draft: { kind: 'agent_message', text: message.text, readUpToSeq },
      draftId: message.draftId,
    });
  }
  for (const { body } of classified) {
    entries.push({ draft: { ...body, readUpToSeq }, draftId: body.callId });
  }
  for (const { result } of classified) {
    if (result) entries.push({ draft: result });
  }
  return entries;
}

/** `length` and `content_filter` cut the answer off. Anything else does not. */
function cutOffReason(
  reason: ModelFinishReason | undefined,
): 'output_limit' | 'content_filter' | undefined {
  if (reason === 'length') return 'output_limit';
  if (reason === 'content_filter') return 'content_filter';
  return undefined;
}

function failedOutcome(
  reason: ModelFailureReason | undefined,
  cause: unknown,
): RunOutcome {
  if (!reason) {
    return { status: 'failed', message: 'The model call failed.', cause };
  }
  return {
    status: 'failed',
    message: modelFailureMessage(reason),
    reason,
    cause,
  };
}
