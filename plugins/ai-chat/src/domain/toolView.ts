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
  TOOL_RESULT_NOT_KNOWN,
  type ChatToolDeniedReason,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { Translate } from '../translation';
import { parseInformationMissingDelegationResult } from './delegationResult';
import type { ToolPart } from './types';

/** The text of a call whose result was never stored although it may have run. */
export const RESULT_NOT_KNOWN = TOOL_RESULT_NOT_KNOWN;

/** The text of a call that did not run, because its run ended first. */
export const NOT_RUN = 'The call did not run.';

/** System-level denial reasons (distinct from a user clicking Deny). */
export type SystemDeniedReason = Exclude<ChatToolDeniedReason, 'user'>;

const SYSTEM_DENIED_REASON_TEXT: Record<
  SystemDeniedReason,
  (t: Translate) => string
> = {
  step_limit: t => t('toolCall.reasonStepLimit'),
  run_limit: t => t('toolCall.reasonRunLimit'),
  earlier_write_timed_out: t => t('toolCall.reasonEarlierWrite'),
  policy: t => t('toolCall.reasonPolicy'),
  hook: t => t('toolCall.reasonHook'),
};

/** Whether `reason` is a known system-level denial reason (not user denial). */
export function isSystemDeniedReason(
  reason: string | undefined,
): reason is SystemDeniedReason {
  return (
    reason !== undefined &&
    Object.prototype.hasOwnProperty.call(SYSTEM_DENIED_REASON_TEXT, reason)
  );
}

/** Readable text for a system-level denial reason. */
export function deniedReasonText(
  t: Translate,
  reason: SystemDeniedReason,
): string {
  return SYSTEM_DENIED_REASON_TEXT[reason](t);
}

/** How the screen shows a tool call. */
export type ToolStatus =
  | 'waiting' // asks for the decision of the user
  | 'allowed' // decided to run, no result yet
  | 'running' // runs without a decision, no result yet
  | 'done'
  | 'needs_info' // completed without creating a plan because more input is required
  | 'failed'
  | 'rejected' // denied by the user (or legacy denied without a reason)
  | 'blocked' // denied by the system (policy, limit, hook, or prior write timeout)
  | 'unknown' // may have run; the result was not stored
  | 'not_run'; // did not run, because the run ended first

/** The id of the action of a tool part: the name that follows `tool-`. */
export function toolIdOf(part: ToolPart): string {
  return part.type.startsWith('tool-')
    ? part.type.slice('tool-'.length)
    : part.type;
}

/** A readable title for the id of an action, such as `plugin:list-services`. */
export function titleOfTool(toolId: string): string {
  const name = toolId.split(/[:.]/).pop() || toolId;
  const words = name.replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What the screen reads of a call, from the props of a tool component. */
export type ToolCallState = {
  readonly result?: unknown;
  readonly isError?: boolean;
  readonly approval?: { readonly approved?: boolean; readonly reason?: string };
};

/**
 * How the screen shows a call. A failed call carries its error text as the
 * result, so a call whose result is not known and a call that did not run
 * are told apart from a failure by that text.
 */
export function statusOfCall(call: ToolCallState): ToolStatus {
  if (call.isError) {
    if (call.result === RESULT_NOT_KNOWN) return 'unknown';
    if (call.result === NOT_RUN) return 'not_run';
    return 'failed';
  }
  if (call.result !== undefined) {
    return parseInformationMissingDelegationResult(call.result)
      ? 'needs_info'
      : 'done';
  }
  if (call.approval) {
    if (call.approval.approved === undefined) return 'waiting';
    if (isSystemDeniedReason(call.approval.reason)) return 'blocked';
    return call.approval.approved ? 'allowed' : 'rejected';
  }
  return 'running';
}

/** Whether a call shows as a card: it waited for a decision, or got one. */
export function needsCard(call: Pick<ToolCallState, 'approval'>): boolean {
  return Boolean(call.approval);
}
