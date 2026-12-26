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
import {
  configApiRef,
  identityApiRef,
  useApiHolder,
} from '@backstage/core-plugin-api';
import { appTreeApiRef } from '@backstage/frontend-plugin-api';
import type { JsonObject } from '@backstage/types';
import { Button } from '@backstage/ui';
import { RiGitBranchLine, RiShareForwardLine } from '@remixicon/react';
import {
  aiChatToolResultsApiRef,
  AsyncTaskActionsProvider,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';
import {
  BUILT_IN_PAGE_CONTEXT_ROUTES,
  DEFAULT_PAGE_SNAPSHOT_MAX_CHARS,
  matchPageContextRoute,
  MAX_PAGE_PARAM_VALUE_LENGTH,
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
  type PortalSummary,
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
import {
  describePortalFromAppTree,
  describePortalFromSidebarDom,
} from '../adapters/describePortal';
import { serializeCurrentPage } from '../adapters/serializeCurrentPage';
import {
  createSendContentsStore,
  useSendContents,
  type SendContentsStore,
} from '../application/sendContents';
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
import { DelegationPlanCard } from './DelegationPlanCard';
import { DelegationsPanel } from './DelegationsPanel';
import { latestContextInputTokens } from '../domain/contextGauge';
import { resolveModelSelection } from '../domain/modelSelector';
import type { OutgoingMessage } from '../domain/types';
import { MessageList } from './MessageList';
import {
  ShareDialog,
  ShareRecipientLabel,
  shareRecipientText,
} from './ShareDialog';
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
  const location = useLocation();
  const [enabled, setEnabled] = useState(detail.session.enabledToolsets);
  const [committedModelId, setCommittedModelId] = useState(
    detail.session.modelId,
  );
  useEffect(() => {
    setCommittedModelId(detail.session.modelId);
  }, [detail.session.id, detail.session.modelId]);
  const tools = useSessionTools(
    api,
    detail.session.id,
    `${enabled.join(',')}|${committedModelId ?? ''}`,
  );
  const prepareMessagePage = useCallback(
    (current: ChatPageContext): ChatPageContext => {
      if (inputConfig?.pageSnapshot?.enabled !== true) {
        return current;
      }
      if (isOnChatRootPath(current.path, chatRootPath)) {
        return current;
      }
      const routes =
        inputConfig?.pageContext?.routes ?? BUILT_IN_PAGE_CONTEXT_ROUTES;
      const matched = matchPageContextRoute(
        current.path,
        routes,
        location.search,
      );
      let whitelistedQueryParams: Record<string, string> | undefined;
      if (matched?.route.queryParams && matched.route.queryParams.length > 0) {
        const sp = new URLSearchParams(location.search);
        const picked: Record<string, string> = {};
        for (const key of matched.route.queryParams) {
          const value = sp.get(key)?.trim();
          if (value && !value.includes('\u0000')) {
            picked[key] = value.slice(0, MAX_PAGE_PARAM_VALUE_LENGTH);
          }
        }
        if (Object.keys(picked).length > 0) {
          whitelistedQueryParams = picked;
        }
      }
      const hasAvailableAction = Boolean(
        matched?.route.actions.some(actionId =>
          Object.prototype.hasOwnProperty.call(tools, actionId),
        ),
      );
      const captured = serializeCurrentPage({
        mode: hasAvailableAction ? 'lightweight' : 'full',
        maxChars:
          inputConfig?.pageSnapshot?.maxChars ??
          DEFAULT_PAGE_SNAPSHOT_MAX_CHARS,
      });
      if (
        !captured.title &&
        !captured.snapshot &&
        !captured.alerts?.length &&
        !captured.dialogs?.length &&
        !whitelistedQueryParams
      ) {
        return current;
      }
      return {
        ...current,
        ...(captured.title ? { title: captured.title } : {}),
        ...(captured.snapshot ? { snapshot: captured.snapshot } : {}),
        ...(whitelistedQueryParams ? { params: whitelistedQueryParams } : {}),
        ...(captured.alerts?.length ? { alerts: captured.alerts } : {}),
        ...(captured.dialogs?.length ? { dialogs: captured.dialogs } : {}),
      };
    },
    [
      chatRootPath,
      inputConfig?.pageContext?.routes,
      inputConfig?.pageSnapshot?.enabled,
      inputConfig?.pageSnapshot?.maxChars,
      location.search,
      tools,
    ],
  );
  const apis = useApiHolder();
  const appTree = apis.get(appTreeApiRef);
  const config = apis.get(configApiRef);
  // Read at the first send and kept: at the first render the sidebar of a
  // legacy app may not be in the document yet.
  const getPortal = useMemo(() => {
    let portal: PortalSummary | undefined;
    return () => {
      if (portal) return portal;
      try {
        const title = config?.getOptionalString('app.title');
        const read = appTree
          ? describePortalFromAppTree(appTree.getTree().tree, { title })
          : describePortalFromSidebarDom(document, { title });
        // A list with no page says nothing: the backend has its own default.
        if (read.pages.length > 0) portal = read;
      } catch {
        // The message goes without the list.
      }
      return portal;
    };
  }, [appTree, config]);
  const chat = useSessionChat({
    api,
    detail,
    page: contents.sentPage,
    getPortal,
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
  const onDemandToolCount = Object.values(tools).filter(
    tool => tool.onDemand === true,
  ).length;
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
        const resolvedModelId = updated.modelId ?? nextModelId;
        setSelectedModelId(resolvedModelId);
        setCommittedModelId(resolvedModelId);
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
  let hint: string | undefined;
  let placeholder: string | undefined;
  if (waiting) {
    hint =
      'An action waits for your decision. New messages can only be queued; they are sent when the run ends.';
    placeholder = 'Write a message to queue (Enter or Ctrl/Cmd+Enter queues)';
  } else if (running) {
    placeholder =
      'Write a message (Enter adds it to the run, Ctrl/Cmd+Enter queues it, Shift+Enter starts a new line)';
  } else if (chat.queuePaused) {
    hint = 'After you send, the queue continues when this run ends.';
  }

  const shared = detail.shared;
  const readOnly = Boolean(shared);
  const [shares, setShares] = useState<ChatShare[]>([]);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareError, setShareError] = useState<string>();
  const [sharesStatus, setSharesStatus] = useState<
    'loading' | 'loaded' | 'error'
  >('loading');
  const [sharesLoadError, setSharesLoadError] = useState<string>();
  const [forking, setForking] = useState(false);

  useEffect(() => {
    if (readOnly) return () => undefined;
    let cancelled = false;
    setSharesStatus('loading');
    api
      .listShares(sessionId)
      .then(list => {
        if (cancelled) return;
        setShares(list);
        setSharesStatus('loaded');
        setSharesLoadError(undefined);
      })
      .catch(cause => {
        // Shown in the share dialog, so the owner knows why Copy link is
        // missing and which shares exist.
        if (cancelled) return;
        setSharesStatus('error');
        setSharesLoadError(describeError(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [api, sessionId, readOnly]);

  const openShareDialog = () => {
    const opening = !shareOpen;
    setShareOpen(opening);
    // When the list failed to load, opening the dialog tries again.
    if (!opening || sharesStatus !== 'error' || readOnly) return;
    setSharesStatus('loading');
    api.listShares(sessionId).then(
      list => {
        setShares(list);
        setSharesStatus('loaded');
        setSharesLoadError(undefined);
      },
      cause => {
        setSharesStatus('error');
        setSharesLoadError(describeError(cause));
      },
    );
  };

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

  const delegationEnabled =
    !readOnly && inputConfig?.delegation?.enabled === true;
  const [delegationDrafts, setDelegationDrafts] = useState<DelegationDraft[]>(
    [],
  );
  const [delegations, setDelegations] = useState<ChatDelegationSummary[]>([]);
  const [busyDelegationId, setBusyDelegationId] = useState<string>();
  const [delegationBusyDraftId, setDelegationBusyDraftId] = useState<string>();
  const [delegationError, setDelegationError] = useState<string>();
  const [delegationDraftsError, setDelegationDraftsError] = useState<string>();
  // Updated during render so an in-flight refresh can see a session change
  // before its effect cleanup runs.
  const delegationSessionRef = useRef(sessionId);
  delegationSessionRef.current = sessionId;
  const chatReloadRef = useRef(chat.reload);
  chatReloadRef.current = chat.reload;
  const deliveredDelegationIdsRef = useRef<Set<string>>(new Set());
  const deliveredSeededSessionRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    deliveredDelegationIdsRef.current = new Set();
    deliveredSeededSessionRef.current = undefined;
    setDelegationDraftsError(undefined);
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const authErr = params.get('delegationAuthError');
    if (authErr) {
      setDelegationError(`Delegation authorization failed: ${authErr}`);
    }
  }, [sessionId]);

  const applyDelegationsList = useCallback(
    (
      requestedSessionId: string,
      items: ChatDelegationSummary[],
      allowReload: boolean,
      freshSinceMs?: number,
    ) => {
      if (delegationSessionRef.current !== requestedSessionId) return;
      const isSeeded = deliveredSeededSessionRef.current === requestedSessionId;
      let hasNewDelivery = false;
      for (const item of items) {
        if (item.reportDeliveredAt) {
          const unseen = !deliveredDelegationIdsRef.current.has(item.id);
          const deliveredAtMs = Date.parse(item.reportDeliveredAt);
          const isFresh =
            freshSinceMs !== undefined &&
            Number.isFinite(deliveredAtMs) &&
            deliveredAtMs >= freshSinceMs;
          if (unseen && ((allowReload && isSeeded) || isFresh)) {
            hasNewDelivery = true;
          }
          deliveredDelegationIdsRef.current.add(item.id);
        }
      }
      deliveredSeededSessionRef.current = requestedSessionId;
      setDelegations(items);
      if (hasNewDelivery) {
        void chatReloadRef.current();
      }
    },
    [],
  );

  const loadDelegationState = useCallback(
    async (
      requestedSessionId: string,
      allowReload: boolean,
      freshSinceMs?: number,
      isCancelled?: () => boolean,
    ) => {
      if (!delegationEnabled) return;
      const [draftsResult, delegationsResult] = await Promise.allSettled([
        api.listDelegationDrafts
          ? api.listDelegationDrafts(requestedSessionId)
          : Promise.resolve([]),
        api.listDelegations
          ? api.listDelegations(requestedSessionId)
          : Promise.resolve([]),
      ]);
      if (
        isCancelled?.() ||
        delegationSessionRef.current !== requestedSessionId
      ) {
        return;
      }
      if (draftsResult.status === 'fulfilled') {
        setDelegationDrafts(draftsResult.value);
        setDelegationDraftsError(undefined);
      } else {
        setDelegationDraftsError(describeError(draftsResult.reason));
      }
      if (delegationsResult.status === 'fulfilled') {
        applyDelegationsList(
          requestedSessionId,
          delegationsResult.value,
          allowReload,
          freshSinceMs,
        );
      }
    },
    [api, applyDelegationsList, delegationEnabled],
  );

  const refreshDelegations = useCallback(async () => {
    await loadDelegationState(sessionId, true);
  }, [loadDelegationState, sessionId]);

  useEffect(() => {
    if (!delegationEnabled) return undefined;
    let cancelled = false;
    const requestedSessionId = sessionId;
    const freshSinceMs = Date.now() - 5_000;
    void loadDelegationState(
      requestedSessionId,
      false,
      freshSinceMs,
      () => cancelled,
    );
    return () => {
      cancelled = true;
    };
  }, [
    delegationEnabled,
    loadDelegationState,
    sessionId,
    inRun,
    chat.settledCount,
  ]);

  const hasActiveDelegation = delegations.some(
    d =>
      d.status === 'running' ||
      (d.status === 'completed' && !d.reportDeliveredAt),
  );

  useEffect(() => {
    if (!delegationEnabled || !hasActiveDelegation) return undefined;
    const DELEGATION_POLL_MS = 5_000;
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      if (timer !== undefined) return;
      timer = setInterval(() => {
        void refreshDelegations();
      }, DELEGATION_POLL_MS);
    };
    const stop = () => {
      if (timer === undefined) return;
      clearInterval(timer);
      timer = undefined;
    };
    const isHidden = () =>
      typeof document !== 'undefined' && document.visibilityState === 'hidden';
    if (!isHidden()) {
      start();
    }
    const onVisibilityChange = () => {
      if (isHidden()) {
        stop();
      } else {
        void refreshDelegations();
        start();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    return () => {
      stop();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [delegationEnabled, hasActiveDelegation, refreshDelegations]);

  const confirmDelegationDraft = useCallback(
    async (draftId: string) => {
      if (!api.authorizeDelegationDraft) return;
      setDelegationBusyDraftId(draftId);
      setDelegationError(undefined);
      try {
        const redirectAfter =
          typeof window !== 'undefined'
            ? `${window.location.pathname}${window.location.search}`
            : undefined;
        const res = await api.authorizeDelegationDraft(sessionId, draftId, {
          ...(redirectAfter ? { redirectAfter } : {}),
        });
        if (typeof window !== 'undefined') {
          window.location.assign(res.authorizationUrl);
        }
      } catch (error) {
        setDelegationError(describeError(error));
      } finally {
        setDelegationBusyDraftId(undefined);
      }
    },
    [api, sessionId],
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

  const approveDelegationStep = useCallback(
    async (
      delegationId: string,
      stepId: string,
      decision: 'approve' | 'reject',
    ) => {
      if (!api.approveDelegationStep) return;
      setBusyDelegationId(delegationId);
      setDelegationError(undefined);
      try {
        await api.approveDelegationStep(sessionId, delegationId, {
          stepId,
          decision,
        });
        await refreshDelegations();
      } catch (error) {
        setDelegationError(describeError(error));
      } finally {
        setBusyDelegationId(undefined);
      }
    },
    [api, refreshDelegations, sessionId],
  );

  const appendDelegationMessage = useCallback(
    async (delegationId: string, message: string) => {
      if (!api.appendDelegationMessage) return;
      setBusyDelegationId(delegationId);
      setDelegationError(undefined);
      try {
        await api.appendDelegationMessage(sessionId, delegationId, { message });
        await refreshDelegations();
      } catch (error) {
        setDelegationError(describeError(error));
      } finally {
        setBusyDelegationId(undefined);
      }
    },
    [api, refreshDelegations, sessionId],
  );

  const stopDelegation = useCallback(
    async (delegationId: string) => {
      if (!api.stopDelegation) return;
      setBusyDelegationId(delegationId);
      setDelegationError(undefined);
      try {
        await api.stopDelegation(sessionId, delegationId);
        await refreshDelegations();
      } catch (error) {
        setDelegationError(describeError(error));
      } finally {
        setBusyDelegationId(undefined);
      }
    },
    [api, refreshDelegations, sessionId],
  );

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
                    <ShareRecipientLabel share={share} />
                    <Button
                      variant="tertiary"
                      size="small"
                      onPress={() => stopLiveShare(share.id)}
                      aria-label={`Stop live sharing with ${shareRecipientText(
                        share,
                      )}`}
                    >
                      Stop
                    </Button>
                  </span>
                ))}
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
                  onDemandCount={onDemandToolCount}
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
                    onPress={openShareDialog}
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
                sharesStatus={sharesStatus}
                sharesLoadError={sharesLoadError}
                onSharesChange={setShares}
                onClose={() => setShareOpen(false)}
              />
            )}
            {(toolsetError ||
              shareError ||
              directStartError ||
              (sharesLoadError && !shareOpen)) && (
              <div className={cx('chat-error')} role="alert">
                {toolsetError ??
                  shareError ??
                  directStartError ??
                  `Could not load the shares: ${sharesLoadError}`}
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
              onOpenSession={props.onOpenSession}
              runUsage={chat.runUsage}
              loadModelInputs={shared ? undefined : loadModelInputs}
            />
            {delegationEnabled &&
              (delegations.length > 0 ||
                delegationDrafts.length > 0 ||
                delegationError ||
                delegationDraftsError) && (
                <div className={cx('delegation-region')}>
                  <DelegationsPanel
                    delegations={delegations}
                    workflowUiBaseUrl={
                      inputConfig?.delegation?.workflowUiBaseUrl
                    }
                    busyDelegationId={busyDelegationId}
                    error={
                      delegationDrafts.length === 0
                        ? delegationError
                        : undefined
                    }
                    onApproveStep={(id, stepId, decision) =>
                      void approveDelegationStep(id, stepId, decision)
                    }
                    onAppendMessage={(id, msg) =>
                      appendDelegationMessage(id, msg)
                    }
                    onStop={id => void stopDelegation(id)}
                  />
                  {delegationDraftsError && (
                    <div
                      className={cx('delegation-load-error')}
                      role="alert"
                      data-testid="delegation-drafts-error"
                    >
                      <span>
                        Could not load delegation drafts:{' '}
                        {delegationDraftsError}
                      </span>
                      <Button
                        variant="secondary"
                        size="small"
                        onPress={() => void refreshDelegations()}
                      >
                        Retry
                      </Button>
                    </div>
                  )}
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
                  {delegations.length === 0 &&
                    delegationDrafts.length === 0 &&
                    delegationError && (
                      <div className={cx('chat-error')} role="alert">
                        {delegationError}
                      </div>
                    )}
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
                    !chat.followingNext &&
                    !chat.sendingNow
                  }
                  maxMessages={queueMax}
                  onRecoverDraft={recoverQueueDraft}
                />
                <Composer
                  hint={hint}
                  placeholder={placeholder}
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
                    showReasoningSelector: modelSelection.showReasoningSelector,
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
    </AsyncTaskActionsProvider>
  );
}
