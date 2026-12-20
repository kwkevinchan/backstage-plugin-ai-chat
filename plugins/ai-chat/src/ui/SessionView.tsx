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
import { AssistantRuntimeProvider, ThreadPrimitive } from '@assistant-ui/react';
import { identityApiRef, useApiHolder } from '@backstage/core-plugin-api';
import type { JsonObject } from '@backstage/types';
import { Button } from '@backstage/ui';
import { RiGitBranchLine, RiShareForwardLine } from '@remixicon/react';
import {
  aiChatToolResultsApiRef,
  AsyncTaskActionsProvider,
  AsyncTaskSignalsProvider,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';
import {
  DEFAULT_PAGE_SNAPSHOT_MAX_CHARS,
  type ChatAttachment,
  type ChatDelegationSummary,
  type ChatInputConfig,
  type ChatPageContext,
  type ChatReasoningEffort,
  type ChatReferenceInput,
  type ChatSession,
  type ChatSessionDetail,
  type ChatShare,
  type ChatToolset,
  type DelegationDraft,
  type DelegationPendingAction,
  type SessionSignalActivity,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatApi } from '../api';
import type { AttachmentSource } from '../adapters/assistantUi/attachmentAdapter';
import { useQueueAdapter } from '../adapters/assistantUi/queueAdapter';
import {
  putBackIntoBox,
  useSessionRuntime,
} from '../adapters/assistantUi/sessionRuntime';
import { describeError } from '../adapters/describeError';
import { serializeCurrentPage } from '../adapters/serializeCurrentPage';
import {
  createAsyncTaskSignalSource,
  getOptionalSignalApi,
} from '../adapters/signals';
import {
  createSendContentsStore,
  useSendContents,
  type SendContentsStore,
} from '../application/sendContents';
import { useDelegationLiveRefresh } from '../application/useDelegationLiveRefresh';
import { useSessionChat } from '../application/useSessionChat';
import { useSessionTools } from '../application/useSessionTools';
import { useInputConfig } from '../application/useInputConfig';
import { usePageContext } from '../application/usePageContext';
import {
  isOnChatRootPath,
  useChatRootPath,
} from '../application/useChatRootPath';
import { AttachmentLoaderContext, RejectionNotes } from './Attachments';
import { Composer } from './Composer';
import { ComposerQueue, DRAFT_RECOVERED_TEXT } from './ComposerQueue';
import { DelegationPendingActionsPanel } from './DelegationPendingActionsPanel';
import { DelegationPlanCard } from './DelegationPlanCard';
import { DelegationsPanel } from './DelegationsPanel';
import { latestContextInputTokens } from '../domain/contextGauge';
import { resolveModelSelection } from '../domain/modelSelector';
import type { OutgoingMessage } from '../domain/types';
import { MessageList } from './MessageList';
import { ShareDialog } from './ShareDialog';
import { cx } from './styles';
import { ToolsetPanel } from './ToolsetPanel';

/** The limit of the queue until the input config has answered (the default of the backend). */
const DEFAULT_QUEUE_MAX = 5;

function formatShareTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

export interface SessionViewProps {
  api: AiChatApi;
  detail: ChatSessionDetail;
  toolsets: ChatToolset[];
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
  /** Navigates to a related session (such as a parent or delegated sub-session). */
  onOpenSession?(sessionId: string): void;
}

/** One session: its messages, the toolsets, the input box. Keyed by the session. */
export function SessionView(props: SessionViewProps) {
  const { api, detail, toolsets } = props;
  const routePage = usePageContext();
  const chatRootPath = useChatRootPath();
  const page = props.page ?? routePage;
  const hasExternalInputConfig = 'inputConfig' in props;
  const fetchedInputConfig = useInputConfig(api, !hasExternalInputConfig);
  const inputConfig = hasExternalInputConfig
    ? props.inputConfig
    : fetchedInputConfig;
  const [ownContents] = useState(createSendContentsStore);
  const contents = useSendContents({
    store: props.contents ?? ownContents,
    page,
    pageKey: props.pageKey,
    inputConfig,
  });
  const sessionId = detail.session.id;
  const [selectedModelId, setSelectedModelId] = useState<string | undefined>(
    detail.session.modelId,
  );
  const [selectedReasoning, setSelectedReasoning] = useState<
    ChatReasoningEffort | undefined
  >(detail.session.reasoningEffort);
  const modelSelection = useMemo(
    () =>
      resolveModelSelection(
        inputConfig,
        detail.session.agentId,
        selectedModelId,
        selectedReasoning,
      ),
    [detail.session.agentId, inputConfig, selectedModelId, selectedReasoning],
  );
  const prepareMessagePage = useCallback(
    (current: ChatPageContext): ChatPageContext => {
      if (inputConfig?.pageSnapshot?.enabled !== true) {
        return current;
      }
      if (isOnChatRootPath(current.path, chatRootPath)) {
        return current;
      }
      const captured = serializeCurrentPage({
        maxChars:
          inputConfig?.pageSnapshot?.maxChars ??
          DEFAULT_PAGE_SNAPSHOT_MAX_CHARS,
      });
      if (!captured.title && !captured.snapshot) {
        return current;
      }
      return {
        ...current,
        ...(captured.title ? { title: captured.title } : {}),
        ...(captured.snapshot ? { snapshot: captured.snapshot } : {}),
      };
    },
    [
      chatRootPath,
      inputConfig?.pageSnapshot?.enabled,
      inputConfig?.pageSnapshot?.maxChars,
    ],
  );
  const chat = useSessionChat({
    api,
    detail,
    page: contents.sentPage,
    prepareMessagePage,
    modelId: modelSelection.showModelSelector
      ? modelSelection.effectiveModelId
      : selectedModelId,
    reasoningEffort: modelSelection.effectiveReasoningEffort,
    firstMessage: props.firstMessage,
    firstAttachments: props.firstAttachments,
    firstReferences: props.firstReferences,
    liveActivity: props.liveActivity,
    onChanged: props.onChanged,
  });
  const [enabled, setEnabled] = useState(detail.session.enabledToolsets);
  const [autoApprove, setAutoApprove] = useState(
    detail.session.autoApproveTasks === true,
  );
  const [directStartError, setDirectStartError] = useState<string>();
  const identityApi = useApiHolder().get(identityApiRef);
  const [viewerRef, setViewerRef] = useState<string>();
  useEffect(() => {
    if (!identityApi) return undefined;
    let cancelled = false;
    identityApi.getBackstageIdentity().then(
      identity => {
        if (!cancelled) setViewerRef(identity.userEntityRef);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [identityApi]);
  const tools = useSessionTools(api, detail.session.id, enabled.join(','));
  const toolResults = useApiHolder().get(aiChatToolResultsApiRef);
  const [toolsetError, setToolsetError] = useState<string>();

  const changeModel = useCallback(
    async (nextModelId: string) => {
      const beforeModel = selectedModelId;
      const beforeReasoning = selectedReasoning;
      const nextInfo = modelSelection.models.find(m => m.id === nextModelId);
      const nextReasoning = nextInfo?.reasoning ? beforeReasoning : undefined;
      setSelectedModelId(nextModelId);
      setSelectedReasoning(nextReasoning);
      try {
        const updated = await api.updateSession(sessionId, {
          modelId: nextModelId,
          ...(!nextInfo?.reasoning && beforeReasoning !== undefined
            ? { reasoningEffort: null }
            : {}),
        });
        setSelectedModelId(updated.modelId ?? nextModelId);
        setSelectedReasoning(updated.reasoningEffort);
        setToolsetError(undefined);
      } catch (error) {
        setSelectedModelId(beforeModel);
        setSelectedReasoning(beforeReasoning);
        setToolsetError(describeError(error));
      }
    },
    [api, modelSelection.models, selectedModelId, selectedReasoning, sessionId],
  );

  const changeReasoning = useCallback(
    async (nextEffort: ChatReasoningEffort | undefined) => {
      const beforeReasoning = selectedReasoning;
      setSelectedReasoning(nextEffort);
      try {
        const updated = await api.updateSession(sessionId, {
          reasoningEffort: nextEffort ?? null,
        });
        setSelectedReasoning(updated.reasoningEffort);
        setToolsetError(undefined);
      } catch (error) {
        setSelectedReasoning(beforeReasoning);
        setToolsetError(describeError(error));
      }
    },
    [api, selectedReasoning, sessionId],
  );

  const changeAutoApprove = useCallback(
    async (next: boolean) => {
      const before = autoApprove;
      setAutoApprove(next);
      try {
        const updated = await api.updateSession(sessionId, {
          autoApproveTasks: next,
        });
        setAutoApprove(updated.autoApproveTasks === true);
        setToolsetError(undefined);
      } catch (error) {
        setAutoApprove(before);
        setToolsetError(describeError(error));
      }
    },
    [api, autoApprove, sessionId],
  );

  const startTask = useCallback(
    async (sourceId: string, input: JsonObject) => {
      setDirectStartError(undefined);
      const result = await api.startAsyncTask(sessionId, { sourceId, input });
      if (result.error) setDirectStartError(result.error);
      await chat.reload();
    },
    [api, chat, sessionId],
  );

  const changeToolsets = useCallback(
    async (next: string[]) => {
      const before = enabled;
      setEnabled(next);
      try {
        const session = await api.updateSession(detail.session.id, {
          enabledToolsets: next,
        });
        setEnabled(session.enabledToolsets);
        setToolsetError(undefined);
      } catch (error) {
        setEnabled(before);
        setToolsetError(describeError(error));
      }
    },
    [api, detail.session.id, enabled],
  );

  const running = Boolean(chat.activeRun);
  const waiting = chat.activeRun?.status === 'waiting_approval';
  // A run that goes on, or a response on its way before the run is known.
  const inRun = running || chat.busy;
  const onActivityChangeRef = useRef(props.onActivityChange);
  onActivityChangeRef.current = props.onActivityChange;
  const wasActiveRef = useRef(false);
  const hasAssistantReply = chat.messages.some(m => m.role === 'assistant');

  useEffect(() => {
    const waitingApproval = waiting || chat.awaiting.length > 0;
    if (waitingApproval) {
      wasActiveRef.current = true;
      onActivityChangeRef.current?.('waiting_approval');
      return;
    }
    if (inRun) {
      wasActiveRef.current = true;
      onActivityChangeRef.current?.('running');
      return;
    }
    if (wasActiveRef.current) {
      wasActiveRef.current = false;
      onActivityChangeRef.current?.(
        !chat.error && hasAssistantReply ? 'replied' : 'idle',
      );
      return;
    }
    onActivityChangeRef.current?.('idle');
  }, [chat.awaiting.length, chat.error, hasAssistantReply, inRun, waiting]);

  useEffect(() => {
    return () => {
      onActivityChangeRef.current?.('idle');
    };
  }, []);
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
  const send = useCallback(
    async (draft: OutgoingMessage) => {
      const box = take();
      const sent = await chatSend(
        box.references.length > 0
          ? { ...draft, references: box.references }
          : draft,
      );
      if (sent) box.sent();
      return sent;
    },
    [chatSend, take],
  );
  const queueMessage = useCallback(
    async (draft: OutgoingMessage) => {
      const box = take();
      const sent = await chatQueueMessage(
        box.references.length > 0
          ? { ...draft, references: box.references }
          : draft,
      );
      if (sent) box.sent();
      return sent;
    },
    [chatQueueMessage, take],
  );
  const queue = useQueueAdapter({
    queued: chat.queue,
    inserted: chat.pending,
    send,
    queueMessage,
    editQueued: chat.editQueued,
    removeQueued: chat.removeQueued,
    moveQueued: chat.moveQueued,
    insertQueued: chat.insertQueued,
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
  // While a run goes on the box takes messages: Enter inserts, Ctrl or Cmd
  // with Enter queues, and a run that waits for a decision only queues.
  const isDelegatedReport = chat.activeRun?.runKind === 'delegated_report';
  let hint: string | undefined;
  let placeholder: string | undefined;
  if (waiting) {
    hint =
      'An action waits for your decision. New messages can only be queued; they are sent when the run ends.';
    placeholder = 'Write a message to queue (Enter or Ctrl/Cmd+Enter queues)';
  } else if (isDelegatedReport) {
    hint =
      'A background delegation report is being written. New messages will be queued until it finishes.';
    placeholder = 'Write a message to queue (Enter or Ctrl/Cmd+Enter queues)';
  } else if (running) {
    placeholder =
      'Write a message (Enter adds it to the run, Ctrl/Cmd+Enter queues it, Shift+Enter starts a new line)';
  } else if (chat.queuePaused) {
    hint = 'After you send, the queue continues when this run ends.';
  }

  const shared = detail.shared;
  const parentSessionId = detail.session.parentSessionId;
  const isChild = Boolean(parentSessionId);
  const readOnly = Boolean(shared) || isChild;
  const [shares, setShares] = useState<ChatShare[]>([]);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareError, setShareError] = useState<string>();
  const [forking, setForking] = useState(false);

  useEffect(() => {
    if (readOnly) return () => undefined;
    let cancelled = false;
    api
      .listShares(sessionId)
      .then(list => {
        if (!cancelled) setShares(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [api, sessionId, readOnly]);

  const activeLiveShares = shares.filter(s => s.mode === 'live' && !s.expired);

  const stopLiveShare = async (shareId: string) => {
    setShareError(undefined);
    try {
      await api.revokeShare(sessionId, shareId);
      setShares(prev => prev.filter(s => s.id !== shareId));
    } catch (cause) {
      setShareError(describeError(cause));
    }
  };

  const forkingRef = useRef(false);
  const onForked = props.onForked;
  const fork = useCallback(
    async (upToSeq?: number) => {
      if (forkingRef.current) return;
      forkingRef.current = true;
      setForking(true);
      setShareError(undefined);
      try {
        const created =
          upToSeq !== undefined
            ? await api.forkSession(sessionId, { upToSeq })
            : await api.forkSession(sessionId);
        onForked?.(created);
      } catch (cause) {
        setShareError(describeError(cause));
      } finally {
        forkingRef.current = false;
        setForking(false);
      }
    },
    [api, sessionId, onForked],
  );
  const forkFromSeq = useCallback(
    (seq: number) => {
      void fork(seq);
    },
    [fork],
  );

  const [recoveredNotice, setRecoveredNotice] = useState<string>();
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

  const signalApiHolder = useApiHolder();
  const signalApi = getOptionalSignalApi(signalApiHolder);
  const taskSignals = useMemo(
    () => createAsyncTaskSignalSource(signalApi),
    [signalApi],
  );

  const delegationEnabled =
    !readOnly && inputConfig?.delegation?.enabled === true;
  const [delegationDrafts, setDelegationDrafts] = useState<DelegationDraft[]>(
    [],
  );
  const [pendingActions, setPendingActions] = useState<
    DelegationPendingAction[]
  >([]);
  const [delegationChains, setDelegationChains] = useState<
    ChatDelegationSummary[]
  >([]);
  const [stoppingChainId, setStoppingChainId] = useState<string>();
  const [delegationBusyDraftId, setDelegationBusyDraftId] = useState<string>();
  const [delegationBusyActionId, setDelegationBusyActionId] =
    useState<string>();
  const [delegationBulkBusy, setDelegationBulkBusy] = useState(false);
  const [delegationError, setDelegationError] = useState<string>();
  // Updated during render so an in-flight refresh can see a session change
  // before its effect cleanup runs.
  const delegationSessionRef = useRef(sessionId);
  delegationSessionRef.current = sessionId;

  const refreshDelegations = useCallback(async () => {
    if (!delegationEnabled) return;
    const requestedSessionId = sessionId;
    let snapshot: [
      DelegationDraft[],
      DelegationPendingAction[],
      ChatDelegationSummary[],
    ];
    try {
      snapshot = await Promise.all([
        api.listDelegationDrafts
          ? api.listDelegationDrafts(requestedSessionId)
          : Promise.resolve([]),
        api.listDelegationPendingActions
          ? api.listDelegationPendingActions(requestedSessionId, {
              status: 'pending',
            })
          : Promise.resolve([]),
        api.listDelegations
          ? api.listDelegations(requestedSessionId)
          : Promise.resolve([]),
      ]);
    } catch {
      // A failed background read keeps the last snapshot, so one transient
      // error does not hide a pending action or stop the live refresh.
      return;
    }
    const [drafts, actions, chains] = snapshot;
    // A refresh started for a session the user has left must not overwrite
    // the session that is now on screen.
    if (delegationSessionRef.current !== requestedSessionId) return;
    setDelegationDrafts(drafts);
    setPendingActions(actions);
    setDelegationChains(chains);
  }, [api, delegationEnabled, sessionId]);

  useEffect(() => {
    if (!delegationEnabled) return undefined;
    let cancelled = false;
    const requestedSessionId = sessionId;
    const loadDrafts = api.listDelegationDrafts
      ? api.listDelegationDrafts(requestedSessionId).catch(() => [])
      : Promise.resolve([]);
    const loadPending = api.listDelegationPendingActions
      ? api
          .listDelegationPendingActions(requestedSessionId, {
            status: 'pending',
          })
          .catch(() => [])
      : Promise.resolve([]);
    const loadChains = api.listDelegations
      ? api.listDelegations(requestedSessionId).catch(() => [])
      : Promise.resolve([]);
    Promise.all([loadDrafts, loadPending, loadChains]).then(
      ([drafts, actions, chains]) => {
        if (cancelled || delegationSessionRef.current !== requestedSessionId) {
          return;
        }
        setDelegationDrafts(drafts);
        setPendingActions(actions);
        setDelegationChains(chains);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [api, delegationEnabled, sessionId, running]);

  useDelegationLiveRefresh({
    enabled: delegationEnabled,
    sessionId,
    chains: delegationChains,
    refresh: refreshDelegations,
  });

  const confirmDelegationDraft = useCallback(
    async (draftId: string) => {
      if (!api.confirmDelegationDraft) return;
      setDelegationBusyDraftId(draftId);
      setDelegationError(undefined);
      try {
        await api.confirmDelegationDraft(sessionId, draftId);
        setDelegationDrafts(prev => prev.filter(d => d.id !== draftId));
        await refreshDelegations();
      } catch (error) {
        setDelegationError(describeError(error));
      } finally {
        setDelegationBusyDraftId(undefined);
      }
    },
    [api, refreshDelegations, sessionId],
  );

  const stopDelegationChain = useCallback(
    async (chainId: string) => {
      if (!api.stopDelegationChain) return;
      setStoppingChainId(chainId);
      setDelegationError(undefined);
      try {
        await api.stopDelegationChain(sessionId, chainId);
        await refreshDelegations();
      } catch (error) {
        setDelegationError(describeError(error));
      } finally {
        setStoppingChainId(undefined);
      }
    },
    [api, refreshDelegations, sessionId],
  );

  const rejectDelegationDraft = useCallback(
    async (draftId: string) => {
      if (!api.rejectDelegationDraft) return;
      setDelegationBusyDraftId(draftId);
      setDelegationError(undefined);
      try {
        await api.rejectDelegationDraft(sessionId, draftId);
        setDelegationDrafts(prev => prev.filter(d => d.id !== draftId));
      } catch (error) {
        setDelegationError(describeError(error));
      } finally {
        setDelegationBusyDraftId(undefined);
      }
    },
    [api, sessionId],
  );

  const approvePendingAction = useCallback(
    async (actionId: string) => {
      if (!api.approveDelegationPendingAction) return;
      setDelegationBusyActionId(actionId);
      setDelegationError(undefined);
      try {
        const updated = await api.approveDelegationPendingAction(
          sessionId,
          actionId,
        );
        setPendingActions(prev =>
          prev.map(a => (a.id === actionId ? updated : a)),
        );
      } catch (error) {
        setDelegationError(describeError(error));
      } finally {
        setDelegationBusyActionId(undefined);
      }
    },
    [api, sessionId],
  );

  const rejectPendingAction = useCallback(
    async (actionId: string) => {
      if (!api.rejectDelegationPendingAction) return;
      setDelegationBusyActionId(actionId);
      setDelegationError(undefined);
      try {
        const updated = await api.rejectDelegationPendingAction(
          sessionId,
          actionId,
        );
        setPendingActions(prev =>
          prev.map(a => (a.id === actionId ? updated : a)),
        );
      } catch (error) {
        setDelegationError(describeError(error));
      } finally {
        setDelegationBusyActionId(undefined);
      }
    },
    [api, sessionId],
  );

  const approveAllPendingActions = useCallback(async () => {
    if (!api.approveAllDelegationPendingActions) return;
    setDelegationBulkBusy(true);
    setDelegationError(undefined);
    try {
      const updated = await api.approveAllDelegationPendingActions(sessionId);
      const byId = new Map(updated.map(item => [item.id, item]));
      setPendingActions(prev => prev.map(a => byId.get(a.id) ?? a));
    } catch (error) {
      setDelegationError(describeError(error));
    } finally {
      setDelegationBulkBusy(false);
    }
  }, [api, sessionId]);

  const rejectAllPendingActions = useCallback(async () => {
    if (!api.rejectAllDelegationPendingActions) return;
    setDelegationBulkBusy(true);
    setDelegationError(undefined);
    try {
      await api.rejectAllDelegationPendingActions(sessionId);
      setPendingActions(prev =>
        prev.map(a =>
          a.status === 'pending' ? { ...a, status: 'rejected' } : a,
        ),
      );
    } catch (error) {
      setDelegationError(describeError(error));
    } finally {
      setDelegationBulkBusy(false);
    }
  }, [api, sessionId]);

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
      <AsyncTaskSignalsProvider value={taskSignals}>
        <AssistantRuntimeProvider runtime={runtime}>
          <AttachmentLoaderContext.Provider value={loadAttachment}>
            <ThreadPrimitive.Root className={cx('chat-main')}>
              {!readOnly && activeLiveShares.length > 0 && (
                <div
                  className={cx('share-live-banner')}
                  role="status"
                  aria-label="Live sharing"
                >
                  <span>Live sharing with:</span>
                  {activeLiveShares.map(share => (
                    <span key={share.id} className={cx('share-live-recipient')}>
                      <span>{share.subjectRef}</span>
                      <Button
                        variant="tertiary"
                        size="small"
                        onPress={() => stopLiveShare(share.id)}
                        aria-label={`Stop live sharing with ${share.subjectRef}`}
                      >
                        Stop
                      </Button>
                    </span>
                  ))}
                </div>
              )}
              {isChild && parentSessionId && (
                <div
                  className={cx('subsession-readonly-banner')}
                  role="status"
                  aria-label="Sub-session"
                >
                  <span>Delegated sub-session — read-only</span>
                  <div className={cx('subsession-banner-actions')}>
                    {running && (
                      <Button
                        variant="tertiary"
                        size="small"
                        onPress={() => void chat.stop()}
                      >
                        Stop
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="small"
                      isDisabled={!props.onOpenSession}
                      onPress={() => props.onOpenSession?.(parentSessionId)}
                    >
                      Return to main conversation
                    </Button>
                  </div>
                </div>
              )}
              {shared && (
                <div
                  className={cx('share-readonly-banner')}
                  role="status"
                  aria-label="Shared conversation"
                >
                  <span>
                    {shared.mode === 'snapshot'
                      ? `Shared snapshot${
                          shared.snapshotAt
                            ? ` (${formatShareTime(shared.snapshotAt)})`
                            : ''
                        } — read-only`
                      : `Shared live conversation${
                          shared.expiresAt
                            ? ` (expires ${formatShareTime(shared.expiresAt)})`
                            : ''
                        } — read-only`}
                  </span>
                  <Button
                    variant="secondary"
                    size="small"
                    isDisabled={forking}
                    onPress={() => void fork()}
                  >
                    {forking ? 'Copying…' : 'Copy to my sessions'}
                  </Button>
                </div>
              )}
              {!readOnly && (
                <div className={cx('session-toolbar')}>
                  <ToolsetPanel
                    toolsets={toolsets}
                    enabled={enabled}
                    disabled={running}
                    onChange={changeToolsets}
                  />
                  <div className={cx('session-toolbar-actions')}>
                    <Button
                      variant="tertiary"
                      size="small"
                      iconStart={<RiGitBranchLine size="1em" />}
                      isDisabled={forking}
                      onPress={() => void fork()}
                    >
                      {forking ? 'Forking…' : 'Fork'}
                    </Button>
                    <Button
                      className={cx('session-toolbar-share')}
                      variant="tertiary"
                      size="small"
                      iconStart={<RiShareForwardLine size="1em" />}
                      onPress={() => setShareOpen(open => !open)}
                    >
                      Share
                    </Button>
                  </div>
                </div>
              )}
              {!readOnly && shareOpen && (
                <ShareDialog
                  api={api}
                  sessionId={sessionId}
                  shareUrl={`${
                    typeof window !== 'undefined' ? window.location.origin : ''
                  }${chatRootPath}/${encodeURIComponent(sessionId)}`}
                  shares={shares}
                  onSharesChange={setShares}
                  onClose={() => setShareOpen(false)}
                />
              )}
              {(toolsetError || shareError || directStartError) && (
                <div className={cx('chat-error')} role="alert">
                  {toolsetError ?? shareError ?? directStartError}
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
                error={chat.error}
                interrupted={!readOnly && chat.interrupted && chat.canResend}
                onSendAgain={readOnly ? undefined : chat.sendAgain}
                onSendTextAgain={
                  readOnly || running || chat.busy
                    ? undefined
                    : chat.sendTextAgain
                }
                onForkFromSeq={readOnly ? undefined : forkFromSeq}
                forking={forking}
                onOpenSession={props.onOpenSession}
                runUsage={chat.runUsage}
                loadModelInputs={shared ? undefined : loadModelInputs}
              />
              {delegationEnabled &&
                (delegationChains.length > 0 ||
                  delegationDrafts.length > 0 ||
                  pendingActions.length > 0) && (
                  <div className={cx('delegation-region')}>
                    <DelegationsPanel
                      chains={delegationChains}
                      stoppingChainId={stoppingChainId}
                      error={
                        delegationDrafts.length === 0 &&
                        pendingActions.length === 0
                          ? delegationError
                          : undefined
                      }
                      onStop={chainId => void stopDelegationChain(chainId)}
                      onOpenSubSession={props.onOpenSession}
                    />
                    {delegationDrafts.map(draft => (
                      <DelegationPlanCard
                        key={draft.id}
                        draft={draft}
                        busy={delegationBusyDraftId === draft.id}
                        error={delegationError}
                        onConfirm={id => void confirmDelegationDraft(id)}
                        onReject={id => void rejectDelegationDraft(id)}
                      />
                    ))}
                    <DelegationPendingActionsPanel
                      actions={pendingActions}
                      busyActionId={delegationBusyActionId}
                      bulkBusy={delegationBulkBusy}
                      error={
                        delegationDrafts.length === 0
                          ? delegationError
                          : undefined
                      }
                      onApprove={id => void approvePendingAction(id)}
                      onReject={id => void rejectPendingAction(id)}
                      onApproveAll={() => void approveAllPendingActions()}
                      onRejectAll={() => void rejectAllPendingActions()}
                    />
                  </div>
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
                      chat.activeRun?.status === 'running' &&
                      !isDelegatedReport &&
                      !chat.followingNext &&
                      !chat.sendingNow
                    }
                    maxMessages={queueMax}
                    onRecoverDraft={recoverQueueDraft}
                  />
                  <Composer
                    hint={hint}
                    placeholder={placeholder}
                    sendLabel={
                      waiting || isDelegatedReport ? 'Queue' : undefined
                    }
                    canQueue={running && !waiting && !isDelegatedReport}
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
                      onModelChange: changeModel,
                      onReasoningChange: changeReasoning,
                    }}
                    directStarts={inputConfig?.directStarts}
                    onDirectStart={startTask}
                    autoApprove={
                      inputConfig?.allowAutoApproveTasks
                        ? {
                            enabled: autoApprove,
                            disabled: inRun,
                            onChange: changeAutoApprove,
                          }
                        : undefined
                    }
                  />
                </div>
              )}
            </ThreadPrimitive.Root>
          </AttachmentLoaderContext.Provider>
        </AssistantRuntimeProvider>
      </AsyncTaskSignalsProvider>
    </AsyncTaskActionsProvider>
  );
}
