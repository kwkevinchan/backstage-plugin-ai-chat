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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { AssistantRuntimeProvider, ThreadPrimitive } from '@assistant-ui/react';
import { useApiHolder } from '@backstage/core-plugin-api';
import type { JsonObject } from '@backstage/types';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import {
  aiChatToolResultsApiRef,
  AsyncTaskActionsProvider,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';
import type {
  ChatAttachment,
  ChatInputConfig,
  ChatPageContext,
  ChatReferenceInput,
  ChatSession,
  ChatSessionDetail,
  ChatToolset,
  SessionSignalActivity,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatApi } from '../api';
import type { AttachmentSource } from '../adapters/assistantUi/attachmentAdapter';
import { useQueueAdapter } from '../adapters/assistantUi/queueAdapter';
import {
  putBackIntoBox,
  useSessionRuntime,
} from '../adapters/assistantUi/sessionRuntime';
import { usePageCapture } from '../adapters/usePageCapture';
import {
  createSendContentsStore,
  useSendContents,
  type SendContentsStore,
} from '../application/sendContents';
import {
  isOnChatRootPath,
  useChatRootPath,
  useIsChatPageMounted,
} from '../application/useChatRootPath';
import { useA2AAuth, type A2AAuthState } from '../application/useA2AAuth';
import { useDelegations } from '../application/useDelegations';
import { useInputConfig } from '../application/useInputConfig';
import {
  useMcpServers,
  type McpServersState,
} from '../application/useMcpServers';
import { usePageContext } from '../application/usePageContext';
import { useReportActivity } from '../application/useReportActivity';
import { useSessionChat } from '../application/useSessionChat';
import { useSessionSettings } from '../application/useSessionSettings';
import { useSessionShares } from '../application/useSessionShares';
import { useSessionTools } from '../application/useSessionTools';
import { useViewerRef } from '../application/useViewerRef';
import {
  A2AAuthActionsContext,
  A2AAuthErrorBanner,
} from './A2AAuthRequiredToolResult';
import { latestContextInputTokens } from '../domain/contextGauge';
import { draftBeforeAuth } from '../domain/sessionState';
import type { OutgoingMessage } from '../domain/types';
import { aiChatTranslationRef, type Translate } from '../translation';
import { textOf, type UiText } from '../domain/uiText';
import { AttachmentLoaderContext, RejectionNotes } from './Attachments';
import { Composer } from './Composer';
import { ComposerQueue, DRAFT_RECOVERED_TEXT } from './ComposerQueue';
import { DelegationRegion } from './DelegationRegion';
import { McpAuthErrorBanner } from './McpAccountsPanel';
import { MessageList } from './MessageList';
import { LiveShareBanner, SharedConversationBanner } from './SessionBanners';
import { SessionToolbar } from './SessionToolbar';
import { ShareDialog } from './ShareDialog';
import { cx } from './styles';

/** The limit of the queue until the input config has answered (the default of the backend). */
const DEFAULT_QUEUE_MAX = 5;

/**
 * What the box says it does with a message. While a run goes on Enter inserts
 * and Ctrl or Cmd with Enter queues; a run that waits for a decision only
 * queues.
 */
function composerTexts(
  t: Translate,
  state: {
    waiting: boolean;
    running: boolean;
    queuePaused: boolean;
  },
): { hint?: string; placeholder?: string } {
  if (state.waiting) {
    return {
      hint: t('composer.hintWaiting'),
      placeholder: t('composer.placeholderWaiting'),
    };
  }
  if (state.running) {
    return { placeholder: t('composer.placeholderRunning') };
  }
  return state.queuePaused ? { hint: t('composer.hintAfterSend') } : {};
}

export interface SessionViewProps {
  api: AiChatApi;
  detail: ChatSessionDetail;
  toolsets: ChatToolset[];
  /**
   * Personal OAuth MCP server state already loaded by the host container.
   * When omitted, `SessionView` loads it via `useMcpServers`.
   */
  mcpServers?: McpServersState;
  /**
   * A2A OAuth state already loaded by the host container.
   * When omitted, `SessionView` loads it via `useA2AAuth`.
   */
  a2aAuth?: A2AAuthState;
  /**
   * Input configuration already loaded by the host container (e.g. `AiChatPanel`
   * or `ChatPage`). When omitted, `SessionView` fetches it via `useInputConfig`.
   */
  inputConfig?: ChatInputConfig;
  /** The message to send when the session opens, for a session just created. */
  firstMessage?: string;
  /** Images of that first message. */
  firstAttachments?: ChatAttachment[];
  /** References of that first message. */
  firstReferences?: ChatReferenceInput[];
  /**
   * The page of each message. The panel passes the launch and the path at
   * send time. Omitted, the route is used.
   */
  page?: ChatPageContext;
  /**
   * The references and the page switch of the box. The panel and the chat
   * page keep one across their conversations; omitted, the view keeps its own.
   */
  contents?: SendContentsStore;
  /** What counts as another page for the page switch; see `useSendContents`. */
  pageKey?: string;
  /** Live run activity from the session list (Signals or fallback polling). */
  liveActivity?: ChatSession['activity'];
  /** Notifies parent containers (e.g. `AiChatPanel`) of local run activity transitions. */
  onActivityChange?(activity: SessionSignalActivity): void;
  onChanged?(): void;
  /** Called after a sharee copies this session into their own new session (SH-04). */
  onForked?(session: ChatSession): void;
}

/** One session: its messages, the toolsets, the input box. Keyed by the session. */
export function SessionView(props: SessionViewProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const { api, detail, toolsets } = props;
  const location = useLocation();
  const routePage = usePageContext();
  const chatRootPath = useChatRootPath();
  const chatPageMounted = useIsChatPageMounted();
  const page = props.page ?? routePage;
  const onChatRootPath =
    (!props.page && chatPageMounted) ||
    isOnChatRootPath(props.page?.path ?? location.pathname, chatRootPath);
  const hasExternalInputConfig = 'inputConfig' in props;
  const fetchedInputConfig = useInputConfig(api, !hasExternalInputConfig);
  const inputConfig = hasExternalInputConfig
    ? props.inputConfig
    : fetchedInputConfig;
  const hasExternalMcpServers = props.mcpServers !== undefined;
  const fetchedMcpServers = useMcpServers(api, {
    enabled: !hasExternalMcpServers,
  });
  const mcpServers = props.mcpServers ?? fetchedMcpServers;
  const hasExternalA2AAuth = props.a2aAuth !== undefined;
  const fetchedA2AAuth = useA2AAuth(api, {
    enabled: !hasExternalA2AAuth && !detail.shared,
  });
  const a2aAuth = props.a2aAuth ?? fetchedA2AAuth;
  const [ownContents] = useState(createSendContentsStore);
  const contents = useSendContents({
    store: props.contents ?? ownContents,
    page,
    pageKey: props.pageKey,
    inputConfig,
  });
  const sessionId = detail.session.id;
  const settings = useSessionSettings({ api, detail, inputConfig });
  const { modelSelection } = settings;
  const tools = useSessionTools(
    api,
    sessionId,
    `${settings.toolsKey}#mcp:${mcpServers.toolsRevision}`,
  );
  const { prepareMessagePage, prepareApprovalPage, getPortal } = usePageCapture(
    { page, chatRootPath, inputConfig },
  );
  const chat = useSessionChat({
    api,
    detail,
    page: contents.sentPage,
    getPortal,
    prepareMessagePage,
    prepareApprovalPage,
    ...settings.modelOptions,
    firstMessage: props.firstMessage,
    firstAttachments: props.firstAttachments,
    firstReferences: props.firstReferences,
    liveActivity: props.liveActivity,
    onChanged: props.onChanged,
  });
  const [directStartError, setDirectStartError] = useState<string>();
  const viewerRef = useViewerRef();
  const toolResults = useApiHolder().get(aiChatToolResultsApiRef);

  const startTask = useCallback(
    async (sourceId: string, input: JsonObject) => {
      setDirectStartError(undefined);
      const result = await api.startAsyncTask(sessionId, { sourceId, input });
      if (result.error) setDirectStartError(result.error);
      await chat.reload();
    },
    [api, chat, sessionId],
  );

  const running = Boolean(chat.activeRun);
  const waiting = chat.activeRun?.status === 'waiting_approval';
  // A run that goes on, or a response on its way before the run is known.
  const inRun = running || chat.busy;
  useReportActivity({
    waitingApproval: waiting || chat.awaiting.length > 0,
    inRun,
    replied:
      !chat.error &&
      chat.messages.some(message => message.role === 'assistant'),
    onActivityChange: props.onActivityChange,
  });
  const queueMax = inputConfig?.queueMaxMessages ?? DEFAULT_QUEUE_MAX;
  const rejections = useMemo(() => new RejectionNotes(), []);
  const images = inputConfig?.images;
  const attachments = useMemo<AttachmentSource | undefined>(
    () =>
      images && modelSelection.imagesEnabled
        ? {
            limits: images,
            upload: file => api.uploadAttachment(sessionId, file, file.name),
            remove: attachmentId =>
              api.deleteAttachment(sessionId, attachmentId),
            onAdd: rejections.begin,
          }
        : undefined,
    [api, images, modelSelection.imagesEnabled, rejections, sessionId],
  );
  const loadAttachment = useCallback(
    (attachmentId: string) => api.readAttachment(sessionId, attachmentId),
    [api, sessionId],
  );
  const loadModelInputs = useCallback(
    async (runId: string) =>
      (await api.listModelInputs(sessionId, runId)).steps,
    [api, sessionId],
  );
  // The references of the box go with the message the box sends, and leave
  // the box once that message was taken.
  const { take } = contents;
  const { send: chatSend, queueMessage: chatQueueMessage } = chat;
  const sendWithReferences = useCallback(
    async (
      draft: OutgoingMessage,
      deliver: (message: OutgoingMessage) => Promise<boolean>,
    ) => {
      const box = take();
      const sent = await deliver(
        box.references.length > 0
          ? { ...draft, references: box.references }
          : draft,
      );
      if (sent) box.sent();
      return sent;
    },
    [take],
  );
  const send = useCallback(
    (draft: OutgoingMessage) => sendWithReferences(draft, chatSend),
    [chatSend, sendWithReferences],
  );
  const queueMessage = useCallback(
    (draft: OutgoingMessage) => sendWithReferences(draft, chatQueueMessage),
    [chatQueueMessage, sendWithReferences],
  );
  const queue = useQueueAdapter({
    queued: chat.queue,
    inserted: chat.pending,
    send,
    queueMessage,
    editQueued: chat.editQueued,
    removeQueued: chat.removeQueued,
    moveQueued: chat.moveQueued,
    sendQueuedNow: chat.sendQueuedNow,
  });
  const runtime = useSessionRuntime({
    messages: chat.messages,
    isRunning: inRun,
    // A response on its way before its run is known, or a run of the queue
    // that this page is about to follow: the next message would not know
    // where to go.
    isSendDisabled: chat.followingNext || (chat.busy && !running),
    onSend: send,
    onStop: chat.stop,
    onDecide: chat.decide,
    queue,
    attachments,
  });
  // The first message goes back into the box with its references, as the
  // box does with a message that it sent.
  const { firstNotSent } = chat;
  const { add: addReferences } = contents;
  const putBack = useRef<OutgoingMessage>();
  useEffect(() => {
    if (!firstNotSent || putBack.current === firstNotSent) return;
    putBack.current = firstNotSent;
    if (!putBackIntoBox(runtime, firstNotSent)) return;
    if (firstNotSent.references) addReferences(firstNotSent.references);
  }, [addReferences, firstNotSent, runtime]);
  const shared = detail.shared;
  const readOnly = Boolean(shared);
  const sharing = useSessionShares({
    api,
    sessionId,
    readOnly,
    onForked: props.onForked,
  });
  const { fork, forking } = sharing;
  const forkFromSeq = useCallback(
    (seq: number) => {
      void fork(seq);
    },
    [fork],
  );

  const [recoveredNotice, setRecoveredNotice] = useState<UiText>();
  const recoverQueueDraft = useCallback(
    (draft: string) => {
      const existing = runtime.thread.composer.getState().text;
      runtime.thread.composer.setText(
        existing.trim().length > 0 ? `${existing}\n\n${draft}` : draft,
      );
      setRecoveredNotice(DRAFT_RECOVERED_TEXT);
    },
    [runtime],
  );

  const delegationEnabled =
    !readOnly && inputConfig?.delegation?.enabled === true;
  const delegation = useDelegations({
    api,
    sessionId,
    enabled: delegationEnabled,
    inRun,
    settledCount: chat.settledCount,
    onReportDelivered: chat.reload,
  });

  const [connectedA2ATargetId, setConnectedA2ATargetId] = useState<string>();
  // With no task on the remote agent, it has not seen the question: ask it
  // again. Otherwise tell the agent to carry its task on.
  const resumeAfterA2AAuth = useCallback(
    async (targetId: string) => {
      const stored = await api.getSession(sessionId).catch(() => detail);
      await chatSend(
        draftBeforeAuth(stored.items, targetId) ?? {
          text: 'Authorization completed. Please continue.',
        },
      );
    },
    [api, chatSend, detail, sessionId],
  );
  const {
    connectedNotice: a2aConnectedNotice,
    dismissConnectedNotice: dismissA2AConnectedNotice,
  } = a2aAuth;
  const resumedA2ANoticeRef = useRef<unknown>(undefined);
  useEffect(() => {
    if (readOnly || inRun || !a2aConnectedNotice) return;
    if (resumedA2ANoticeRef.current === a2aConnectedNotice) return;
    resumedA2ANoticeRef.current = a2aConnectedNotice;
    setConnectedA2ATargetId(a2aConnectedNotice.targetId);
    dismissA2AConnectedNotice();
    void resumeAfterA2AAuth(a2aConnectedNotice.targetId);
  }, [
    a2aConnectedNotice,
    dismissA2AConnectedNotice,
    inRun,
    readOnly,
    resumeAfterA2AAuth,
  ]);

  const a2aAuthActions = useMemo(
    () => ({
      canStartOAuth: Boolean(api.startA2AOAuth),
      busyTargetId: a2aAuth.busyTargetId,
      error: a2aAuth.error,
      connectedTargetId: connectedA2ATargetId,
      startOAuth: (targetId: string, externalTaskId?: string) => {
        void a2aAuth.startOAuth(targetId, externalTaskId);
      },
      continueTask: (targetId: string) => {
        void resumeAfterA2AAuth(targetId);
      },
    }),
    [a2aAuth, api.startA2AOAuth, connectedA2ATargetId, resumeAfterA2AAuth],
  );

  const topError = settings.error ?? sharing.error ?? directStartError;

  const taskActions = {
    tokenExchangeEnabled: inputConfig?.tokenExchange?.enabled === true,
    viewerRef,
    reauth: async (taskSessionId: string, taskId: string) => {
      await api.reauthAsyncTask(taskSessionId, taskId);
      await chat.reload();
    },
  };

  return (
    <AsyncTaskActionsProvider value={taskActions}>
      <A2AAuthActionsContext.Provider value={a2aAuthActions}>
        <AssistantRuntimeProvider runtime={runtime}>
          <AttachmentLoaderContext.Provider value={loadAttachment}>
            <ThreadPrimitive.Root className={cx('chat-main')}>
              {!readOnly && !hasExternalMcpServers && (
                <McpAuthErrorBanner
                  message={mcpServers.authError}
                  onDismiss={mcpServers.dismissAuthError}
                />
              )}
              {!readOnly && !hasExternalA2AAuth && (
                <A2AAuthErrorBanner
                  message={a2aAuth.authError}
                  onDismiss={a2aAuth.dismissAuthError}
                />
              )}
              {!readOnly && (
                <LiveShareBanner
                  shares={sharing.shares}
                  onStop={sharing.stopLiveShare}
                />
              )}
              {shared && (
                <SharedConversationBanner
                  shared={shared}
                  forking={forking}
                  onFork={() => void fork()}
                />
              )}
              {!readOnly && (
                <SessionToolbar
                  toolsets={toolsets}
                  enabledToolsets={settings.enabledToolsets}
                  running={running}
                  tools={tools}
                  onToolsetsChange={settings.changeToolsets}
                  mcpAccounts={
                    mcpServers.servers.length > 0
                      ? {
                          servers: mcpServers.servers,
                          busyServerId: mcpServers.busyServerId,
                          error: mcpServers.error,
                          onConnect: serverId =>
                            void mcpServers.connect(serverId),
                          onDisconnect: serverId =>
                            void mcpServers.disconnect(serverId),
                        }
                      : undefined
                  }
                  forking={forking}
                  onFork={() => void fork()}
                  onShare={sharing.toggleDialog}
                />
              )}
              {!readOnly && sharing.dialogOpen && (
                <ShareDialog
                  api={api}
                  sessionId={sessionId}
                  shareUrl={`${
                    typeof window !== 'undefined' ? window.location.origin : ''
                  }${chatRootPath}/${encodeURIComponent(sessionId)}`}
                  shares={sharing.shares}
                  sharesStatus={sharing.status}
                  sharesLoadError={sharing.loadError}
                  signedInAllowed={inputConfig?.sharing?.signedInUsers === true}
                  onSharesChange={sharing.setShares}
                  onClose={sharing.closeDialog}
                />
              )}
              {(topError || (sharing.loadError && !sharing.dialogOpen)) && (
                <div className={cx('chat-error')} role="alert">
                  {topError
                    ? textOf(t, topError)
                    : sharing.loadError &&
                      t('shares.readError', {
                        error: textOf(t, sharing.loadError),
                      })}
                </div>
              )}
              <MessageList
                busy={chat.busy}
                disabled={chat.deciding || readOnly}
                notice={chat.notice}
                busyWait={chat.busyWait}
                tools={tools}
                decisions={chat.decisions}
                toolResults={toolResults}
                toolResultsReadOnly={readOnly}
                onChatRootPath={onChatRootPath}
                error={chat.error}
                interrupted={!readOnly && chat.interrupted && chat.canResend}
                runEndNotice={readOnly ? undefined : chat.runEndNotice}
                onRetry={
                  readOnly ||
                  running ||
                  chat.busy ||
                  !chat.retryRunId ||
                  Boolean(
                    inputConfig?.agentModels?.[detail.session.agentId]
                      ?.externalRuntime,
                  )
                    ? undefined
                    : () => {
                        void chat.retry();
                      }
                }
                onSendAgain={readOnly ? undefined : chat.sendAgain}
                onSendTextAgain={
                  readOnly || running || chat.busy
                    ? undefined
                    : chat.sendTextAgain
                }
                onForkFromSeq={readOnly ? undefined : forkFromSeq}
                forking={forking}
                runUsage={chat.runUsage}
                loadModelInputs={shared ? undefined : loadModelInputs}
              />
              {delegationEnabled && (
                <DelegationRegion
                  delegation={delegation}
                  workflowUiBaseUrl={inputConfig?.delegation?.workflowUiBaseUrl}
                />
              )}
              {!readOnly && (
                <div className={cx('chat-composer-dock')}>
                  <ComposerQueue
                    queue={queue}
                    paused={chat.queuePaused}
                    pausedReason={chat.queuePausedReason}
                    notice={recoveredNotice ?? chat.queueNotice}
                    onContinue={() => {
                      setRecoveredNotice(undefined);
                      chat.continueQueue();
                    }}
                    moving={chat.queueMoving}
                    canSendNow={
                      // Not while another request is on its way.
                      !chat.sendingNow &&
                      !chat.followingNext &&
                      !(chat.busy && !running)
                    }
                    maxMessages={queueMax}
                    onRecoverDraft={recoverQueueDraft}
                  />
                  <Composer
                    {...composerTexts(t, {
                      waiting,
                      running,
                      queuePaused: chat.queuePaused,
                    })}
                    sendLabel={waiting ? 'Queue' : undefined}
                    canQueue={running && !waiting}
                    canStop={running}
                    rejections={rejections}
                    onRemoveAttachment={attachments?.remove}
                    contents={contents}
                    contextUsage={{
                      inputTokens: latestContextInputTokens(chat.runs),
                      tokenBudget: modelSelection.tokenBudget,
                    }}
                    modelSelector={{
                      showModelSelector: modelSelection.showModelSelector,
                      showReasoningSelector:
                        modelSelection.showReasoningSelector,
                      models: modelSelection.models,
                      modelId: modelSelection.effectiveModelId,
                      reasoningEffort: modelSelection.effectiveReasoningEffort,
                      disabled: inRun,
                      onModelChange: settings.changeModel,
                      onReasoningChange: settings.changeReasoning,
                    }}
                    directStarts={inputConfig?.directStarts}
                    onDirectStart={startTask}
                    autoApprove={
                      inputConfig?.allowAutoApproveTasks
                        ? {
                            enabled: settings.autoApprove,
                            disabled: inRun,
                            onChange: settings.changeAutoApprove,
                          }
                        : undefined
                    }
                  />
                </div>
              )}
            </ThreadPrimitive.Root>
          </AttachmentLoaderContext.Provider>
        </AssistantRuntimeProvider>
      </A2AAuthActionsContext.Provider>
    </AsyncTaskActionsProvider>
  );
}
