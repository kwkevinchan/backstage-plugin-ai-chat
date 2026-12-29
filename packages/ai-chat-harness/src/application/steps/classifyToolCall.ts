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
  decidePolicy,
  type JsonObject,
  type ToolCallBody,
  type ToolDescriptor,
  type ToolResultBody,
} from '../../domain';
import { isRecord } from '../../domain/item';
import {
  DESCRIBE_PORTAL_TOOL_ID,
  LOAD_SKILL_TOOL_ID,
  LOAD_TOOLS_TOOL_ID,
  READ_CURRENT_PAGE_TOOL_ID,
  UPDATE_PLAN_TOOL_ID,
} from '../builtInToolIds';
import type { Skill, StepContext } from '../ports/extensions';
import type { ToolDeniedReason } from '../ports/RunObserver';
import type { ValidationResult } from '../ports/ToolGateway';
import { validateLoadToolsInput } from '../toolLoading/loadTools';
import type { AdvanceRunDeps, AdvanceRunRequest } from '../types';
import { settle } from './abortable';
import { runBeforeToolCall, toolCallFromParts } from './hooks';
import type { ResultMeasure } from './observe';
import { offersPlan } from './offeredTools';
import { validateUpdatePlanInput } from './plan';
import { validateDescribePortalInput } from './portal';
import type { PreparedStep } from './prepareStep';
import { validateReadCurrentPageInput } from './readCurrentPage';
import type { RequestedCall } from './readModelStream';
import { validateLoadSkillInput } from './skills';

/** Written on a tool call the model made in an answer that was cut off. */
const CUT_OFF_TOOL_MESSAGE =
  'The answer was cut off, so this call did not run.';

/** Where a call is: its step, and its place among the calls of the step. */
type CallPosition = { step: number; position: number };

/** A limit a call is beyond. */
type CallLimit = { reason: ToolDeniedReason; message: string };

/**
 * What goes to the log for one call: the call, and its result when it cannot
 * run. A call without a result runs, or waits for the user (policy `ask`).
 */
export type ClassifiedCall = {
  body: ToolCallBody;
  result?: ToolResultBody;
  measure?: ResultMeasure;
};

/**
 * Classifies the calls of one answer, in their order. A cut-off answer does
 * not run tools and does not ask for approval; its calls are still written,
 * each with an invalid result. `undefined` means the signal aborted.
 */
export async function classifyCalls(
  deps: AdvanceRunDeps,
  req: AdvanceRunRequest,
  prepared: PreparedStep,
  calls: readonly RequestedCall[],
  opts: { step: number; remaining: number; cutOff: boolean },
): Promise<ClassifiedCall[] | undefined> {
  const { tools, native, skills, planFirst, stepCtx } = prepared;
  const { step, remaining, cutOff } = opts;
  const missingNote = offersPlan(tools)
    ? `Only ${UPDATE_PLAN_TOOL_ID} is available in this step: write the plan first.`
    : 'No tool is available in this step.';
  const nativeIds = new Set(native.tools.map(tool => tool.id));
  const classified: ClassifiedCall[] = [];
  for (let position = 0; position < calls.length; position++) {
    const call = calls[position];
    const descriptor = tools.byId.get(call.toolId);
    if (cutOff) {
      classified.push(
        classifyCutOffCall(req, call, descriptor, { step, position }),
      );
      continue;
    }
    const one = await classifyToolCall(deps, req, call, {
      step,
      position,
      descriptor,
      ...(planFirst && { missingNote }),
      needsLoading: tools.onDemand !== undefined && !nativeIds.has(call.toolId),
      limit: limitOf(position, remaining, req.limits.maxToolCallsPerStep),
      skills,
      stepCtx,
    });
    if (!one) return undefined;
    classified.push(one);
  }
  return classified;
}

/**
 * The limit a call at `position` of a step is beyond: the calls the run may
 * still make, then the calls of one step.
 */
function limitOf(
  position: number,
  remaining: number,
  perStep: number,
): CallLimit | undefined {
  if (position >= remaining) {
    return { reason: 'run_limit', message: 'tool call limit' };
  }
  if (position >= perStep) {
    return { reason: 'step_limit', message: 'tool call limit per step' };
  }
  return undefined;
}

/**
 * A tool call from an answer that was cut off. No validation, no hook, and
 * no approval: the invalid result in the same append closes the call.
 */
function classifyCutOffCall(
  req: AdvanceRunRequest,
  call: RequestedCall,
  descriptor: ToolDescriptor | undefined,
  at: CallPosition,
): ClassifiedCall {
  const body = bodyOf(req, call, descriptor, at);
  return {
    body,
    result: {
      kind: 'tool_result',
      callId: body.callId,
      status: 'invalid',
      message: CUT_OFF_TOOL_MESSAGE,
      code: 'answer_cut_off',
    },
    ...(!descriptor && { measure: { unknownTool: true } }),
  };
}

/**
 * Accepts or refuses one call of the model: the limits first, then the policy,
 * the input, and the `beforeToolCall` hooks. `undefined` means the signal
 * aborted.
 */
