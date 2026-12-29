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

import { createContext, useContext, useId, useMemo, useState } from 'react';
import {
  MessagePrimitive,
  useAuiState,
  type ReasoningMessagePartProps,
  type TextMessagePartProps,
} from '@assistant-ui/react';
import { RiArrowRightSLine } from '@remixicon/react';
import type { ChatRunUsage } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import {
  hasLaterDelegationPlan,
  PROPOSE_DELEGATION_TOOL,
  visibleDelegationProposals,
} from '../domain/delegationResult';
import { rawTextOfParts } from '../domain/messageText';
import { runIdOfMessage } from '../domain/modelInputs';
import { UPDATE_PLAN_TOOL } from '../domain/plan';
import {
  partitionWorkSteps,
  workStepsSummary,
  type WorkStepPart,
} from '../domain/workSteps';
import { aiChatTranslationRef } from '../translation';
import {
  PinnedProposeDelegationResult,
  ProposeDelegationSupersededContext,
  ProposeDelegationToolCall,
} from './DelegationAutoApproveCard';
import { MarkdownText } from './MarkdownText';
import { MessageActions } from './MessageActions';
import { messageDataComponents } from './MessageDataParts';
import { ModelInputs } from './ModelInputs';
import { PlanToolCall } from './PlanCard';
import { ReasoningBlock } from './ReasoningBlock';
import { RunUsageLine } from './RunUsage';
import { cx } from './styles';
import {
  PinnedToolResult,
  ToolCall,
  ToolCallViewContext,
  WorkStepToolCall,
} from './ToolCallCard';
import { isPinnedToolResult } from './ToolResult';

/** The usage of the runs that ended, by the id of their assistant message. */
export const RunUsageContext = createContext<Record<string, ChatRunUsage>>({});

/** Retries the last run; undefined while that is not possible. */
export const RetryActionContext = createContext<(() => void) | undefined>(
  undefined,
);

/** A response is on its way. */
export const BusyContext = createContext<boolean>(false);

function AssistantText({ text }: TextMessagePartProps) {
  if (!text) return null;
  return (
    <div className={cx('chat-message', 'chat-message-assistant')}>
      <MarkdownText />
    </div>
  );
}

/** The reasoning of a step, closed until the user opens it. */
function AssistantReasoning({ text }: ReasoningMessagePartProps) {
  return <ReasoningBlock text={text} />;
}

/**
 * What the run of this assistant message used, and what its model saw, once
 * the run has ended.
 */
function AssistantUsage() {
  const id = useAuiState(s => s.message.id);
  const usage = useContext(RunUsageContext)[id];
  const runId = runIdOfMessage(id);
  if (!usage) return null;
  return (
    <>
      <RunUsageLine usage={usage} />
      {runId !== undefined && <ModelInputs runId={runId} />}
    </>
  );
}

const assistantPartComponents = {
  Text: AssistantText,
  Reasoning: AssistantReasoning,
  data: messageDataComponents,
  tools: {
    by_name: {
      [UPDATE_PLAN_TOOL]: PlanToolCall,
      [PROPOSE_DELEGATION_TOOL]: ProposeDelegationToolCall,
    },
    Fallback: ToolCall,
  },
};

const assistantWorkStepPartComponents = {
  Text: AssistantText,
  Reasoning: AssistantReasoning,
  data: messageDataComponents,
  tools: {
    by_name: { [UPDATE_PLAN_TOOL]: PlanToolCall },
    Fallback: WorkStepToolCall,
  },
};

const pinnedToolResultPartComponents = {
  tools: {
    by_name: {
      [PROPOSE_DELEGATION_TOOL]: PinnedProposeDelegationResult,
    },
    Fallback: PinnedToolResult,
  },
};

