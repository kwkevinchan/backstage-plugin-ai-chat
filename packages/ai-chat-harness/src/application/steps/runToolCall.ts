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
  decisionOf,
  needsApproval,
  type Item,
  type ToolCallItem,
  type ToolResultBody,
} from '../../domain';
import { isRecord } from '../../domain/item';
import { DENIED_BY_USER_MESSAGE } from '../../domain/modelInput/notices';
import {
  DESCRIBE_PORTAL_TOOL_ID,
  LOAD_SKILL_TOOL_ID,
  LOAD_TOOLS_TOOL_ID,
  READ_CURRENT_PAGE_TOOL_ID,
  UPDATE_PLAN_TOOL_ID,
} from '../builtInToolIds';
import type { Skill } from '../ports/extensions';
import type { ItemDraft } from '../ports/ItemLog';
import type { ToolOutput } from '../ports/ToolGateway';
import { executeLoadTools } from '../toolLoading/loadTools';
import {
  resolveSkillToolActivation,
  type SkillToolActivation,
} from '../toolLoading/skillActivation';
import type { AdvanceRunDeps, AdvanceRunRequest } from '../types';
import { MAX_TIMER_MS, settle } from './abortable';
import { runAfterToolCall } from './hooks';
import { msSince, type ResultMeasure } from './observe';
import { listActivatableTools, offeredSkillsOf } from './offeredTools';
import { executeUpdatePlan } from './plan';
import {
  PAGE_UNAVAILABLE_OUTPUT,
  executeReadCurrentPage,
} from './readCurrentPage';
import { executeLoadSkill, resolveStepSkills } from './skills';
import { stepContextOf } from './stepContext';

const NO_RESULT_OUTPUT: ToolOutput = {
  status: 'error',
  message: 'The tool gave no result.',
  code: 'tool_no_result',
};

/**
 * What became of one call: a draft to write (a result, or `denied`), nothing
 * to write (the call waits for a decision), or the run stopped before the
 * call had a result.
 */
export type CallOutcome =
  | { kind: 'write'; drafts: ItemDraft[]; timedOut?: true }
  | { kind: 'skip' }
  | { kind: 'aborted' };

/** The decision about a call, or `undefined` while the user has made none. */
export function decisionFor(
  items: readonly Item[],
  call: ToolCallItem,
): 'allow' | 'deny' | undefined {
  const decision = needsApproval(call)
    ? decisionOf(items, call.callId)
    : 'allow';
  if (decision !== 'allow' && decision !== 'deny' && decision !== undefined) {
    throw new Error(
      `The decision of call ${call.callId} is not allow or deny: ${String(
        decision,
      )}`,
    );
  }
  return decision;
}

/**
 * The outcome of one call with its decision: runs it when it is `allow`,
 * within its time, and passes the result through the `afterToolCall` hooks.
 * What it measures goes to `measures`.
 */
export async function settleCall(
  deps: AdvanceRunDeps,
  req: AdvanceRunRequest,
  items: readonly Item[],
  call: ToolCallItem,
  decision: 'allow' | 'deny' | undefined,
  measures: Map<string, ResultMeasure>,
): Promise<CallOutcome> {
  if (decision === undefined) return { kind: 'skip' };
  if (decision === 'deny') {
    measures.set(call.callId, { reason: 'user' });
    return {
      kind: 'write',
      drafts: [
        {
          kind: 'tool_result',
          callId: call.callId,
          status: 'denied',
          deniedReason: 'user',
          message: DENIED_BY_USER_MESSAGE,
        },
      ],
    };
  }
  if (call.toolId === UPDATE_PLAN_TOOL_ID) {
    // The plan is the effect of the call, written with its result at the
    // place of the call. The hooks see the result before that write.
    const updated = executeUpdatePlan(call);
    const output = await runAfterToolCall(
      deps.extensions,
      call,
      updated.output,
      req.signal,
    );
    return {
      kind: 'write',
      drafts: [
        // A hook that failed or changed the result to an error leaves the plan
        // as it was: the model sees an error and must not find a new plan.
        ...(updated.plan && output.status === 'ok'
          ? [{ kind: 'plan_update' as const, plan: updated.plan }]
          : []),
        resultOf(call, output),
      ],
      ...(output.status === 'timeout' && { timedOut: true as const }),
    };
  }
  if (call.toolId === READ_CURRENT_PAGE_TOOL_ID) {
    const raw =
      req.readCurrentPageEnabled === true
        ? executeReadCurrentPage(items, call.callId)
        : PAGE_UNAVAILABLE_OUTPUT;
    const output = await runAfterToolCall(
      deps.extensions,
      call,
      raw,
      req.signal,
    );
    return {
      kind: 'write',
      drafts: [resultOf(call, output)],
      ...(output.status === 'timeout' && { timedOut: true as const }),
    };
  }
  const ran = await runInTime(deps, req, items, call);
  if (!ran) return { kind: 'aborted' };
  const { output: raw, durationMs } = ran;
  measures.set(call.callId, { durationMs });
  const output = await runAfterToolCall(deps.extensions, call, raw, req.signal);
  return {
    kind: 'write',
    drafts: [resultOf(call, output)],
    ...(output.status === 'timeout' && { timedOut: true as const }),
  };
}

/**
 * Runs one call with a signal that also aborts after `toolTimeoutSeconds`
 * (P-02), and how long it took. `undefined` means the run stopped first.
 */
async function runInTime(
  deps: AdvanceRunDeps,
  req: AdvanceRunRequest,
  items: readonly Item[],
  call: ToolCallItem,
): Promise<{ output: ToolOutput; durationMs: number } | undefined> {
  const startedAt = deps.clock.now().getTime();
  const output = await runWithTimeout(deps, req, items, call);
  return output && { output, durationMs: msSince(deps, startedAt) };
}

