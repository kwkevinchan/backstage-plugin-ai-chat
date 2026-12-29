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

import type { Translate } from '../translation';

export interface WorkStepPart {
  readonly type: string;
  readonly name?: string;
  readonly text?: string;
  readonly result?: unknown;
  readonly isError?: boolean;
  readonly approval?: {
    readonly id: string;
    readonly approved?: boolean;
  };
}

export interface WorkStepsPartition {
  /** Indices rendered before the collapsible work-steps group (for example, a leading summary). */
  readonly beforeIndices: readonly number[];
  /** Indices grouped inside the collapsible work-steps block. Empty when no grouping applies. */
  readonly stepIndices: readonly number[];
  /** Indices rendered after the group (typically the final assistant answer). */
  readonly afterIndices: readonly number[];
  /** Number of tool-call parts inside `stepIndices`. */
  readonly toolCallCount: number;
  /** True while any tool call in `stepIndices` is waiting for user approval (Allow / Deny). */
  readonly hasPendingApproval: boolean;
  /** True when non-empty answer text follows the last tool call. */
  readonly hasFinalText: boolean;
}

function isNonEmptyText(part: WorkStepPart): boolean {
  return (
    part.type === 'text' &&
    typeof part.text === 'string' &&
    part.text.trim().length > 0
  );
}

function isFinalAnswerPart(part: WorkStepPart): boolean {
  return (
    isNonEmptyText(part) ||
    (part.type === 'data' && part.name === 'previous-answer')
  );
}

function isNonEmptyReasoning(part: WorkStepPart): boolean {
  return (
    part.type === 'reasoning' &&
    typeof part.text === 'string' &&
    part.text.trim().length > 0
  );
}

function isPendingApproval(part: WorkStepPart): boolean {
  return (
    part.type === 'tool-call' &&
    part.approval !== undefined &&
    part.approval.approved === undefined &&
    part.result === undefined &&
    !part.isError
  );
}

/**
 * Splits an assistant message's parts into a leading slice, a collapsible
 * work-steps block (all tool calls, reasoning, and transitional text up to and
 * including the last tool call), and the trailing final answer.
 *
 * Grouping activates when a message has multiple tool calls or any transitional
 * text / reasoning before its last tool call. A single bare tool call with no
 * transitional prose or reasoning stays ungrouped so it is not double-wrapped.
 */
export function partitionWorkSteps(
  parts: readonly WorkStepPart[],
): WorkStepsPartition {
  const allIndices = parts.map((_, index) => index);
  const toolCallIndices: number[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    if (parts[i].type === 'tool-call') {
      toolCallIndices.push(i);
    }
  }
  if (toolCallIndices.length === 0) {
    return {
      beforeIndices: allIndices,
      stepIndices: [],
      afterIndices: [],
      toolCallCount: 0,
      hasPendingApproval: false,
      hasFinalText: false,
    };
  }

  const lastToolIndex = toolCallIndices[toolCallIndices.length - 1];
  let firstWorkIndex = toolCallIndices[0];
  for (let i = 0; i < firstWorkIndex; i += 1) {
    const part = parts[i];
    if (isNonEmptyText(part) || isNonEmptyReasoning(part)) {
      firstWorkIndex = i;
      break;
    }
  }

  let hasIntermediateText = false;
  let hasIntermediateReasoning = false;
  for (let i = firstWorkIndex; i < lastToolIndex; i += 1) {
    if (isNonEmptyText(parts[i])) hasIntermediateText = true;
    if (isNonEmptyReasoning(parts[i])) hasIntermediateReasoning = true;
  }

  const shouldGroup =
    toolCallIndices.length >= 2 ||
    hasIntermediateText ||
    hasIntermediateReasoning;
  if (!shouldGroup) {
    return {
      beforeIndices: allIndices,
      stepIndices: [],
      afterIndices: [],
      toolCallCount: toolCallIndices.length,
      hasPendingApproval: toolCallIndices.some(i =>
        isPendingApproval(parts[i]),
      ),
      hasFinalText: parts.slice(lastToolIndex + 1).some(isFinalAnswerPart),
    };
  }

  const beforeIndices = allIndices.slice(0, firstWorkIndex);
  const stepIndices = allIndices.slice(firstWorkIndex, lastToolIndex + 1);
  const afterIndices = allIndices.slice(lastToolIndex + 1);

  return {
    beforeIndices,
    stepIndices,
    afterIndices,
    toolCallCount: toolCallIndices.length,
    hasPendingApproval: stepIndices.some(i => isPendingApproval(parts[i])),
    hasFinalText: afterIndices.some(i => isFinalAnswerPart(parts[i])),
  };
}

/** Label for the collapsible work-steps toggle row. */
export function workStepsSummary(
  t: Translate,
  toolCallCount: number,
  running: boolean,
): string {
  return running
    ? t('workSteps.running', { count: toolCallCount })
    : t('workSteps.done', { count: toolCallCount });
}
