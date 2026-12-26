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
  decidePolicy,
  modelInputOf,
  planSummary,
  unreadInserted,
  type Item,
  type ItemBody,
  type JsonObject,
  type JsonValue,
  type ModelInput,
  type RunUsage,
  type ToolCallBody,
  type ToolDescriptor,
  type ToolResultBody,
} from '../../domain';
import { sortToolsById } from '../../domain/modelInput/tools';
import type { HarnessEvent, RunOutcome } from '../events';
import {
  failureReasonOf,
  modelFailureMessage,
  type ModelFailureReason,
} from '../modelFailure';
import type { Skill, StepContext } from '../ports/extensions';
import type { ItemDraft } from '../ports/ItemLog';
import type { ModelFinishReason } from '../ports/ModelClient';
import type { ModelCallRecord, ToolDeniedReason } from '../ports/RunObserver';
import type { ValidationResult } from '../ports/ToolGateway';
import type { AdvanceRunDeps, AdvanceRunRequest } from '../types';
import {
  runBeforeModelCall,
  runBeforeToolCall,
  toolCallFromParts,
} from './hooks';
import {
  loadSkillDescriptor,
  resolveStepSkills,
  skillsContextBlock,
  validateLoadSkillInput,
} from './skills';
import { runContextProviders } from './contextProviders';
import {
  PLAN_FIRST_NOTICE,
  updatePlanDescriptor,
  validateUpdatePlanInput,
} from './plan';
import {
  describePortalDescriptor,
  validateDescribePortalInput,
} from './portal';
import {
  readCurrentPageDescriptor,
  validateReadCurrentPageInput,
} from './readCurrentPage';
import { buildToolDirectory } from '../toolLoading/directory';
import {
  loadToolsDescriptor,
  validateLoadToolsInput,
} from '../toolLoading/loadTools';
import {
  collectAllToolIds,
  computeToolLoadingRecord,
  partitionToolsForLoading,
  resolvePagePromotedTools,
  resolveRevealedTools,
} from '../toolLoading/revealedTools';
import {
  DESCRIBE_PORTAL_TOOL_ID,
  LOAD_SKILL_TOOL_ID,
  LOAD_TOOLS_TOOL_ID,
  READ_CURRENT_PAGE_TOOL_ID,
  UPDATE_PLAN_TOOL_ID,
} from '../builtInToolIds';
import {
  abortedOutcome,
  countTokens,
  errorStatusOf,
  msSince,
  observeModelCall,
  observeResults,
  usageOf,
  type ResultMeasure,
} from './observe';
import { settle, untilAborted } from './abortable';
import { stepContextOf } from './stepContext';
import { summarize } from './summarize';

/** Written on a tool call the model made in an answer that was cut off. */
const CUT_OFF_TOOL_MESSAGE =
  'The answer was cut off, so this call did not run.';

const FINISH_REASONS: ReadonlySet<string> = new Set([
  'stop',
  'length',
  'content_filter',
  'tool_calls',
  'other',
]);