async function runWithTimeout(
  deps: AdvanceRunDeps,
  req: AdvanceRunRequest,
  items: readonly Item[],
  call: ToolCallItem,
): Promise<ToolOutput | undefined> {
  const seconds = req.limits.toolTimeoutSeconds;
  const timeout = new AbortController();
  const timer = setTimeout(
    () => timeout.abort(),
    Math.min(Math.max(0, seconds * 1000), MAX_TIMER_MS),
  );
  // A host that drops the generator must not be kept alive by the timer.
  timer.unref?.();
  const signal = AbortSignal.any([req.signal, timeout.signal]);
  try {
    // A tool that ignores the signal must not hold up the step.
    const settled = await settle(
      () => executeCall(deps, { ...req, signal }, items, call),
      signal,
    );
    if (!settled.aborted && settled.ok && settled.value) return settled.value;
    if (req.signal.aborted) return undefined;
    if (timeout.signal.aborted) {
      return {
        status: 'timeout',
        ...(call.readOnly === true
          ? {
              message: `The tool did not answer within ${seconds} seconds.`,
              code: 'tool_timeout',
            }
          : {
              message: `The tool did not answer within ${seconds} seconds. It may still have made its change, and it is not run again.`,
              code: 'tool_timeout_write',
            }),
        params: { seconds },
      };
    }
    return NO_RESULT_OUTPUT;
  } finally {
    clearTimeout(timer);
    timeout.abort();
  }
}

/** Runs one call. `undefined` means the signal aborted. */
async function executeCall(
  deps: AdvanceRunDeps,
  req: AdvanceRunRequest,
  items: readonly Item[],
  call: ToolCallItem,
): Promise<ToolOutput | undefined> {
  switch (call.toolId) {
    case LOAD_SKILL_TOOL_ID:
      return loadSkill(deps, req, call);
    case LOAD_TOOLS_TOOL_ID:
      return loadTools(deps, req, items, call);
    default:
      return executeOtherTool(deps, req, call);
  }
}

async function loadSkill(
  deps: AdvanceRunDeps,
  req: AdvanceRunRequest,
  call: ToolCallItem,
): Promise<ToolOutput | undefined> {
  const skills = await resolveStepSkills(
    req.agent,
    deps.extensions,
    stepContextOf(req, call.step),
  );
  if (skills === undefined) return undefined;
  // The skill loads also when its tools cannot be worked out.
  const activation = async (
    skill: Skill,
  ): Promise<SkillToolActivation | undefined> => {
    try {
      const offered = await listActivatableTools(deps, req);
      if (offered === undefined) return undefined;
      return resolveSkillToolActivation({
        skill,
        offered,
        policy: req.policy,
        budget: req.budget,
        toolLoading: req.toolLoading,
      });
    } catch {
      return { kind: 'none' };
    }
  };
  return executeLoadSkill(
    call,
    req,
    skills,
    req.toolLoading ? activation : undefined,
  );
}

async function loadTools(
  deps: AdvanceRunDeps,
  req: AdvanceRunRequest,
  items: readonly Item[],
  call: ToolCallItem,
): Promise<ToolOutput | undefined> {
  const skills = await resolveStepSkills(
    req.agent,
    deps.extensions,
    stepContextOf(req, call.step),
  );
  if (skills === undefined) return undefined;
  const activeSkills = offeredSkillsOf(req, skills);
  try {
    const offered = await listActivatableTools(deps, req);
    if (offered === undefined) return undefined;
    // `items` starts at the latest summary. The tools loaded before it are
    // still native, so they must count here too (see `nativeToolsOf`).
    const wholeLog = items.some(item => item.kind === 'summary')
      ? await deps.items.read(req.ctx.sessionId)
      : items;
    return executeLoadTools(call, {
      offered,
      activeSkills,
      policy: req.policy,
      budget: req.budget,
      toolLoading: req.toolLoading,
      items: wholeLog,
    });
  } catch (error) {
    return failureOf(req, error);
  }
}

/** Runs `describe_portal`, or a tool of the gateway. */
async function executeOtherTool(
  deps: AdvanceRunDeps,
  req: AdvanceRunRequest,
  call: ToolCallItem,
): Promise<ToolOutput | undefined> {
  try {
    if (call.toolId === DESCRIBE_PORTAL_TOOL_ID && req.describePortal) {
      return { status: 'ok', output: req.describePortal() };
    }
    const output = await deps.tools.execute(call, req.ctx, {
      signal: req.signal,
    });
    if (isRecord(output)) return output;
    return req.signal.aborted ? undefined : NO_RESULT_OUTPUT;
  } catch (error) {
    return failureOf(req, error);
  }
}

function failureOf(
  req: AdvanceRunRequest,
  error: unknown,
): ToolOutput | undefined {
  if (req.signal.aborted) return undefined;
  return {
    status: 'error',
    message: error instanceof Error ? error.message : String(error),
  };
}

function resultOf(call: ToolCallItem, output: ToolOutput): ToolResultBody {
  return {
    kind: 'tool_result',
    callId: call.callId,
    status: output.status,
    ...(output.output !== undefined ? { output: output.output } : {}),
    ...(output.truncated !== undefined ? { truncated: output.truncated } : {}),
    ...(output.message !== undefined ? { message: output.message } : {}),
    ...(output.code !== undefined ? { code: output.code } : {}),
    ...(output.params !== undefined ? { params: output.params } : {}),
  };
}
