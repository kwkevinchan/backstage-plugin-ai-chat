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
  AuiIf,
  MessagePrimitive,
  ThreadPrimitive,
  useAuiState,
  type DataMessagePartProps,
  type ReasoningMessagePartProps,
  type TextMessagePartProps,
} from '@assistant-ui/react';
import { Button } from '@backstage/ui';
import {
  RiArrowRightSLine,
  RiCheckLine,
  RiFileCopyLine,
  RiGitBranchLine,
  RiRefreshLine,
  RiSparkling2Line,
} from '@remixicon/react';
import type {
  ChatInsertedData,
  ChatNoticeData,
  ChatPlan,
  ChatRunUsage,
  ChatStepModelInput,
  ChatTool,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatToolResultsApi } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { useCopyToClipboard } from '../application/useCopyToClipboard';
import type { DecisionInfo, RunEndNotice } from '../domain/itemsToMessages';
import { runIdOfMessage } from '../domain/modelInputs';
import { referenceInputOf, type ShownReference } from '../domain/references';
import { UPDATE_PLAN_TOOL } from '../domain/plan';
import type {
  ChatPreviousAnswerData,
  ChatSummaryData,
  ChatUnreadData,
  OutgoingMessage,
} from '../domain/types';
import {
  partitionWorkSteps,
  workStepsSummary,
  type WorkStepPart,
} from '../domain/workSteps';
import { chatAttachmentsOf } from '../adapters/assistantUi/attachmentAdapter';
import { ChatImages, messageAttachmentComponents } from './Attachments';
import {
  PROPOSE_DELEGATION_TOOL,
  PinnedProposeDelegationResult,
  ProposeDelegationSupersededContext,
  ProposeDelegationToolCall,
  isSuccessfulProposeDelegationPart,
  parseAutoApproveDelegationResult,
  parseInformationMissingDelegationResult,
} from './DelegationAutoApproveCard';
import { MarkdownText } from './MarkdownText';
import { ModelInputs, ModelInputsLoaderContext } from './ModelInputs';
import { PlanList, PlanToolCall } from './PlanCard';
import { ReasoningBlock } from './ReasoningBlock';
import { RunUsageLine } from './RunUsage';
import { MessageReferences } from './SendContents';
import { cx } from './styles';
import { SummaryBlock } from './SummaryBlock';
import {
  PinnedToolResult,
  ToolCall,
  ToolCallViewContext,
  WorkStepToolCall,
} from './ToolCallCard';
import { isPinnedToolResult } from './ToolResult';

/** The text of each notice code, for the screen. */
export const NOTICE_TEXT: Record<ChatNoticeData['code'], string> = {
  summarizing: 'Summarizing the earlier part of the conversation...',
  context_trimmed: 'Earlier content was left out of what the assistant reads.',
};

/** The request waits for a place: a full backend refused it, and it is sent again. */
export const BUSY_WAIT_TEXT = 'The server is busy. Trying again...';

/** The label of an inserted message that the run ended without reading. */
export const UNREAD_TEXT = 'The agent did not read this message.';

export const EMPTY_TEXT =
  'Ask a question. The assistant can use the actions of Backstage as you. ' +
  'Actions that only read run at once; every action that changes something ' +
  'waits for your approval here.';

