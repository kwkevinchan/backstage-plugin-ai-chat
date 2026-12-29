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

import { useMemo } from 'react';
import { ThreadPrimitive, useAuiState } from '@assistant-ui/react';
import { Button } from '@backstage/ui';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import type {
  ChatNoticeData,
  ChatRunUsage,
  ChatStepModelInput,
  ChatTool,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatToolResultsApi } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import {
  RUN_STOPPED_TEXT,
  type DecisionInfo,
  type RunEndNotice,
} from '../domain/sessionState';
import type { OutgoingMessage } from '../domain/types';
import { aiChatTranslationRef, type Translate } from '../translation';
import { textOf, type UiText } from '../domain/uiText';
import {
  AssistantMessage,
  BusyContext,
  RetryActionContext,
  RunUsageContext,
} from './AssistantMessage';
import { EmptyChat } from './ConversationPlaceholders';
import { ForkActionContext } from './MessageActions';
import { SendTextAgainContext } from './MessageDataParts';
import { ModelInputsLoaderContext } from './ModelInputs';
import { cx } from './styles';
import { ToolCallViewContext } from './ToolCallCard';
import { UserMessage } from './UserMessage';

/** The text of each notice code, for the screen. */
const NOTICE_TEXT: Record<ChatNoticeData['code'], (t: Translate) => string> = {
  summarizing: t => t('conversation.summarizing'),
  context_trimmed: t => t('conversation.contextTrimmed'),
};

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
  /** True when the user is viewing the standalone AI Chat route. */
  onChatRootPath?: boolean;
  error?: UiText;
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
  /** The usage of the runs that ended, by the id of their assistant message. */
  runUsage?: Record<string, ChatRunUsage>;
  /**
   * Reads what the model got in each step of a run (D-34). Only for the
   * owner; without it, no "What the model saw" is shown.
   */
  loadModelInputs?(runId: string): Promise<ChatStepModelInput[]>;
}

const NO_USAGE: Record<string, ChatRunUsage> = {};

const messageComponents = { UserMessage, AssistantMessage };

/**
 * The messages of the session with their tool calls, and what the run says,
 * in the viewport of assistant-ui, which follows new content while the view
 * is at the end.
 */
export function MessageList(props: MessageListProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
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
          onChatRootPath: props.onChatRootPath,
        }}
      >
        <SendTextAgainContext.Provider value={props.onSendTextAgain}>
          <ForkActionContext.Provider value={forkAction}>
            <RetryActionContext.Provider value={actionBarRetry}>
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
                      {empty && !props.error && <EmptyChat />}
                      <ThreadPrimitive.Messages
                        components={messageComponents}
                      />
                      {props.notice && (
                        <div className={cx('chat-notice')} role="status">
                          {NOTICE_TEXT[props.notice](t)}
                        </div>
                      )}
                      {props.busyWait && (
                        <div className={cx('chat-notice')} role="status">
                          {t('conversation.busyWait')}
                        </div>
                      )}
                      {hasBottomNotice && !props.busy && (
                        <div className={cx('chat-notice')} role="status">
                          {textOf(
                            t,
                            props.runEndNotice?.text ?? RUN_STOPPED_TEXT,
                          )}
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
                          {textOf(t, props.error)}
                        </div>
                      )}
                    </div>
                  </ThreadPrimitive.Viewport>
                </ModelInputsLoaderContext.Provider>
              </RunUsageContext.Provider>
            </RetryActionContext.Provider>
          </ForkActionContext.Provider>
        </SendTextAgainContext.Provider>
      </ToolCallViewContext.Provider>
    </BusyContext.Provider>
  );
}