async function classifyToolCall(
  deps: AdvanceRunDeps,
  req: AdvanceRunRequest,
  call: RequestedCall,
  args: CallPosition & {
    /** The tool, when it is one the model may name. */
    descriptor: ToolDescriptor | undefined;
    /** Why the tool is missing, in a step that offers fewer tools. */
    missingNote?: string;
    /** The model has not seen the input schema: the tool loads on demand. */
    needsLoading: boolean;
    limit?: CallLimit;
    skills: readonly Skill[];
    stepCtx: StepContext;
  },
): Promise<ClassifiedCall | undefined> {
  const { descriptor, limit } = args;
  const body = bodyOf(req, call, descriptor, args);
  if (!descriptor) {
    return {
      ...refuse(
        { ...body, input: {} },
        'invalid',
        args.missingNote ?? `Unknown tool: ${call.toolId}`,
      ),
      // The name is the text of the model, so it is not measured.
      measure: { unknownTool: true },
    };
  }
  if (limit) return refuse(body, 'denied', limit.message, limit.reason);
  const policy = decidePolicy(descriptor, req.policy);
  if (policy === 'deny') {
    return refuse(
      body,
      'denied',
      'The policy does not allow this tool.',
      'policy',
    );
  }

  const refuseInput = (refused: ToolCallBody, message: string) =>
    refuse(
      refused,
      'invalid',
      args.needsLoading
        ? `${message} Call \`${LOAD_TOOLS_TOOL_ID}\` with [${JSON.stringify(
            call.toolId,
          )}] to load its input schema before retrying.`
        : message,
    );
  if (!isRecord(call.input)) {
    return refuseInput(body, 'The input must be a JSON object.');
  }
  const checked = await settle(
    () => validateInput(deps, req, call.toolId, body.input, args.skills),
    req.signal,
  );
  if (checked.aborted) return undefined;
  if (!checked.ok) {
    return refuseInput(body, 'The input could not be checked.');
  }
  const validation = checked.value;
  // The gateway may ask to store another input than the one of the model.
  const stored: ToolCallBody = isRecord(validation.input)
    ? { ...body, input: validation.input }
    : body;
  if (!validation.valid) return refuseInput(stored, validation.message);

  const decision = await runBeforeToolCall(
    deps.extensions,
    toolCallFromParts(stored),
    policy,
    args.stepCtx,
  );
  if (decision.aborted) return undefined;
  if (decision.action === 'deny') {
    return refuse(
      { ...stored, policy: 'ask' },
      'denied',
      decision.reason,
      'hook',
    );
  }
  return {
    body: { ...stored, policy: stored.readOnly ? decision.action : 'ask' },
  };
}

/**
 * The call as it is stored. The item type has no `deny`, so a call the policy
 * denies is stored with `ask`; its result closes it.
 */
function bodyOf(
  req: AdvanceRunRequest,
  call: RequestedCall,
  descriptor: ToolDescriptor | undefined,
  { step, position }: CallPosition,
): ToolCallBody {
  const allowed =
    descriptor !== undefined &&
    decidePolicy(descriptor, req.policy) === 'allow';
  return {
    kind: 'tool_call',
    callId: call.callId,
    toolId: call.toolId,
    input: isRecord(call.input) ? call.input : {},
    schemaHash: descriptor?.schemaHash ?? '',
    policy: allowed ? 'allow' : 'ask',
    readOnly: descriptor?.readOnly === true,
    step,
    position,
    // Also on a refused call: it is in the next model input like any other.
    ...(call.providerMetadata && { providerMetadata: call.providerMetadata }),
  };
}

function refuse(
  body: ToolCallBody,
  status: 'denied' | 'invalid',
  message: string,
  reason?: ToolDeniedReason,
): ClassifiedCall {
  return {
    body,
    result: {
      kind: 'tool_result',
      callId: body.callId,
      status,
      ...(reason !== undefined && { deniedReason: reason }),
      message,
    },
    ...(reason !== undefined && { measure: { reason } }),
  };
}

/** Checks the input: built-in tools here, every other tool in the gateway. */
function validateInput(
  deps: AdvanceRunDeps,
  req: AdvanceRunRequest,
  toolId: string,
  input: JsonObject,
  skills: readonly Skill[],
): ValidationResult | Promise<ValidationResult> {
  switch (toolId) {
    case LOAD_SKILL_TOOL_ID:
      return validateLoadSkillInput(input, skills);
    case LOAD_TOOLS_TOOL_ID:
      return validateLoadToolsInput(input);
    case UPDATE_PLAN_TOOL_ID:
      return validateUpdatePlanInput(input);
    case READ_CURRENT_PAGE_TOOL_ID:
      return validateReadCurrentPageInput(input);
    default:
      // Without `describePortal`, this id can be a tool of the gateway.
      return toolId === DESCRIBE_PORTAL_TOOL_ID && req.describePortal
        ? validateDescribePortalInput(input)
        : deps.tools.validate(toolId, input, req.ctx, { signal: req.signal });
  }
}