export interface MessageListProps {
  /** A response is on its way. */
  busy: boolean;
  /** Set while a decision is being sent: the cards cannot be used. */
  disabled: boolean;
  notice?: ChatNoticeData['code'];
  /** A full backend refused the request, and it waits to be sent again. */
  busyWait?: boolean;
  /** The tools of the session by id, and who decided which call. */
  tools?: Record<string, ChatTool>;
  decisions?: Record<string, DecisionInfo>;
  /** The result components of the plugins, by action id. */
  toolResults?: AiChatToolResultsApi;
  /** The screen cannot change anything: an expired or a shared session. */
  toolResultsReadOnly?: boolean;
  error?: string;
  /** The last run stopped before it gave an answer. */
  interrupted?: boolean;
  /** Unified failure or truncation notice for the last run. */
  runEndNotice?: RunEndNotice;
  /** Retries the last run in place (replaces Send the message again when available). */
  onRetry?(): void;
  /** Sends the first message of the run again (the run gave no answer). */
  onSendAgain?(): void;
  /** Sends a message that the run did not read again, with its images and references. */
  onSendTextAgain?(message: OutgoingMessage): void;
  /** Forks the conversation up to and including the given persisted item seq. */
  onForkFromSeq?(upToSeq: number): void;
  /** A fork request is currently in progress. */
  forking?: boolean;
  /** Opens a related session (such as a delegated sub-session). */
  onOpenSession?(sessionId: string): void;
  /** The usage of the runs that ended, by the id of their assistant message. */
  runUsage?: Record<string, ChatRunUsage>;
  /**
   * Reads what the model got in each step of a run (D-34). Only for the
   * owner; without it, no "What the model saw" is shown.
   */
  loadModelInputs?(runId: string): Promise<ChatStepModelInput[]>;
}

const NO_REFERENCES: ShownReference[] = [];
const NO_USAGE: Record<string, ChatRunUsage> = {};

const RunUsageContext = createContext<Record<string, ChatRunUsage>>({});

const SendTextAgainContext = createContext<
  ((message: OutgoingMessage) => void) | undefined
>(undefined);

const ForkActionContext = createContext<{
  onFork?: (upToSeq: number) => void;
  forking: boolean;
}>({ forking: false });

const RetryActionContext = createContext<(() => void) | undefined>(undefined);

const OpenSessionContext = createContext<
  ((sessionId: string) => void) | undefined
>(undefined);

function rawTextOfParts(
  parts: ReadonlyArray<{ type: string; text?: string }>,
  indices?: readonly number[],
): string {
  const selected = indices ? indices.map(i => parts[i]) : parts;
  return selected
    .filter(
      (part): part is { type: 'text'; text: string } =>
        part?.type === 'text' &&
        typeof part.text === 'string' &&
        part.text.length > 0,
    )
    .map(part => part.text)
    .join('\n\n');
}

function MessageActions({
  text,
  seq,
  align,
  onRetry,
}: {
  text?: string;
  seq?: number;
  align: 'start' | 'end';
  onRetry?: () => void;
}) {
  const { copied, copy } = useCopyToClipboard();
  const { onFork, forking } = useContext(ForkActionContext);
  const canCopy = Boolean(text);
  const canFork = Boolean(onFork && typeof seq === 'number');
  const canRetry = Boolean(onRetry);
  if (!canCopy && !canFork && !canRetry) return null;
  return (
    <div
      className={cx(
        'chat-message-actions',
        align === 'end'
          ? 'chat-message-actions-user'
          : 'chat-message-actions-assistant',
      )}
    >
      {canCopy && text && (
        <>
          <button
            type="button"
            className={cx(
              'chat-copy-button',
              copied && 'chat-copy-button-copied',
            )}
            aria-label={copied ? 'Copied' : 'Copy message'}
            onClick={() => void copy(text)}
          >
            {copied ? (
              <RiCheckLine size="1em" aria-hidden="true" />
            ) : (
              <RiFileCopyLine size="1em" aria-hidden="true" />
            )}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          <span className={cx('chat-sr-only')} role="status" aria-live="polite">
            {copied ? 'Copied' : ''}
          </span>
        </>
      )}
      {canFork && onFork && typeof seq === 'number' && (
        <button
          type="button"
          className={cx('chat-copy-button')}
          aria-label="Fork from here"
          disabled={forking}
          onClick={() => onFork(seq)}
        >
          <RiGitBranchLine size="1em" aria-hidden="true" />
          <span>Fork from here</span>
        </button>
      )}
      {canRetry && onRetry && (
        <button
          type="button"
          className={cx('chat-copy-button')}
          aria-label="Retry"
          onClick={onRetry}
        >
          <RiRefreshLine size="1em" aria-hidden="true" />
          <span>Retry</span>
        </button>
      )}
    </div>
  );
}