function AssistantWorkSteps({
  stepIndices,
  toolCallCount,
  hasPendingApproval,
  hasFinalText,
  isRunning,
}: {
  stepIndices: readonly number[];
  toolCallCount: number;
  hasPendingApproval: boolean;
  hasFinalText: boolean;
  isRunning: boolean;
}) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const [userExpanded, setUserExpanded] = useState<boolean | undefined>(
    undefined,
  );
  const bodyId = useId();
  const autoExpanded = isRunning || !hasFinalText;
  const expanded = hasPendingApproval ? true : userExpanded ?? autoExpanded;
  const label = workStepsSummary(t, toolCallCount, isRunning);

  return (
    <div className={cx('chat-work-steps')}>
      <button
        type="button"
        className={cx('chat-work-steps-toggle')}
        aria-expanded={expanded}
        aria-controls={bodyId}
        disabled={hasPendingApproval}
        onClick={() => setUserExpanded(!expanded)}
      >
        <RiArrowRightSLine
          size={16}
          aria-hidden="true"
          className={cx(
            'chat-work-steps-chevron',
            expanded && 'chat-work-steps-chevron-open',
          )}
        />
        <span>{label}</span>
      </button>
      {expanded && (
        <div id={bodyId} className={cx('chat-work-steps-body')}>
          {stepIndices.map(index => (
            <MessagePrimitive.PartByIndex
              key={index}
              index={index}
              components={assistantWorkStepPartComponents}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** An answer: its steps, collapsed when it has a final text, its text and its usage. */
export function AssistantMessage() {
  const busy = useContext(BusyContext);
  const { toolResults } = useContext(ToolCallViewContext);
  const parts = useAuiState(s => s.message.parts);
  const seq = useAuiState(
    s => s.message.metadata?.custom?.seq as number | undefined,
  );
  const isLast = useAuiState(s => s.message.isLast);
  const onRetry = useContext(RetryActionContext);
  const isRunning = useAuiState(
    s => s.message.status?.type === 'running' || (busy && s.message.isLast),
  );
  const hasPreviousAnswer = useMemo(
    () =>
      parts.some(
        part => part.type === 'data' && part.name === 'previous-answer',
      ),
    [parts],
  );
  const partition = useMemo(
    () => partitionWorkSteps(parts as readonly WorkStepPart[]),
    [parts],
  );
  const messageId = useAuiState(s => s.message.id);
  const threadMessages = useAuiState(s => s.thread.messages);
  const hasLaterPlan = useMemo(
    () => hasLaterDelegationPlan(threadMessages, messageId),
    [messageId, threadMessages],
  );
  const pinnedToolIndices = useMemo(() => {
    const proposals = visibleDelegationProposals(
      parts,
      partition.stepIndices,
      hasLaterPlan,
    );
    return partition.stepIndices.filter(index => {
      const part = parts[index];
      return (
        part?.type === 'tool-call' &&
        (isPinnedToolResult(part.toolName, toolResults) || proposals.has(index))
      );
    });
  }, [hasLaterPlan, partition.stepIndices, parts, toolResults]);
  const copyText = useMemo(() => {
    const typed = parts as ReadonlyArray<{ type: string; text?: string }>;
    if (partition.stepIndices.length === 0) {
      return rawTextOfParts(typed);
    }
    return rawTextOfParts(typed, [
      ...partition.beforeIndices,
      ...partition.afterIndices,
    ]);
  }, [
    parts,
    partition.afterIndices,
    partition.beforeIndices,
    partition.stepIndices.length,
  ]);

  const showActions = !isRunning && (!hasPreviousAnswer || Boolean(copyText));
  const retryHandler =
    isLast && Boolean(copyText) && !hasPreviousAnswer ? onRetry : undefined;

  if (partition.stepIndices.length === 0) {
    return (
      <MessagePrimitive.Root style={{ display: 'contents' }}>
        <ProposeDelegationSupersededContext.Provider value={hasLaterPlan}>
          <MessagePrimitive.Parts components={assistantPartComponents} />
        </ProposeDelegationSupersededContext.Provider>
        {showActions && (
          <MessageActions
            text={copyText}
            seq={seq}
            align="start"
            onRetry={retryHandler}
          />
        )}
        <AssistantUsage />
      </MessagePrimitive.Root>
    );
  }

  return (
    <MessagePrimitive.Root style={{ display: 'contents' }}>
      {partition.beforeIndices.map(index => (
        <MessagePrimitive.PartByIndex
          key={index}
          index={index}
          components={assistantPartComponents}
        />
      ))}
      <AssistantWorkSteps
        stepIndices={partition.stepIndices}
        toolCallCount={partition.toolCallCount}
        hasPendingApproval={partition.hasPendingApproval}
        hasFinalText={partition.hasFinalText}
        isRunning={isRunning}
      />
      {partition.afterIndices.map(index => (
        <MessagePrimitive.PartByIndex
          key={index}
          index={index}
          components={assistantPartComponents}
        />
      ))}
      {pinnedToolIndices.map(index => (
        <MessagePrimitive.PartByIndex
          key={`pinned-${index}`}
          index={index}
          components={pinnedToolResultPartComponents}
        />
      ))}
      {showActions && (
        <MessageActions
          text={copyText}
          seq={seq}
          align="start"
          onRetry={retryHandler}
        />
      )}
      <AssistantUsage />
    </MessagePrimitive.Root>
  );
}