/** What one model call left: how many calls the model asked for, or an end. */
export type CallModelResult = {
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

type RequestedCall = {
  /** The id of the call in the log, also the `draftId` in the events. */
  callId: string;
  modelCallId: string;
  toolId: string;
  input: JsonValue;
  providerMetadata?: JsonObject;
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
  const stepCtx = stepContextOf(req, step);
  const before = await runBeforeModelCall(deps.extensions, stepCtx);
  if (!before.ok) {
    return {
      toolCallsRequested: 0,
      outcome: before.aborted
        ? { status: 'cancelled' }
        : {
            status: 'failed',
            message: 'The model call failed.',
            cause: before.error,
          },
      noStep: true,
    };
  }
  const activeSkills = await resolveStepSkills(
    req.agent,
    deps.extensions,
    stepCtx,
  );
  if (activeSkills === undefined) {
    return {
      toolCallsRequested: 0,
      outcome: { status: 'cancelled' },
      noStep: true,
    };
  }
  // The gateway may not look at the signal: stop waiting for it on an abort.
  const listed = await settle(
    () => deps.tools.list(req.ctx, { signal: req.signal }),
    req.signal,
  );
  if (listed.aborted) {
    return {
      toolCallsRequested: 0,
      outcome: { status: 'cancelled' },
      noStep: true,
    };
  }
  if (!listed.ok) throw listed.error;
  const portalTool = req.describePortal
    ? describePortalDescriptor()
    : undefined;
  const readCurrentPageTool =
    req.readCurrentPageEnabled === true
      ? readCurrentPageDescriptor()
      : undefined;
  const externalTools = listed.value.filter(
    tool =>
      tool.id !== portalTool?.id &&
      tool.id !== READ_CURRENT_PAGE_TOOL_ID &&
      tool.id !== LOAD_SKILL_TOOL_ID &&
      tool.id !== UPDATE_PLAN_TOOL_ID &&
      tool.id !== LOAD_TOOLS_TOOL_ID,
  );
  const loadSkillTool =
    activeSkills.length > 0 ? loadSkillDescriptor(activeSkills) : undefined;
  const loadSkillOffered =
    loadSkillTool !== undefined &&
    decidePolicy(loadSkillTool, req.policy) !== 'deny';
  const planTool = updatePlanDescriptor();
  // An agent that plans first gets only `update_plan` in the first step of a
  // run (X-07); a call of another tool in that step is refused.
  const planFirst = req.agent.planning === 'required' && step === 1;
  const baseAvailable = planFirst
    ? [planTool]
    : [
        ...externalTools,
        ...(loadSkillTool ? [loadSkillTool] : []),
        ...(portalTool ? [portalTool] : []),
        ...(readCurrentPageTool ? [readCurrentPageTool] : []),
        planTool,
      ];
  // A tool the policy denies is not offered to the model.
  const baseOffered = baseAvailable.filter(
    tool => decidePolicy(tool, req.policy) !== 'deny',
  );
  const loadToolsTool = loadToolsDescriptor();
  const loadToolsAllowed =
    !planFirst &&
    req.toolLoading !== undefined &&
    decidePolicy(loadToolsTool, req.policy) !== 'deny';
  const partition = loadToolsAllowed
    ? partitionToolsForLoading(baseOffered, req.toolLoading)
    : { active: false, alwaysNative: baseOffered, onDemand: [] };
  const progressiveActive = loadToolsAllowed && partition.active;
  const available = progressiveActive
    ? [...baseAvailable, loadToolsTool]
    : baseAvailable;
  const byId = new Map(available.map(tool => [tool.id, tool]));
  const offered = progressiveActive
    ? [...baseOffered, loadToolsTool]
    : baseOffered;
  const planOffered = offered.includes(planTool);
  const firstStepNote = planOffered
    ? `Only ${UPDATE_PLAN_TOOL_ID} is available in this step: write the plan first.`
    : 'No tool is available in this step.';
  const provided = await runContextProviders(
    deps.extensions,
    stepCtx,
    deps.prompts,
  );
  if (provided.aborted) {
    return {
      toolCallsRequested: 0,
      outcome: { status: 'cancelled' },
      noStep: true,
    };
  }
  const onDemandById = progressiveActive
    ? new Map(partition.onDemand.map(tool => [tool.id, tool]))
    : undefined;
  let revealedSourceItems = items;
  if (
    progressiveActive &&
    onDemandById &&
    items.some(item => item.kind === 'summary')
  ) {
    // `items` was read with `fromLatestSummary: true`, which omits earlier
    // `load_tools` / `load_skill` results covered by the summary. Read the
    // full log only when a summary is present so revealed tools survive
    // summaries across subsequent turns and retries.
    revealedSourceItems = await deps.items.read(req.ctx.sessionId);
  }
  const revealedResult =
    progressiveActive && onDemandById
      ? resolveRevealedTools(
          revealedSourceItems,
          onDemandById,
          req.budget,
          req.toolLoading,
        )
      : undefined;
  const pagePromotedTools =
    progressiveActive && onDemandById
      ? resolvePagePromotedTools(
          items,
          onDemandById,
          revealedResult?.revealed ?? [],
        )
      : [];
  const nativeTools = progressiveActive
    ? [
        ...sortToolsById([...partition.alwaysNative, loadToolsTool]),
        ...(revealedResult?.revealed ?? []),
        ...pagePromotedTools,
      ]
    : offered;
  const nativeToolIds = new Set(nativeTools.map(tool => tool.id));
  const directoryBlock = progressiveActive
    ? buildToolDirectory({
        onDemand: partition.onDemand,
        skills: loadSkillOffered ? activeSkills : [],
        matchToolPattern: req.toolLoading!.matchToolPattern,
        hints: req.toolLoading!.hints,
        prompts: deps.prompts,
      })
    : '';
  // Skills and the static tool directory stay in the system prefix. The
  // plan-first note is step-dependent, so it joins the provider text in the
  // trailing message instead.
  const staticInstructions = [
    ...(loadSkillOffered && !planFirst
      ? [
          skillsContextBlock(
            activeSkills,
            deps.prompts,
            progressiveActive
              ? {
                  offered: baseOffered,
                  matchToolPattern: req.toolLoading!.matchToolPattern,
                }
              : undefined,
          ),
        ]
      : []),
    ...(directoryBlock.length > 0 ? [directoryBlock] : []),
  ];
  const planNotice = planFirst && planOffered ? [PLAN_FIRST_NOTICE] : [];
  const instructions = [...staticInstructions, ...planNotice];
  const extra = {
    instructions: staticInstructions,
    context: [
      ...planNotice,
      ...(provided.text !== undefined ? [provided.text] : []),
    ],
    tools: nativeTools,
    ...(progressiveActive && { preserveToolOrder: true }),
    images: req.model.capabilities.images,
    ...(deps.prompts !== undefined && { prompts: deps.prompts }),
    ...(req.boundaryNonce !== undefined && {
      boundaryNonce: req.boundaryNonce,
    }),
  };

  let current = items;
  let summaryFailed = false;
  const plan = opts.summarize
    ? planSummary(items, req.agent, extra, req.budget)
    : undefined;
  if (plan) {
    const made = yield* summarize(deps, req, plan, step, usage);
    if (made.status === 'aborted') {
      return {
        toolCallsRequested: 0,
        outcome: { status: 'cancelled' },
        noStep: true,
      };
    }
    if (made.status === 'written') {
      current = [...items, made.item];
      // The summary took time: a stop request that came in meanwhile counts.
      const { cancelRequested } = await deps.run.heartbeat(req.fence);
      if (cancelRequested) {
        return {
          toolCallsRequested: 0,
          outcome: { status: 'cancelled' },
          noStep: true,
        };
      }
    } else {
      summaryFailed = true;
    }
  }
  const {
    input,
    trimmed,
    size: context,
    layout,
  } = modelInputOf(current, req.agent, extra, req.budget);
  const streamInput: ModelInput = progressiveActive
    ? { ...input, allToolIds: collectAllToolIds(offered, current) }
    : input;
  const toolLoadingRecord = progressiveActive
    ? computeToolLoadingRecord({
        baseOffered,
        onDemandCount: partition.onDemand.length,
        nativeTools: input.tools,
        revealedCount: revealedResult?.revealed.length ?? 0,
        evictedCount: revealedResult?.evictedCount ?? 0,
        directoryText: directoryBlock,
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
  await deps.modelInputs?.record(
    req.ctx.sessionId,
    {
      step,
      system: baseSystemPromptOf(req.agent, deps.prompts),
      instructions,
      ...(provided.text !== undefined && { provided: provided.text }),
      tools: input.tools,
      layout:
        planNotice.length > 0
          ? { ...layout, staticInstructions: staticInstructions.length }
          : layout,
    },
    req.fence,
  );

  let text = '';
  let textDraftId: string | undefined;
  let reasoning = '';
  let reasoningDraftId: string | undefined;
  let reasoningMeta: JsonObject | undefined;
  const requested: RequestedCall[] = [];
  let reported: { inputTokens: number; outputTokens: number } | undefined;
  let finishReason: ModelFinishReason | undefined;
  const startedAt = deps.clock.now().getTime();
  const observe = (
    outcome: ModelCallRecord['outcome'],
    errorStatus?: number,
  ) => {
    countTokens(usage, reported, { recordLastInput: true });
    observeModelCall(deps, req, {
      purpose: 'step',
      step,
      durationMs: msSince(deps, startedAt),
      outcome,
      ...(finishReason !== undefined && { finishReason }),
      ...(errorStatus !== undefined && { errorStatus }),
      ...reported,
      toolCallsRequested: requested.length,
      context,
      ...(provided.providers.length > 0 && { providers: provided.providers }),
      ...(toolLoadingRecord !== undefined && {
        toolLoading: toolLoadingRecord,
      }),
    });
  };
  try {
    // A client that does not look at the signal must not keep the run going.
    for await (const chunk of untilAborted(
      req.model.stream(streamInput, {
        signal: req.signal,
        sessionId: req.ctx.sessionId,
        runId: req.ctx.runId,
        ...(req.reasoningEffort !== undefined && {
          reasoningEffort: req.reasoningEffort,
        }),
      }),
      req.signal,
    )) {
      if (chunk.type === 'usage') {
        reported = usageOf(chunk) ?? reported;
      } else if (chunk.type === 'text') {
        text += chunk.text;
        // Leading blank text is held back: a blank answer is not an item.
        if (text.trim().length === 0) continue;
        if (textDraftId === undefined) {
          textDraftId = deps.ids.next();
          yield {
            type: 'item.started',
            draftId: textDraftId,
            kind: 'agent_message',
          };
          yield { type: 'item.delta', draftId: textDraftId, text };
        } else if (chunk.text.length > 0) {
          yield { type: 'item.delta', draftId: textDraftId, text: chunk.text };
        }
      } else if (chunk.type === 'reasoning') {
        reasoning += chunk.text;
        if (chunk.providerMetadata) {
          reasoningMeta = mergeProviderMetadata(
            reasoningMeta,
            chunk.providerMetadata,
          );
        }
        // Held back like the text: blank reasoning is not an item.
        if (reasoning.trim().length === 0) continue;
        if (reasoningDraftId === undefined) {
          reasoningDraftId = deps.ids.next();
          yield {
            type: 'item.started',
            draftId: reasoningDraftId,
            kind: 'reasoning',
          };
          yield {
            type: 'item.delta',
            draftId: reasoningDraftId,
            text: reasoning,
          };
        } else if (chunk.text.length > 0) {
          yield {
            type: 'item.delta',
            draftId: reasoningDraftId,
            text: chunk.text,
          };
        }
      } else if (chunk.type === 'tool_call') {
        // A chunk of another type, from a newer or a foreign client, is ignored.
        const callId = deps.ids.next();
        requested.push({
          callId,
          modelCallId: chunk.modelCallId,
          toolId: chunk.toolId,
          input: chunk.input,
          ...(chunk.providerMetadata && {
            providerMetadata: chunk.providerMetadata,
          }),
        });
        yield {
          type: 'item.started',
          draftId: callId,
          kind: 'tool_call',
          modelCallId: chunk.modelCallId,
        };
      } else if (chunk.type === 'finish' && FINISH_REASONS.has(chunk.reason)) {
        finishReason = chunk.reason;
      }
    }
  } catch (error) {
    if (req.signal.aborted) {
      observe(abortedOutcome(req.signal));
      return { toolCallsRequested: 0, outcome: { status: 'cancelled' } };
    }
    const reason = failureReasonOf(error);
    observe('failed', errorStatusOf(error));
    return {
      toolCallsRequested: 0,
      outcome: failedOutcome(reason, error),
    };
  }

  if (req.signal.aborted) {
    observe(abortedOutcome(req.signal));
    return { toolCallsRequested: 0, outcome: { status: 'cancelled' } };
  }

  const hasText = text.trim().length > 0;
  const hasCalls = requested.length > 0;
  const cutOff = cutOffReason(finishReason);
  // Nothing to keep: a cut-off answer fails, and so does an empty one.
  if (!hasText && !hasCalls) {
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

  const drafts: ItemDraft[] = [];
  const draftIds: (string | undefined)[] = [];
  // Reasoning that is sealed (metadata without text) is kept as well.
  if (reasoning.trim().length > 0 || reasoningMeta !== undefined) {
    drafts.push({
      kind: 'reasoning',
      text: reasoning,
      readUpToSeq,
      ...(reasoningMeta && { providerMetadata: reasoningMeta }),
    });
    draftIds.push(reasoningDraftId);
  }
  if (text.trim().length > 0) {
    drafts.push({ kind: 'agent_message', text, readUpToSeq });
    draftIds.push(textDraftId);
  }

  const remaining = Math.max(
    0,
    req.limits.maxToolCallsPerRun - usage.toolCallsUsed,
  );
  const results: ItemBody[] = [];
  const measures = new Map<string, ResultMeasure>();
  // A cut-off answer does not run tools and does not ask for approval. The
  // calls are still written, each with an invalid result, in this append.
  if (cutOff) {
    for (let position = 0; position < requested.length; position++) {
      const call = requested[position];
      const closed = cutOffCall(
        req,
        call,
        byId.get(call.toolId),
        step,
        position,
      );
      drafts.push({ ...closed.body, readUpToSeq });
      draftIds.push(call.callId);
      results.push(closed.result);
    }
  } else {
    for (let position = 0; position < requested.length; position++) {
      const call = requested[position];
      const descriptor = byId.get(call.toolId);
      const classified = await classify(deps, req, {
        call,
        callId: call.callId,
        descriptor,
        activeSkills,
        firstStepNote: planFirst ? firstStepNote : undefined,
        unrevealedOnDemand:
          progressiveActive &&
          descriptor !== undefined &&
          !nativeToolIds.has(call.toolId),
        step,
        position,
        overLimit: limitOf(position, remaining, req.limits.maxToolCallsPerStep),
        stepCtx,
      });
      if (classified.aborted) {
        return { toolCallsRequested: 0, outcome: { status: 'cancelled' } };
      }
      drafts.push({ ...classified.body, readUpToSeq });
      draftIds.push(call.callId);
      if (classified.result) results.push(classified.result);
      if (classified.reason || classified.unknownTool) {
        measures.set(call.callId, {
          ...(classified.reason && { reason: classified.reason }),
          ...(classified.unknownTool && { unknownTool: true }),
        });
      }
    }
  }
  for (const result of results) {
    drafts.push(result);
    draftIds.push(undefined);
  }

  if (drafts.length === 0) {
    yield { type: 'step.ended', step };
    return {
      toolCallsRequested: 0,
      outcome: {
        status: 'failed',
        message: modelFailureMessage('empty'),
        reason: 'empty',
      },
    };
  }

  // Classifying awaits the validation, so the signal may have aborted since.
  if (req.signal.aborted) {
    return { toolCallsRequested: 0, outcome: { status: 'cancelled' } };
  }

  const written = await deps.items.append(req.ctx.sessionId, drafts, req.fence);
  const calls = new Map(
    written.flatMap(item =>
      item.kind === 'tool_call' ? [[item.callId, item] as const] : [],
    ),
  );
  observeResults(
    deps,
    req,
    written,
    callId => calls.get(callId),
    callId => measures.get(callId),
  );
  for (let i = 0; i < written.length; i++) {
    yield {
      type: 'item.completed',
      ...(draftIds[i] ? { draftId: draftIds[i] } : {}),
      item: written[i],
    };
  }
  yield { type: 'step.ended', step };
  if (cutOff) {
    return {
      toolCallsRequested: requested.length,
      outcome: { status: 'completed', endReason: cutOff },
      ...(summaryFailed ? { summaryFailed: true as const } : {}),
    };
  }
  return {
    toolCallsRequested: requested.length,
    trimmed: trimmedKey,
    ...(summaryFailed ? { summaryFailed: true as const } : {}),
  };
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

/**
 * A tool call from an answer that was cut off. No validation, no hook, and
 * no approval: the invalid result in the same append closes the call.
 */
function cutOffCall(
  req: AdvanceRunRequest,
  call: RequestedCall,
  descriptor: ToolDescriptor | undefined,
  step: number,
  position: number,
): { body: ToolCallBody; result: ToolResultBody } {
  const isObject =
    typeof call.input === 'object' &&
    call.input !== null &&
    !Array.isArray(call.input);
  const policy = descriptor ? decidePolicy(descriptor, req.policy) : 'ask';
  return {
    body: {
      kind: 'tool_call',
      callId: call.callId,
      toolId: call.toolId,
      input: isObject ? (call.input as JsonObject) : {},
      schemaHash: descriptor?.schemaHash ?? '',
      policy: policy === 'allow' ? 'allow' : 'ask',
      readOnly: descriptor?.readOnly === true,
      step,
      position,
      ...(call.providerMetadata && { providerMetadata: call.providerMetadata }),
    },
    result: {
      kind: 'tool_result',
      callId: call.callId,
      status: 'invalid',
      message: CUT_OFF_TOOL_MESSAGE,
    },
  };
}

const RUN_LIMIT_MESSAGE = 'tool call limit';

/**
 * The message of the limit a call at `position` is beyond: the calls the run
 * may still make, then the calls of one step.
 */
function limitOf(
  position: number,
  remaining: number,
  perStep: number,
): string | undefined {
  if (position >= remaining) return RUN_LIMIT_MESSAGE;
  if (position >= perStep) return 'tool call limit per step';
  return undefined;
}

async function classify(
  deps: AdvanceRunDeps,
  req: AdvanceRunRequest,
  args: {
    call: RequestedCall;
    callId: string;
    descriptor: ToolDescriptor | undefined;
    activeSkills: readonly Skill[];
    /** Set in the first step of an agent that plans first: why a tool is missing. */
    firstStepNote: string | undefined;
    /** True when the tool is offered on demand but not yet in native `tools`. */
    unrevealedOnDemand: boolean;
    step: number;
    position: number;
    /** The message of the limit the call is beyond, if any. */
    overLimit?: string;
    stepCtx: StepContext;
  },
): Promise<
  | { aborted: true }
  | {
      aborted?: false;
      body: ToolCallBody;
      result?: ToolResultBody;
      reason?: ToolDeniedReason;
      /** The model named a tool that is not offered: its name is the model's. */
      unknownTool?: true;
    }
> {
  const {
    call,
    callId,
    descriptor,
    activeSkills,
    firstStepNote,
    unrevealedOnDemand,
    step,
    position,
    overLimit,
    stepCtx,
  } = args;
  // Also on a refused call: it is in the next model input like any other.
  const base = {
    kind: 'tool_call' as const,
    callId,
    toolId: call.toolId,
    ...(call.providerMetadata && { providerMetadata: call.providerMetadata }),
  };
  const refuse = (
    status: 'denied' | 'invalid',
    message: string,
    body: Omit<ToolCallBody, 'kind' | 'callId' | 'toolId'>,
    reason?: ToolDeniedReason,
  ) => ({
    body: { ...base, ...body },
    result: {
      kind: 'tool_result' as const,
      callId,
      status,
      ...(status === 'denied' &&
        reason !== undefined && { deniedReason: reason }),
      message,
    },
    ...(reason !== undefined && { reason }),
  });

  if (!descriptor) {
    const message = firstStepNote ?? `Unknown tool: ${call.toolId}`;
    return {
      ...refuse('invalid', message, {
        input: {},
        schemaHash: '',
        policy: 'ask',
        readOnly: false,
        step,
        position,
      }),
      unknownTool: true,
    };
  }
  const isObject =
    typeof call.input === 'object' &&
    call.input !== null &&
    !Array.isArray(call.input);
  const fields = {
    input: isObject ? (call.input as JsonObject) : {},
    schemaHash: descriptor.schemaHash,
    readOnly: descriptor.readOnly === true,
    step,
    position,
  };
  const policy = decidePolicy(descriptor, req.policy);

  if (overLimit !== undefined) {
    return refuse(
      'denied',
      overLimit,
      { ...fields, policy: policy === 'allow' ? 'allow' : 'ask' },
      overLimit === RUN_LIMIT_MESSAGE ? 'run_limit' : 'step_limit',
    );
  }
  if (policy === 'deny') {
    return refuse(
      'denied',
      'The policy does not allow this tool.',
      { ...fields, policy: 'ask' },
      'policy',
    );
  }
  const invalidMessage = (message: string) =>
    unrevealedOnDemand
      ? `${message} Call \`${LOAD_TOOLS_TOOL_ID}\` with [${JSON.stringify(
          call.toolId,
        )}] to load its input schema before retrying.`
      : message;

  if (!isObject) {
    return refuse(
      'invalid',
      invalidMessage('The input must be a JSON object.'),
      {
        ...fields,
        policy,
      },
    );
  }
  let validation: ValidationResult;
  try {
    if (call.toolId === LOAD_SKILL_TOOL_ID) {
      validation = validateLoadSkillInput(fields.input, activeSkills);
    } else if (call.toolId === UPDATE_PLAN_TOOL_ID) {
      validation = validateUpdatePlanInput(fields.input);
    } else if (call.toolId === DESCRIBE_PORTAL_TOOL_ID && req.describePortal) {
      validation = validateDescribePortalInput(fields.input);
    } else if (
      call.toolId === READ_CURRENT_PAGE_TOOL_ID &&
      req.readCurrentPageEnabled === true
    ) {
      validation = validateReadCurrentPageInput(fields.input);
    } else if (call.toolId === LOAD_TOOLS_TOOL_ID) {
      validation = validateLoadToolsInput(fields.input);
    } else {
      const checked = await settle(
        () =>
          deps.tools.validate(call.toolId, fields.input, req.ctx, {
            signal: req.signal,
          }),
        req.signal,
      );
      if (checked.aborted) return { aborted: true };
      if (!checked.ok) throw checked.error;
      validation = checked.value;
    }
  } catch {
    return refuse(
      'invalid',
      invalidMessage('The input could not be checked.'),
      {
        ...fields,
        policy,
      },
    );
  }
  const storedInput = replacementInput(validation, fields.input);
  if (!validation.valid) {
    return refuse('invalid', invalidMessage(validation.message), {
      ...fields,
      input: storedInput,
      policy,
    });
  }
  const hookDecision = await runBeforeToolCall(
    deps.extensions,
    toolCallFromParts({
      callId,
      toolId: call.toolId,
      input: storedInput,
      readOnly: fields.readOnly,
      step,
      position,
    }),
    policy,
    stepCtx,
  );
  if (hookDecision.aborted) {
    return { aborted: true };
  }
  if (hookDecision.action === 'deny') {
    return refuse(
      'denied',
      hookDecision.reason,
      { ...fields, input: storedInput, policy: 'ask' },
      'hook',
    );
  }
  return {
    body: {
      ...base,
      ...fields,
      input: storedInput,
      policy: fields.readOnly ? hookDecision.action : 'ask',
    },
  };
}

/**
 * The input the gateway asked to store, or the model's input when the gateway
 * did not replace it. An absent `input` keeps the previous behaviour.
 */
function replacementInput(
  validation: ValidationResult,
  fallback: JsonObject,
): JsonObject {
  const input = validation.input;
  if (typeof input === 'object' && input !== null && !Array.isArray(input)) {
    return input;
  }
  return fallback;
}

/**
 * Merges the opaque metadata of reasoning chunks one level deep: each
 * provider keeps its own key, and a later chunk adds to (or replaces single
 * fields of) the entry of its provider instead of dropping earlier fields.
 */
function mergeProviderMetadata(
  current: JsonObject | undefined,
  next: JsonObject,
): JsonObject {
  const merged: JsonObject = { ...current };
  for (const [key, value] of Object.entries(next)) {
    const previous = merged[key];
    merged[key] =
      isPlainObject(previous) && isPlainObject(value)
        ? { ...previous, ...value }
        : value;
  }
  return merged;
}

function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