function UserText({ text }: TextMessagePartProps) {
  if (!text) return null;
  return <div className={cx('chat-message', 'chat-message-user')}>{text}</div>;
}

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

/** A message that the user added to the run, shown where the model read it. */
function Inserted({ data }: DataMessagePartProps<ChatInsertedData>) {
  return (
    <>
      {data.references && data.references.length > 0 && (
        <MessageReferences references={data.references} />
      )}
      {data.text && (
        <div className={cx('chat-message', 'chat-message-user')}>
          {data.text}
        </div>
      )}
      <ChatImages
        attachments={data.attachments ?? []}
        className="chat-message-images"
      />
      <MessageActions text={data.text} seq={data.seq} align="end" />
    </>
  );
}

/** An inserted message that the run ended without reading, and its button. */
function Unread({ data }: DataMessagePartProps<ChatUnreadData>) {
  const onSendTextAgain = useContext(SendTextAgainContext);
  const text = useAuiState(s => {
    const part = s.message.parts.find(p => p.type === 'text');
    return part?.type === 'text' ? part.text : undefined;
  });
  const attachments = useAuiState(s => s.message.attachments);
  const references = useAuiState(
    s =>
      (s.message.metadata?.custom?.references as
        | ShownReference[]
        | undefined) ?? NO_REFERENCES,
  );
  return (
    <div className={cx('chat-unread')} role="status">
      {UNREAD_TEXT}
      {data.sendAgain && onSendTextAgain && text !== undefined && (
        <>
          {' '}
          <Button
            size="small"
            variant="tertiary"
            onPress={() => {
              const images = chatAttachmentsOf(attachments);
              const refs = references.map(referenceInputOf);
              onSendTextAgain({
                text,
                ...(images.length > 0 ? { attachments: images } : {}),
                ...(refs.length > 0 ? { references: refs } : {}),
              });
            }}
          >
            Send this message again
          </Button>
        </>
      )}
    </div>
  );
}

/**
 * Renders a `data-plan` part when no `update_plan` tool call is present in the
 * message (for example, in a copied session where tool calls are omitted).
 */
function PlanData({ data: plan }: DataMessagePartProps<ChatPlan>) {
  const hasPlanToolCall = useAuiState(s =>
    s.message.parts.some(
      p => p.type === 'tool-call' && p.toolName === UPDATE_PLAN_TOOL,
    ),
  );
  if (hasPlanToolCall) return null;
  return <PlanList plan={plan} />;
}

function Summary({ data: summary }: DataMessagePartProps<ChatSummaryData>) {
  return <SummaryBlock data={summary} />;
}

function PreviousAnswer({
  data: prev,
}: DataMessagePartProps<ChatPreviousAnswerData>) {
  return (
    <details className={cx('chat-previous-answer')}>
      <summary>Previous answer</summary>
      <div className={cx('chat-previous-answer-body')}>
        <div className={cx('chat-previous-answer-text')}>{prev.text}</div>
      </div>
    </details>
  );
}

function RetryDivider() {
  return (
    <div className={cx('chat-retry-divider')} role="separator">
      <span>Retried</span>
    </div>
  );
}

// The run, the notices and the other data parts are shown outside the
// messages or not at all.
const Hidden = () => null;

const data = {
  by_name: {
    inserted: Inserted,
    unread: Unread,
    plan: PlanData,
    summary: Summary,
    'previous-answer': PreviousAnswer,
    retry: RetryDivider,
  },
  Fallback: Hidden,
};

/** The references of the user message, as `toThreadMessage` keeps them. */
function UserReferences() {
  const references = useAuiState(
    s =>
      (s.message.metadata?.custom?.references as
        | ShownReference[]
        | undefined) ?? NO_REFERENCES,
  );
  return <MessageReferences references={references} />;
}

