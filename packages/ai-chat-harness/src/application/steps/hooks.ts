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

import type { JsonObject, ToolCallItem } from '../../domain';
import { isRecord } from '../../domain/item';
import type {
  Extensions,
  StepContext,
  ToolCall,
  ToolResult,
} from '../ports/extensions';
import { settle } from './abortable';
import { copyStepContext } from './stepContext';

const HOOK_DENY_REASON = 'Denied by hook.';
const AFTER_HOOK_ERROR: ToolResult = {
  status: 'error',
  message: 'A hook failed after the tool call.',
  code: 'tool_hook_failed',
};
const VALID_RESULT_STATUSES = new Set(['ok', 'error', 'timeout']);

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function toolCallFromParts(parts: {
  callId: string;
  toolId: string;
  input: JsonObject;
  readOnly: boolean;
  step: number;
  position: number;
}): ToolCall {
  return {
    callId: parts.callId,
    toolId: parts.toolId,
    input: cloneJson(parts.input),
    readOnly: parts.readOnly,
    step: parts.step,
    position: parts.position,
  };
}

function toolCallFromItem(call: ToolCallItem): ToolCall {
  return toolCallFromParts({
    callId: call.callId,
    toolId: call.toolId,
    input: call.input,
    readOnly: call.readOnly,
    step: call.step,
    position: call.position,
  });
}

function cloneToolResult(result: ToolResult): ToolResult {
  return {
    status: result.status,
    ...(result.output !== undefined
      ? { output: cloneJson(result.output) }
      : {}),
    ...(result.truncated !== undefined ? { truncated: result.truncated } : {}),
    ...(result.message !== undefined ? { message: result.message } : {}),
    ...(result.code !== undefined ? { code: result.code } : {}),
    ...(result.params !== undefined
      ? { params: cloneJson(result.params) }
      : {}),
  };
}

function isValidToolResult(value: unknown): value is ToolResult {
  if (!isRecord(value)) return false;
  const { status, truncated, message, code, params } = value;
  return (
    typeof status === 'string' &&
    VALID_RESULT_STATUSES.has(status) &&
    (truncated === undefined || typeof truncated === 'boolean') &&
    (message === undefined || typeof message === 'string') &&
    (code === undefined || typeof code === 'string') &&
    (params === undefined || isRecord(params))
  );
}

/**
 * Runs `beforeModelCall` hooks sequentially before a model step (X-05).
 * Failing closed stops the step before the model is called.
 */
export async function runBeforeModelCall(
  extensions: Extensions,
  ctx: StepContext,
): Promise<{ ok: true } | { ok: false; aborted?: true; error?: unknown }> {
  const list = extensions.hooks?.beforeModelCall ?? [];
  for (const hook of list) {
    const settled = await settle(() => hook(copyStepContext(ctx)), ctx.signal);
    if (settled.aborted) return { ok: false, aborted: true };
    if (!settled.ok) return { ok: false, error: settled.error };
  }
  return { ok: true };
}

/**
 * Runs `beforeToolCall` hooks monotonically (X-05): policies can tighten from
 * `allow` to `ask` or `deny`, or fail closed to `deny`, never relax `ask`.
 */
export async function runBeforeToolCall(
  extensions: Extensions,
  call: ToolCall,
  initialPolicy: 'allow' | 'ask',
  ctx: StepContext,
): Promise<
  | { aborted: true }
  | { aborted?: false; action: 'allow' | 'ask' }
  | { aborted?: false; action: 'deny'; reason: string }
> {
  let effective: 'allow' | 'ask' = initialPolicy;
  const list = extensions.hooks?.beforeToolCall ?? [];
  for (const hook of list) {
    const settled = await settle(
      () => hook(toolCallFromParts(call), copyStepContext(ctx)),
      ctx.signal,
    );
    if (settled.aborted) return { aborted: true };
    if (!settled.ok) return { action: 'deny', reason: HOOK_DENY_REASON };
    const decision: unknown = settled.value;
    if (!decision || typeof decision !== 'object') {
      return { action: 'deny', reason: HOOK_DENY_REASON };
    }
    const { action, reason } = decision as {
      action?: unknown;
      reason?: unknown;
    };
    if (action === 'deny') {
      return {
        action: 'deny',
        reason:
          typeof reason === 'string' && reason.trim().length > 0
            ? reason
            : HOOK_DENY_REASON,
      };
    }
    if (action === 'ask') {
      effective = 'ask';
    } else if (action !== 'continue') {
      return { action: 'deny', reason: HOOK_DENY_REASON };
    }
  }
  return { action: effective };
}

/**
 * Pipelines `afterToolCall` hooks sequentially after a tool executed (X-05).
 * Any exception or malformed result fails closed without keeping prior
 * output. The tool has run by now, so a stop while a hook runs gives an error
 * result too: the call keeps a result, and the output no hook let through is
 * not stored.
 */
export async function runAfterToolCall(
  extensions: Extensions,
  call: ToolCallItem,
  initial: ToolResult,
  signal: AbortSignal,
): Promise<ToolResult> {
  const list = extensions.hooks?.afterToolCall ?? [];
  let current: ToolResult;
  try {
    current = cloneToolResult(initial);
  } catch {
    // An output that is no JSON (a BigInt, a cycle) cannot be stored.
    return { ...AFTER_HOOK_ERROR };
  }
  for (const hook of list) {
    const input = current;
    const settled = await settle(
      () => hook(toolCallFromItem(call), cloneToolResult(input)),
      signal,
    );
    if (settled.aborted || !settled.ok || !isValidToolResult(settled.value)) {
      return { ...AFTER_HOOK_ERROR };
    }
    try {
      current = cloneToolResult(settled.value);
      // The code stands for the message: a hook that wrote another message and
      // kept the code would have its message hidden by a translation.
      if (current.message !== input.message && current.code === input.code) {
        delete current.code;
        delete current.params;
      }
    } catch {
      // An output that is no JSON (a BigInt, a cycle) cannot be stored.
      return { ...AFTER_HOOK_ERROR };
    }
  }
  return current;
}
