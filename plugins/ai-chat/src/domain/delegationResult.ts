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

import { isHttpUrl } from '@kwkevinchan/backstage-plugin-ai-chat-common';

/** Built-in tool name used when proposing an external delegation. */
export const PROPOSE_DELEGATION_TOOL = 'propose_delegation';

export interface AutoApproveDelegationResult {
  goal?: string;
  authorizationUrl: string;
}

export interface InformationMissingDelegationResult {
  missing: string[];
}

const MODEL_INSTRUCTION_SUFFIX_RE =
  /\s*No confirmation card was created and nothing runs\. Do not tell the user to review a confirmation card\.?$/i;

/** The output of a tool as an object, when it is one. */
function recordOf(result: unknown): Record<string, unknown> | undefined {
  return typeof result === 'object' && result !== null && !Array.isArray(result)
    ? (result as Record<string, unknown>)
    : undefined;
}

/**
 * Extracts a safe OAuth authorization URL from an auto-approved
 * `propose_delegation` tool output. Returns `undefined` for non-auto-approved
 * outputs or non-http(s) URLs.
 */
export function parseAutoApproveDelegationResult(
  result: unknown,
): AutoApproveDelegationResult | undefined {
  const record = recordOf(result);
  if (record?.mode !== 'auto_approved') {
    return undefined;
  }
  if (
    typeof record.authorizationUrl !== 'string' ||
    !isHttpUrl(record.authorizationUrl)
  ) {
    return undefined;
  }
  const goal =
    typeof record.goal === 'string' && record.goal.trim().length > 0
      ? record.goal.trim()
      : undefined;
  return {
    authorizationUrl: record.authorizationUrl,
    ...(goal ? { goal } : {}),
  };
}

/**
 * Extracts the missing-information list when `propose_delegation` stopped
 * without creating a plan because required details were missing.
 */
export function parseInformationMissingDelegationResult(
  result: unknown,
): InformationMissingDelegationResult | undefined {
  const record = recordOf(result);
  if (record?.mode !== 'information_missing') {
    return undefined;
  }
  const missing = Array.isArray(record.missing)
    ? record.missing
        .filter((item): item is string => typeof item === 'string')
        .map(item => item.trim())
        .filter(Boolean)
    : [];
  return { missing };
}

/**
 * Returns true when a `propose_delegation` tool call created a plan
 * (`awaiting_confirm` or `auto_approved`).
 */
function isSuccessfulProposeDelegationPart(part: {
  isError?: boolean;
  result?: unknown;
}): boolean {
  if (part.isError) return false;
  const mode = recordOf(part.result)?.mode;
  return mode === 'awaiting_confirm' || mode === 'auto_approved';
}

/** Formats a failed `propose_delegation` error string for display to the user. */
export function formatDelegationDraftFailureReason(result: unknown): string {
  let raw = '';
  if (typeof result === 'string') {
    raw = result.trim();
  } else if (
    typeof result === 'object' &&
    result !== null &&
    typeof (result as Record<string, unknown>).message === 'string'
  ) {
    raw = String((result as Record<string, unknown>).message).trim();
  }
  const cleaned = raw.replace(MODEL_INSTRUCTION_SUFFIX_RE, '').trim();
  return cleaned || 'Could not propose a delegation.';
}

/** What the rules below read of a part of a message. */
type MessagePart = {
  readonly type: string;
  readonly toolName?: string;
  readonly isError?: boolean;
  readonly result?: unknown;
};

function isProposal(part: MessagePart | undefined): part is MessagePart {
  return (
    part?.type === 'tool-call' && part.toolName === PROPOSE_DELEGATION_TOOL
  );
}

/** Whether an answer after the message created a plan. */
export function hasLaterDelegationPlan(
  messages: readonly {
    readonly id: string;
    readonly role: string;
    readonly content: readonly MessagePart[];
  }[],
  messageId: string,
): boolean {
  const current = messages.findIndex(message => message.id === messageId);
  if (current < 0) return false;
  return messages
    .slice(current + 1)
    .some(
      message =>
        message.role === 'assistant' &&
        message.content.some(
          part => isProposal(part) && isSuccessfulProposeDelegationPart(part),
        ),
    );
}

/**
 * The proposals of the steps whose outcome stays visible when the steps are
 * collapsed: each plan that asks for authorization, and the last proposal
 * without a plan while no later one, here or in a later message, made it.
 */
export function visibleDelegationProposals(
  parts: readonly MessagePart[],
  stepIndices: readonly number[],
  hasLaterPlan: boolean,
): ReadonlySet<number> {
  const visible = new Set<number>();
  let lastPlan = -1;
  let lastWithoutPlan = -1;
  for (const index of stepIndices) {
    const part = parts[index];
    if (!isProposal(part)) continue;
    if (isSuccessfulProposeDelegationPart(part)) {
      lastPlan = index;
      if (parseAutoApproveDelegationResult(part.result)) visible.add(index);
    } else if (
      part.isError ||
      parseInformationMissingDelegationResult(part.result)
    ) {
      lastWithoutPlan = index;
    }
  }
  if (!hasLaterPlan && lastWithoutPlan > lastPlan) visible.add(lastWithoutPlan);
  return visible;
}