function UserMessage() {
  const seq = useAuiState(
    s => s.message.metadata?.custom?.seq as number | undefined,
  );
  const parts = useAuiState(s => s.message.parts);
  const isRetry = useMemo(
    () => parts.some(part => part.type === 'data' && part.name === 'retry'),
    [parts],
  );
  const hasUnread = useMemo(
    () => parts.some(part => part.type === 'data' && part.name === 'unread'),
    [parts],
  );
  const rawText = useMemo(
    () =>
      rawTextOfParts(parts as ReadonlyArray<{ type: string; text?: string }>),
    [parts],
  );
  if (isRetry) {
    return (
      <MessagePrimitive.Root style={{ display: 'contents' }}>
        <MessagePrimitive.Parts components={{ Text: UserText, data }} />
      </MessagePrimitive.Root>
    );
  }
  return (
    <MessagePrimitive.Root style={{ display: 'contents' }}>
      <UserReferences />
      <AuiIf condition={s => (s.message.attachments?.length ?? 0) > 0}>
        <ul className={cx('chat-images', 'chat-message-images')}>
          <MessagePrimitive.Attachments
            components={messageAttachmentComponents}
          />
        </ul>
      </AuiIf>
      <MessagePrimitive.Parts components={{ Text: UserText, data }} />
      <MessageActions
        text={rawText}
        seq={hasUnread ? undefined : seq}
        align="end"
      />
    </MessagePrimitive.Root>
  );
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

const BusyContext = createContext<boolean>(false);

const assistantPartComponents = {
  Text: AssistantText,
  Reasoning: AssistantReasoning,
  data,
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
  data,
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
  const [userExpanded, setUserExpanded] = useState<boolean | undefined>(
    undefined,
  );
  const bodyId = useId();
  const autoExpanded = isRunning || !hasFinalText;
  const expanded = hasPendingApproval ? true : userExpanded ?? autoExpanded;
  const label = workStepsSummary(toolCallCount, isRunning);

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

function AssistantMessage() {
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
  const hasLaterProposeSuccess = useMemo(() => {
    const currentIdx = threadMessages.findIndex(m => m.id === messageId);
    if (currentIdx < 0) return false;
    for (let i = currentIdx + 1; i < threadMessages.length; i += 1) {
      const msg = threadMessages[i];
      if (msg.role !== 'assistant') continue;
      for (const part of msg.content) {
        if (
          part.type === 'tool-call' &&
          part.toolName === PROPOSE_DELEGATION_TOOL &&
          isSuccessfulProposeDelegationPart(part)
        ) {
          return true;
        }
      }
    }
    return false;
  }, [messageId, threadMessages]);
  const pinnedToolIndices = useMemo(() => {
    let lastLocalSuccessIndex = -1;
    let lastUnresolvedProposeIndex = -1;
    for (const index of partition.stepIndices) {
      const part = parts[index];
      if (
        part?.type === 'tool-call' &&
        part.toolName === PROPOSE_DELEGATION_TOOL
      ) {
        if (isSuccessfulProposeDelegationPart(part)) {
          lastLocalSuccessIndex = index;
        } else if (
          part.isError ||
          parseInformationMissingDelegationResult(part.result) !== undefined
        ) {
          lastUnresolvedProposeIndex = index;
        }
      }
    }
    const shouldPinNotice =
      !hasLaterProposeSuccess &&
      lastUnresolvedProposeIndex > lastLocalSuccessIndex;

    return partition.stepIndices.filter(index => {
      const part = parts[index];
      if (part?.type !== 'tool-call' || typeof part.toolName !== 'string') {
        return false;
      }
      if (isPinnedToolResult(part.toolName, toolResults)) {
        return true;
      }
      if (part.toolName === PROPOSE_DELEGATION_TOOL) {
        if (
          !part.isError &&
          parseAutoApproveDelegationResult(part.result) !== undefined
        ) {
          return true;
        }
        return shouldPinNotice && index === lastUnresolvedProposeIndex;
      }
      return false;
    });
  }, [hasLaterProposeSuccess, partition.stepIndices, parts, toolResults]);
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
        <ProposeDelegationSupersededContext.Provider
          value={hasLaterProposeSuccess}
        >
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

const messageComponents = { UserMessage, AssistantMessage };

/**
 * The messages of the session with their tool calls, and what the run says,
 * in the viewport of assistant-ui, which follows new content while the view
 * is at the end.
 */
export function MessageList(props: MessageListProps) {
  const empty = useAuiState(s => s.thread.messages.length === 0);
  const forkAction = useMemo(
    () => ({ onFork: props.onForkFromSeq, forking: Boolean(props.forking) }),
    [props.onForkFromSeq, props.forking],
  );
  const hasBottomNotice = Boolean(props.runEndNotice || props.interrupted);
  const actionBarRetry =
    !props.busy && !hasBottomNotice ? props.onRetry : undefined;
  return (
    <BusyContext.Provider value={props.busy}>
      <ToolCallViewContext.Provider
        value={{
          tools: props.tools,
          decisions: props.decisions,
          disabled: props.disabled || props.busy,
          toolResults: props.toolResults,
          toolResultsReadOnly: props.toolResultsReadOnly,
        }}
      >
        <SendTextAgainContext.Provider value={props.onSendTextAgain}>
          <ForkActionContext.Provider value={forkAction}>
            <RetryActionContext.Provider value={actionBarRetry}>
              <OpenSessionContext.Provider value={props.onOpenSession}>
                <RunUsageContext.Provider value={props.runUsage ?? NO_USAGE}>
                  <ModelInputsLoaderContext.Provider
                    value={props.loadModelInputs}
                  >
                    <ThreadPrimitive.Viewport
                      className={cx('chat-timeline')}
                      role="region"
                      aria-label="Conversation"
                      aria-busy={props.busy}
                    >
                      <div className={cx('chat-timeline-inner')}>
                        {empty && !props.error && (
                          <div className={cx('chat-empty')}>
                            <div
                              className={cx('chat-empty-icon')}
                              aria-hidden="true"
                            >
                              <RiSparkling2Line size={24} />
                            </div>
                            <p className={cx('chat-empty-text')}>
                              {EMPTY_TEXT}
                            </p>
                          </div>
                        )}
                        <ThreadPrimitive.Messages
                          components={messageComponents}
                        />
                        {props.notice && (
                          <div className={cx('chat-notice')} role="status">
                            {NOTICE_TEXT[props.notice]}
                          </div>
                        )}
                        {props.busyWait && (
                          <div className={cx('chat-notice')} role="status">
                            {BUSY_WAIT_TEXT}
                          </div>
                        )}
                        {hasBottomNotice && !props.busy && (
                          <div className={cx('chat-notice')} role="status">
                            {props.runEndNotice?.text ??
                              'The last run stopped before it gave an answer.'}
                            {props.onRetry ? (
                              <>
                                {' '}
                                <Button
                                  size="small"
                                  variant="tertiary"
                                  onPress={props.onRetry}
                                >
                                  Retry
                                </Button>
                              </>
                            ) : (
                              props.onSendAgain && (
                                <>
                                  {' '}
                                  <Button
                                    size="small"
                                    variant="tertiary"
                                    onPress={props.onSendAgain}
                                  >
                                    Send the message again
                                  </Button>
                                </>
                              )
                            )}
                          </div>
                        )}
                        {props.error && (
                          <div className={cx('chat-error')} role="alert">
                            {props.error}
                          </div>
                        )}
                      </div>
                    </ThreadPrimitive.Viewport>
                  </ModelInputsLoaderContext.Provider>
                </RunUsageContext.Provider>
              </OpenSessionContext.Provider>
            </RetryActionContext.Provider>
          </ForkActionContext.Provider>
        </SendTextAgainContext.Provider>
      </ToolCallViewContext.Provider>
    </BusyContext.Provider>
  );
}
