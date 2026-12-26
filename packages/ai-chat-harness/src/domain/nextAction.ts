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

import type { Item, ToolCallItem } from './item';
import type { Limits } from './agent';
import { isRunStart, unreadInserted } from './inputs';
import { needsApproval } from './policy';
import type { RunUsage } from './run';

/**
 * Why a completed run stopped short of a normal answer.
 *
 * - `max_steps`, `max_tool_calls`: a limit of the run.
 * - `timeout`: the working time of the run ran out. This is not a model
 *   call that timed out (`model_timeout` on a failed run).
 * - `output_limit`: the model hit its output limit. The text is kept, and
 *   tool calls from that answer are not run.
 * - `content_filter`: the model or the server filtered the answer. The text
 *   is kept, and tool calls from that answer are not run.
 *
 * @public
 */
export type StopReason =
  | 'max_steps'
  | 'max_tool_calls'
  | 'timeout'
  | 'output_limit'
  | 'content_filter';

/**
 * What the loop does next.
 *
 * - `execute_tools`: `calls` run now (a call the user denied is in `calls`
 *   too; running it means writing a `denied` result). `interrupted` calls
 *   started before and have no result; they are not run again and get an
 *   `unknown` result.
 * - `wait_approval`: `pending` are the calls that wait for a decision.
 * - `stop`: a limit is reached.
 *
 * @public
 */
export type NextAction =
  | { type: 'call_model' }
  | {
      type: 'execute_tools';
      calls: ToolCallItem[];
      interrupted: ToolCallItem[];
    }
  | { type: 'wait_approval'; pending: ToolCallItem[] }
  | { type: 'complete' }
  | { type: 'stop'; reason: StopReason };

/**
 * Works out the next step from the log alone (D-18), so any backend can
 * continue a run. The rules, first match wins:
 *
 * 1. The last conversation item is an `agent_message`, no call of the last
 *    step is open and the model has read every message inserted into the run:
 *    `complete`. A message inserted while the model answered is not read yet;
 *    the loop goes on to read it (IN-11).
 * 2. The working time is used up: `stop`. This comes before rules 3 and 4,
 *    so a run that is out of time ends even with a call that waits for a
 *    decision or was approved and has no result: such a call does not run.
 *    The total time of a run is shorter than the lifetime of the token of
 *    the user (H-05), and a tool that runs after it would act with a token
 *    that may have expired.
 * 3. A call of the last step needs approval, has no decision and has no
 *    result: `wait_approval`. A call needs approval when its policy is `ask`,
 *    or when it is not read-only whatever its policy says (D-06). Nothing of
 *    that step runs before every such call has a decision (P-04).
 * 4. A call of the last step has no result: `execute_tools`. A call with a
 *    `tool_started` item and no result goes to `interrupted` (D-25, A-08).
 * 5. Anything else (the last item is the user's message, every result is in,
 *    or a message is inserted and not read): `call_model`, unless the steps or
 *    the tool calls of the run are used up, then `stop`.
 *
 * The step and tool call limits stop a new model call only. They never leave
 * the calls of the last step without a result.
 *
 * @public
 */
export function decideNextAction(
  items: readonly Item[],
  run: RunUsage,
  limits: Limits,
): NextAction {
  const calls = callsOfLastStep(items);
  const withResult = new Set<string>();
  const decided = new Set<string>();
  const started = new Set<string>();
  for (const item of items) {
    if (item.kind === 'tool_result') withResult.add(item.callId);
    else if (item.kind === 'approval') decided.add(item.callId);
    else if (item.kind === 'tool_started') started.add(item.callId);
  }
  const open = calls.filter(call => !withResult.has(call.callId));

  const currentRunId = currentRunIdOf(items);
  if (
    lastFlowItem(items, currentRunId)?.kind === 'agent_message' &&
    open.length === 0 &&
    unreadInserted(items).length === 0
  ) {
    return { type: 'complete' };
  }
  if (run.elapsedSeconds >= limits.runTimeoutSeconds) {
    return { type: 'stop', reason: 'timeout' };
  }

  const pending = open.filter(
    call => needsApproval(call) && !decided.has(call.callId),
  );
  if (pending.length > 0) {
    return { type: 'wait_approval', pending };
  }
  if (open.length > 0) {
    return {
      type: 'execute_tools',
      calls: open.filter(call => !started.has(call.callId)),
      interrupted: open.filter(call => started.has(call.callId)),
    };
  }

  if (run.stepsUsed >= limits.maxSteps) {
    return { type: 'stop', reason: 'max_steps' };
  }
  if (run.toolCallsUsed >= limits.maxToolCallsPerRun) {
    return { type: 'stop', reason: 'max_tool_calls' };
  }
  return { type: 'call_model' };
}

/**
 * The decision of the user about a call, or `undefined` when there is none.
 *
 * @public
 */
export function decisionOf(
  items: readonly Item[],
  callId: string,
): 'allow' | 'deny' | undefined {
  for (const item of items) {
    if (item.kind === 'approval' && item.callId === callId) {
      return item.decision;
    }
  }
  return undefined;
}

/**
 * The `runId` of the latest run start (`isRunStart`), or `undefined` when the
 * log has no run start or the start carries no `runId` (legacy/unit inputs).
 */
function currentRunIdOf(items: readonly Item[]): string | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    if (isRunStart(items[i])) {
      return items[i].runId;
    }
  }
  return undefined;
}

/**
 * The last item of the conversation: a message of the user or the model, a
 * tool call or a tool result. Approvals, starts, plans, notes, summaries and
 * reasoning are written beside the conversation and do not change what comes
 * next. When `currentRunId` is known, an `agent_message` from another run (or
 * without a `runId`, such as a background delegation report) does not end the
 * foreground run.
 */
function lastFlowItem(
  items: readonly Item[],
  currentRunId: string | undefined,
): Item | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    const kind = item.kind;
    if (
      kind === 'agent_message' &&
      currentRunId !== undefined &&
      item.runId !== currentRunId
    ) {
      continue;
    }
    if (
      kind === 'user_message' ||
      kind === 'agent_message' ||
      kind === 'tool_call' ||
      kind === 'tool_result'
    ) {
      return item;
    }
  }
  return undefined;
}

/**
 * The calls of the newest step since the first message of the run (the last
 * message of the user that is not inserted), in the order of their position.
 * A message inserted between the calls and their results does not move the
 * start: the calls still have to run. The newest step is the one of the last
 * `tool_call` in the log, in its run. Every new run writes its own
 * `user_message` first, so the calls after that message normally belong to one
 * run; step numbers start again in each run, so the run is compared as well in
 * case a log has two. Calls of older steps have their results or are closed
 * when the model input is built.
 */
function callsOfLastStep(items: readonly Item[]): ToolCallItem[] {
  let start = 0;
  for (let i = items.length - 1; i >= 0; i--) {
    if (isRunStart(items[i])) {
      start = i + 1;
      break;
    }
  }
  const calls: ToolCallItem[] = [];
  for (let i = start; i < items.length; i++) {
    const item = items[i];
    if (item.kind === 'tool_call') calls.push(item);
  }
  const last = calls[calls.length - 1];
  if (!last) return calls;
  return calls
    .filter(call => call.step === last.step && call.runId === last.runId)
    .sort((a, b) => a.position - b.position);
}
