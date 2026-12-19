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
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom';
import {
  AssistantRuntimeProvider,
  useAui,
  useAuiState,
  useExternalStoreRuntime,
  useRemoteThreadListRuntime,
  type ThreadMessage,
} from '@assistant-ui/react';
import { useApi, useApiHolder } from '@backstage/core-plugin-api';
import { Button, ButtonIcon, FullPage, PluginHeader } from '@backstage/ui';
import {
  RiAddLine,
  RiBrainLine,
  RiChat3Line,
  RiFullscreenExitLine,
  RiFullscreenLine,
  RiSideBarLine,
  RiSparkling2Line,
} from '@remixicon/react';
import { aiChatPanelApiRef } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import type {
  ChatAttachment,
  ChatExpiredSession,
  ChatInputConfig,
  ChatReasoningEffort,
  ChatReferenceInput,
  ChatSession,
  ChatSessionDetail,
  ChatToolset,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { aiChatApiRef } from '../api';
import type { AiChatApi } from '../api';
import type { AttachmentSource } from '../adapters/assistantUi/attachmentAdapter';
import {
  createThreadListAdapter,
  readThreadCustom,
  type SessionListActivity,
} from '../adapters/assistantUi/threadListAdapter';
import { useSessionListPaging } from '../adapters/assistantUi/useSessionListPaging';
import { useThreadListLiveUpdates } from '../adapters/assistantUi/useThreadListLiveUpdates';
import { describeError } from '../adapters/describeError';
import { useBindIdpToken } from '../application/useBindIdpToken';
import {
  getOptionalAiChatPanelStore,
  readStoredActiveSessionId,
  writeStoredActiveSessionId,
} from '../application/panelStore';
import {
  createSendContentsStore,
  useSendContents,
  type SendContentsStore,
} from '../application/sendContents';
import { useAsyncTaskToasts } from '../application/useAsyncTaskToasts';
import { useChatRootPath } from '../application/useChatRootPath';
import { useChatSidebarCollapsed } from '../application/useChatSidebarCollapsed';
import {
  useExpiredSessions,
  type ExpiredSessions,
} from '../application/useExpiredSessions';
import { useInputConfig } from '../application/useInputConfig';
import {
  ENTITY_REF_PARAM,
  pageContextOf,
  usePageContext,
  useRouteEntityRef,
} from '../application/usePageContext';
import { usePersonalMemories } from '../application/usePersonalMemories';
import { resolveModelSelection } from '../domain/modelSelector';
import { pageKey } from '../domain/references';
import type { OutgoingMessage } from '../domain/types';
import { useToolsets } from '../application/useToolsets';
import { DraftComposer } from './Composer';
import { ExpiredSessionView } from './ExpiredSessionView';
import { MemoriesDialog } from './MemoriesDialog';
import { QuickPrompts } from './QuickPrompts';
import { SessionView } from './SessionView';
import { cx } from './styles';
import { ThreadListSidebar, type SidebarTab } from './ThreadListSidebar';
import { ToolsetPanel } from './ToolsetPanel';

const SEARCH_DEBOUNCE_MS = 250;
const EMPTY_MESSAGES: readonly ThreadMessage[] = [];
const NOOP_ON_NEW = async () => {};
const FULLSCREEN_OVERLAY_SELECTOR = [
  '[role="menu"]',
  '[role="listbox"]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[data-react-aria-top-layer]',
  '.react-aria-Popover',
  '.react-aria-ModalOverlay',
  '.react-aria-Underlay',
].join(',');

/**
 * Minimal thread runtime hosted by `useRemoteThreadListRuntime`. The active
 * conversation renders its own `SessionView` with `useSessionRuntime`.
 */
function usePlaceholderThreadRuntime() {
  return useExternalStoreRuntime({
    messages: EMPTY_MESSAGES,
    onNew: NOOP_ON_NEW,
  });
}

type Basics = {
  api: AiChatApi;
  basePath: string;
  toolsets: ChatToolset[];
  inputConfig?: ChatInputConfig;
  liveActivity?: SessionListActivity;
  onChanged(): void;
  /** The box of the page, kept across its conversations. */
  contents: SendContentsStore;
  getActiveSessionId(): string | undefined;
  onActiveSessionChange(sessionId: string): void;
  onClearActiveSession(matchId?: string): void;
};

/**
 * The chat page is one page for the page switch of the box, whatever
 * conversation is open: a new conversation opens on its own path, and its
 * first message keeps the choice of the user.
 */
function chatPageKey(basePath: string, entityRef?: string): string {
  return pageKey(pageContextOf(basePath || '/', entityRef));
}

/** A session opens on its own URL: `<page>/<session id>` (SE-01). */
function OpenSession({
  api,
  basePath,
  toolsets,
  inputConfig,
  liveActivity,
  onChanged,
  contents,
  onActiveSessionChange,
  onClearActiveSession,
}: Basics) {
  const { sessionId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [state, setState] = useState<
    | { id: string; detail: ChatSessionDetail }
    | { id: string; error: string }
    | undefined
  >();
  // The first message of a session that was just created is in the location.
  const firstState = location.state as {
    firstMessage?: string;
    firstAttachments?: ChatAttachment[];
    firstReferences?: ChatReferenceInput[];
    autoResumed?: boolean;
  } | null;
  const firstMessage = firstState?.firstMessage;
  const firstAttachments = firstState?.firstAttachments;
  const firstReferences = firstState?.firstReferences;
  const autoResumed = Boolean(firstState?.autoResumed);
  const page = usePageContext();
  const hasFirst = Boolean(firstMessage || firstAttachments?.length);
  const autoResumedRef = useRef(autoResumed);
  autoResumedRef.current = autoResumed;

  useEffect(() => {
    let cancelled = false;
    api
      .getSession(sessionId)
      .then(detail => {
        if (cancelled) return;
        setState({ id: sessionId, detail });
        // Do not let read-only shared views, child sub-sessions, or archived
        // sessions overwrite the user's active conversation memory.
        if (
          !detail.shared &&
          !detail.session.parentSessionId &&
          !detail.session.archivedAt
        ) {
          onActiveSessionChange(sessionId);
        }
      })
      .catch(error => {
        if (cancelled) return;
        onClearActiveSession(sessionId);
        if (autoResumedRef.current) {
          navigate(basePath || '/', { replace: true, state: null });
          return;
        }
        setState({ id: sessionId, error: describeError(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [
    api,
    basePath,
    navigate,
    onActiveSessionChange,
    onClearActiveSession,
    sessionId,
  ]);

  // The session takes the message when it opens; then the location forgets it,
  // so that a reload or a return to this session does not send it again.
  const opened =
    state?.id === sessionId && state !== undefined && 'detail' in state;
  useEffect(() => {
    if (opened && (hasFirst || autoResumed)) {
      navigate(`${location.pathname}${location.search}`, {
        replace: true,
        state: null,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, hasFirst, autoResumed]);

  if (!state || state.id !== sessionId) {
    return (
      <div className={cx('chat-main')}>
        <div className={cx('chat-empty')}>Loading the conversation...</div>
      </div>
    );
  }
  if ('error' in state) {
    return (
      <div className={cx('chat-main')}>
        <div className={cx('chat-error')} role="alert">
          {state.error}
        </div>
      </div>
    );
  }
  return (
    <SessionView
      key={sessionId}
      api={api}
      detail={state.detail}
      toolsets={toolsets}
      inputConfig={inputConfig}
      firstMessage={firstMessage}
      firstAttachments={firstAttachments}
      firstReferences={firstReferences}
      contents={contents}
      pageKey={page ? chatPageKey(basePath, page.entityRef) : undefined}
      liveActivity={liveActivity}
      onChanged={onChanged}
      onOpenSession={targetId => {
        navigate(`${basePath}/${encodeURIComponent(targetId)}`);
      }}
      onForked={forked => {
        onActiveSessionChange(forked.id);
        onChanged();
        navigate(`${basePath}/${encodeURIComponent(forked.id)}`);
      }}
    />
  );
}

/** The path segment before the id of an expired session: `<page>/expired/<id>`. */
const EXPIRED_SEGMENT = 'expired';

/** An expired session on its own URL, read-only (SE-07). */
function OpenExpiredSession({
  api,
  basePath,
  onChanged,
  onActiveSessionChange,
}: Pick<Basics, 'api' | 'basePath' | 'onChanged' | 'onActiveSessionChange'>) {
  const { sessionId = '' } = useParams();
  const navigate = useNavigate();
  const [state, setState] = useState<
    | { id: string; expired: ChatExpiredSession }
    | { id: string; error: string }
    | undefined
  >();

  useEffect(() => {
    let cancelled = false;
    api
      .getExpiredSession(sessionId)
      .then(expired => {
        if (!cancelled) setState({ id: sessionId, expired });
      })
      .catch(error => {
        if (!cancelled)
          setState({ id: sessionId, error: describeError(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [api, sessionId]);

  if (!state || state.id !== sessionId) {
    return (
      <div className={cx('chat-main')}>
        <div className={cx('chat-empty')}>Loading the conversation...</div>
      </div>
    );
  }
  if ('error' in state) {
    return (
      <div className={cx('chat-main')}>
        <div className={cx('chat-error')} role="alert">
          {state.error}
        </div>
      </div>
    );
  }
  return (
    <ExpiredSessionView
      key={sessionId}
      expired={state.expired}
      onFork={async () => {
        const forked = await api.forkExpiredSession(sessionId);
        onActiveSessionChange(forked.id);
        onChanged();
        navigate(`${basePath}/${encodeURIComponent(forked.id)}`);
      }}
    />
  );
}

/**
 * The page of a conversation that does not exist yet. The first message
 * creates it, or the first image does: an image is uploaded to a session.
 * Then the toolsets chosen later are written to that session, and the first
 * message waits until they are.
 */
function NewSession({
  api,
  basePath,
  toolsets,
  inputConfig,
  onChanged,
  contents: contentsStore,
  getActiveSessionId,
  onActiveSessionChange,
}: Basics) {
  const location = useLocation();
  const navigate = useNavigate();
  const page = usePageContext();
  const routeEntityRef = useRouteEntityRef();
  const [resumeId] = useState(() =>
    new URLSearchParams(location.search).has(ENTITY_REF_PARAM)
      ? undefined
      : getActiveSessionId(),
  );

  useEffect(() => {
    if (!resumeId) return;
    navigate(`${basePath}/${encodeURIComponent(resumeId)}`, {
      replace: true,
      state: { autoResumed: true },
    });
  }, [basePath, navigate, resumeId]);

  const images = inputConfig?.images;
  const contents = useSendContents({
    store: contentsStore,
    page,
    pageKey: page ? chatPageKey(basePath, page.entityRef) : undefined,
    inputConfig,
  });
  const seededEntityRef = useRef<string>();
  useEffect(() => {
    if (!routeEntityRef || seededEntityRef.current === routeEntityRef) return;
    seededEntityRef.current = routeEntityRef;
    contentsStore.add([{ kind: 'entity', entityRef: routeEntityRef }]);
  }, [contentsStore, routeEntityRef]);
  const [enabled, setEnabled] = useState<string[]>();
  const [selectedModelId, setSelectedModelId] = useState<string>();
  const [selectedReasoning, setSelectedReasoning] =
    useState<ChatReasoningEffort>();
  const modelSelection = useMemo(
    () =>
      resolveModelSelection(
        inputConfig,
        inputConfig?.defaultAgentId,
        selectedModelId,
        selectedReasoning,
      ),
    [inputConfig, selectedModelId, selectedReasoning],
  );
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);
  const chosen = enabled ?? toolsets.filter(t => t.default).map(t => t.id);
  const latest = useRef({
    chosen,
    toolsets,
    onChanged,
    routeEntityRef,
    modelId: modelSelection.showModelSelector
      ? modelSelection.effectiveModelId
      : selectedModelId,
    reasoningEffort: modelSelection.effectiveReasoningEffort,
  });
  latest.current = {
    chosen,
    toolsets,
    onChanged,
    routeEntityRef,
    modelId: modelSelection.showModelSelector
      ? modelSelection.effectiveModelId
      : selectedModelId,
    reasoningEffort: modelSelection.effectiveReasoningEffort,
  };
  /** The session that the first image created, once there is one. */
  const creating = useRef<Promise<ChatSession>>();
  /** The toolsets written to that session, and the write on its way. */
  const written = useRef<string>();
  const writing = useRef<Promise<void>>();

  const toolsetsOf = () =>
    // Without a list the backend takes the default toolsets.
    latest.current.toolsets.length > 0
      ? { enabledToolsets: latest.current.chosen }
      : undefined;

  const ensureSession = () => {
    if (!creating.current) {
      const toolsetRequest = toolsetsOf();
      const entityRef = latest.current.routeEntityRef;
      const { modelId, reasoningEffort } = latest.current;
      creating.current = api
        .createSession({
          ...(toolsetRequest ?? {}),
          ...(entityRef ? { entityRef } : {}),
          ...(modelId !== undefined ? { modelId } : {}),
          ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
        })
        .then(
          session => {
            written.current = toolsetRequest?.enabledToolsets?.join('\0');
            return session;
          },
          cause => {
            creating.current = undefined;
            throw cause;
          },
        );
    }
    return creating.current;
  };

  /** Writes the chosen toolsets to the session the first image created. */
  const writeToolsets = () => {
    const previous = writing.current ?? Promise.resolve();
    const next = previous.then(async () => {
      const session = await creating.current;
      const request = toolsetsOf();
      const key = request?.enabledToolsets?.join('\0');
      if (!session || !request || key === written.current) return;
      await api.updateSession(session.id, request);
      written.current = key;
    });
    writing.current = next.catch(() => {});
    return next;
  };

  const chosenKey = chosen.join('\0');
  useEffect(() => {
    if (!creating.current) return;
    writeToolsets().catch(cause => setError(describeError(cause)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosenKey]);

  const attachments = useMemo<AttachmentSource | undefined>(
    () =>
      images && modelSelection.imagesEnabled
        ? {
            limits: images,
            upload: async file => {
              const session = await ensureSession();
              return api.uploadAttachment(session.id, file, file.name);
            },
            remove: async attachmentId => {
              const session = creating.current
                ? await creating.current
                : undefined;
              if (session) await api.deleteAttachment(session.id, attachmentId);
            },
          }
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, images, modelSelection.imagesEnabled],
  );

  const handleModelChange = useCallback(
    (nextModelId: string) => {
      const nextInfo = modelSelection.models.find(m => m.id === nextModelId);
      const nextReasoning = nextInfo?.reasoning ? selectedReasoning : undefined;
      setSelectedModelId(nextModelId);
      setSelectedReasoning(nextReasoning);
      if (creating.current) {
        creating.current
          .then(session =>
            api.updateSession(session.id, {
              modelId: nextModelId,
              reasoningEffort: nextReasoning ?? null,
            }),
          )
          .catch(cause => setError(describeError(cause)));
      }
    },
    [api, modelSelection.models, selectedReasoning],
  );

  const handleReasoningChange = useCallback(
    (nextEffort: ChatReasoningEffort | undefined) => {
      setSelectedReasoning(nextEffort);
      if (creating.current) {
        creating.current
          .then(session =>
            api.updateSession(session.id, {
              reasoningEffort: nextEffort ?? null,
            }),
          )
          .catch(cause => setError(describeError(cause)));
      }
    },
    [api],
  );

  const send = async (message: OutgoingMessage) => {
    setSending(true);
    try {
      const existing = creating.current;
      const session = await ensureSession();
      // A change of the toolsets after the first image must reach the
      // session before its first run.
      if (existing) await writeToolsets();
      onActiveSessionChange(session.id);
      latest.current.onChanged();
      setError(undefined);
      const box = contents.take();
      navigate(`${basePath}/${encodeURIComponent(session.id)}`, {
        state: {
          firstMessage: message.text,
          ...(message.attachments?.length && {
            firstAttachments: message.attachments,
          }),
          ...(box.references.length > 0 && {
            firstReferences: box.references,
          }),
        },
      });
      box.sent();
      return true;
    } catch (e) {
      setError(describeError(e));
      return false;
    } finally {
      setSending(false);
    }
  };

  if (resumeId) {
    return (
      <div className={cx('chat-main')}>
        <div className={cx('chat-empty')}>Loading the conversation...</div>
      </div>
    );
  }

  const quickPrompts = inputConfig?.quickPrompts;
  const hasQuickPrompts = Boolean(quickPrompts && quickPrompts.length > 0);
  const emptyCard = (
    <div className={cx('chat-empty', hasQuickPrompts && 'chat-empty-compact')}>
      <div className={cx('chat-empty-icon')} aria-hidden="true">
        <RiSparkling2Line size={24} />
      </div>
      <p className={cx('chat-empty-text')}>
        Ask a question. The assistant can use the actions of Backstage as you.
        Actions that only read run at once; every action that changes something
        waits for your approval here.
      </p>
    </div>
  );

  return (
    <div className={cx('chat-main')}>
      {toolsets.length > 0 && (
        <div className={cx('session-toolbar')}>
          <ToolsetPanel
            toolsets={toolsets}
            enabled={chosen}
            onChange={setEnabled}
          />
        </div>
      )}
      <div
        className={cx('chat-timeline')}
        role="region"
        aria-label="Conversation"
        aria-busy="false"
      >
        <div className={cx('chat-timeline-inner')}>
          {hasQuickPrompts ? (
            <div className={cx('chat-empty-stack')}>
              {emptyCard}
              <QuickPrompts
                prompts={quickPrompts}
                disabled={sending}
                onSelect={item => {
                  void send({ text: item.prompt });
                }}
              />
            </div>
          ) : (
            emptyCard
          )}
          {error && (
            <div className={cx('chat-error')} role="alert">
              {error}
            </div>
          )}
        </div>
      </div>
      <div className={cx('chat-composer-dock')}>
        <DraftComposer
          onSend={send}
          disabled={sending}
          attachments={attachments}
          contents={contents}
          modelSelector={{
            showModelSelector: modelSelection.showModelSelector,
            showReasoningSelector: modelSelection.showReasoningSelector,
            models: modelSelection.models,
            modelId: modelSelection.effectiveModelId,
            reasoningEffort: modelSelection.effectiveReasoningEffort,
            disabled: sending,
            onModelChange: handleModelChange,
            onReasoningChange: handleReasoningChange,
          }}
        />
      </div>
    </div>
  );
}

interface ChatPageBodyProps {
  api: AiChatApi;
  basePath: string;
  openId: string;
  toolsets: ChatToolset[];
  search: string;
  onSearchChange(value: string): void;
  showArchived: boolean;
  onShowArchivedChange(value: boolean): void;
  actionError?: string;
  onActionError(error: unknown): void;
  onClearError(): void;
  reloadRef: React.MutableRefObject<(() => void) | undefined>;
  expired: ExpiredSessions;
  /** The backend has sessions after the ones in the list. */
  hasMoreSessions: boolean;
  onLoadMoreSessions(): void;
  /** The expired session that is open; empty when none is. */
  expiredId: string;
  tab: SidebarTab;
  onTabChange(tab: SidebarTab): void;
  getActiveSessionId(): string | undefined;
  onActiveSessionChange(sessionId: string): void;
  onClearActiveSession(matchId?: string): void;
}

function ChatPageBody(props: ChatPageBodyProps) {
  const {
    api,
    basePath,
    openId,
    toolsets,
    search,
    onSearchChange,
    showArchived,
    onShowArchivedChange,
    actionError,
    onActionError,
    onClearError,
    reloadRef,
    expired,
    expiredId,
    tab,
    onTabChange,
    hasMoreSessions,
    onLoadMoreSessions,
    getActiveSessionId,
    onActiveSessionChange,
    onClearActiveSession,
  } = props;
  const aui = useAui();
  const navigate = useNavigate();
  const threadItems = useAuiState(s => s.threads.threadItems);
  const { signalActivities, reloadList } = useThreadListLiveUpdates(openId, {
    paused: tab === 'expired',
  });

  reloadRef.current = reloadList;

  const liveActivity = useMemo<SessionListActivity | undefined>(() => {
    if (!openId) return undefined;
    const pushed = signalActivities[openId];
    if (pushed === 'running' || pushed === 'waiting_approval') return pushed;
    if (pushed === 'idle' || pushed === 'replied') return undefined;
    const match = threadItems.find(
      item => item.remoteId === openId || item.id === openId,
    );
    return readThreadCustom(match?.custom).activity;
  }, [openId, signalActivities, threadItems]);

  const handleNewChat = useCallback(() => {
    onClearActiveSession();
    aui.threads.switchToNewThread();
    navigate(basePath || '/');
  }, [aui, basePath, navigate, onClearActiveSession]);

  const handleUnarchive = useCallback(
    async (remoteId: string) => {
      onClearError();
      try {
        await api.updateSession(remoteId, { archived: false });
        reloadList();
      } catch (error) {
        onActionError(error);
      }
    },
    [api, onActionError, onClearError, reloadList],
  );

  const sidebar = useChatSidebarCollapsed();
  const sidebarId = useId();
  const { collapse: collapseSidebar, isDrawerOpen } = sidebar;

  const [fullscreen, setFullscreen] = useState(false);

  const inputConfig = useInputConfig(api);
  const memories = usePersonalMemories(api, inputConfig);
  const { clearError: clearMemoriesError, reload: reloadMemories } = memories;
  const [memoriesOpen, setMemoriesOpen] = useState(false);
  const openMemories = useCallback(() => {
    clearMemoriesError();
    setMemoriesOpen(true);
    void reloadMemories();
  }, [clearMemoriesError, reloadMemories]);

  useEffect(() => {
    if (!isDrawerOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229
      ) {
        return;
      }
      if (
        document.querySelector(
          '[role="alertdialog"], [data-memories-dialog="true"]',
        )
      ) {
        return;
      }
      collapseSidebar();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [collapseSidebar, isDrawerOpen]);

  useEffect(() => {
    if (!fullscreen) return undefined;
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
    };
  }, [fullscreen]);

  useEffect(() => {
    if (!fullscreen) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229
      ) {
        return;
      }
      if (
        isDrawerOpen ||
        memoriesOpen ||
        document.querySelector(FULLSCREEN_OVERLAY_SELECTOR)
      ) {
        return;
      }
      event.preventDefault();
      setFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullscreen, isDrawerOpen, memoriesOpen]);

  const [contents] = useState(createSendContentsStore);
  const basics: Basics = {
    api,
    basePath,
    toolsets,
    inputConfig,
    liveActivity,
    onChanged: reloadList,
    contents,
    getActiveSessionId,
    onActiveSessionChange,
    onClearActiveSession,
  };

  const sidebarElement = (
    <ThreadListSidebar
      sidebarId={sidebarId}
      onCollapse={sidebar.collapse}
      onSelectConversation={sidebar.closeIfNarrow}
      openId={openId}
      search={search}
      onSearchChange={onSearchChange}
      showArchived={showArchived}
      onShowArchivedChange={onShowArchivedChange}
      actionError={actionError}
      onClearError={onClearError}
      onUnarchive={handleUnarchive}
      onNewChat={handleNewChat}
      signalActivities={signalActivities}
      expired={{
        enabled: expired.enabled,
        items: expired.items,
        error: expired.error,
        hasMore: expired.hasMore,
        onLoadMore: expired.loadMore,
        openId: expiredId,
        onOpen: id =>
          navigate(`${basePath}/${EXPIRED_SEGMENT}/${encodeURIComponent(id)}`),
      }}
      tab={tab}
      onTabChange={onTabChange}
      hasMore={hasMoreSessions}
      onLoadMore={onLoadMoreSessions}
      memories={
        memories.supported
          ? {
              count: memories.items.length,
              onOpen: openMemories,
            }
          : undefined
      }
    />
  );

  return (
    <div
      className={cx(
        'chat-layout',
        (sidebar.collapsed || sidebar.isNarrow) && 'chat-layout-collapsed',
        fullscreen && 'chat-layout-fullscreen',
      )}
      data-fullscreen={fullscreen ? 'true' : undefined}
    >
      {!sidebar.isNarrow && !sidebar.collapsed && sidebarElement}
      {sidebar.isDrawerOpen && (
        <>
          <div
            className={cx('chat-sidebar-backdrop')}
            data-testid="chat-sidebar-backdrop"
            aria-hidden="true"
            onClick={sidebar.collapse}
          />
          <div
            className={cx('chat-sidebar-drawer')}
            role="dialog"
            aria-modal="true"
            aria-label="Conversations"
          >
            {sidebarElement}
          </div>
        </>
      )}
      <div className={cx('chat-main-pane')}>
        <div className={cx('chat-main-topbar')}>
          {sidebar.collapsed && (
            <div className={cx('chat-main-collapsed-bar')}>
              <ButtonIcon
                variant="tertiary"
                size="small"
                icon={<RiSideBarLine size="1em" />}
                aria-label="Expand conversations sidebar"
                aria-expanded={false}
                aria-controls={sidebarId}
                onPress={sidebar.expand}
              />
              <Button
                variant="tertiary"
                size="small"
                iconStart={<RiAddLine size="1em" />}
                onPress={() => {
                  onClearError();
                  handleNewChat();
                }}
              >
                New chat
              </Button>
              {memories.supported && (
                <Button
                  variant="tertiary"
                  size="small"
                  iconStart={<RiBrainLine size="1em" />}
                  onPress={openMemories}
                >
                  Personal memories
                </Button>
              )}
            </div>
          )}
          <ButtonIcon
            className={cx('chat-fullscreen-btn')}
            variant="tertiary"
            size="small"
            icon={
              fullscreen ? (
                <RiFullscreenExitLine size="1em" />
              ) : (
                <RiFullscreenLine size="1em" />
              )
            }
            aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            aria-pressed={fullscreen}
            onPress={() => setFullscreen(current => !current)}
          />
        </div>
        <Routes>
          <Route index element={<NewSession {...basics} />} />
          <Route
            path={`${EXPIRED_SEGMENT}/:sessionId`}
            element={<OpenExpiredSession {...basics} />}
          />
          <Route path=":sessionId" element={<OpenSession {...basics} />} />
        </Routes>
      </div>
      {memoriesOpen && memories.supported && (
        <MemoriesDialog
          items={memories.items}
          loading={memories.loading}
          error={memories.error}
          onReload={memories.reload}
          onCreate={memories.create}
          onUpdate={memories.update}
          onDelete={memories.remove}
          onClearError={memories.clearError}
          onClose={() => setMemoriesOpen(false)}
        />
      )}
    </div>
  );
}

/** The list of sessions, the open session and the input box. */
export function ChatPageContent() {
  const api = useApi(aiChatApiRef);
  useBindIdpToken(api);
  useAsyncTaskToasts(useChatRootPath());
  const panelApi = useApiHolder().get(aiChatPanelApiRef);
  const panelStore = getOptionalAiChatPanelStore(panelApi);
  const toolsets = useToolsets(api);
  const navigate = useNavigate();
  const location = useLocation();

  const getActiveSessionId = useCallback(
    () =>
      panelStore
        ? panelStore.getActiveSessionId()
        : readStoredActiveSessionId(),
    [panelStore],
  );

  const setActiveSessionId = useCallback(
    (sessionId: string) => {
      if (panelStore) {
        panelStore.setActiveSessionId(sessionId);
      } else {
        writeStoredActiveSessionId(sessionId);
      }
    },
    [panelStore],
  );

  const clearActiveSessionId = useCallback(
    (matchId?: string) => {
      if (panelStore) {
        panelStore.clearActiveSessionId(matchId);
      } else if (
        matchId === undefined ||
        readStoredActiveSessionId() === matchId
      ) {
        writeStoredActiveSessionId(undefined);
      }
    },
    [panelStore],
  );

  // The page is mounted on a route that ends with `/*`: what the splat
  // matched is the session id, and the path before it is where the page is.
  const rest = (useParams()['*'] ?? '').split('/').filter(Boolean);
  const basePath = location.pathname
    .split('/')
    .filter(Boolean)
    .slice(0, -rest.length || undefined)
    .map(segment => `/${segment}`)
    .join('');
  const onExpired = rest[0] === EXPIRED_SEGMENT;
  const openId = rest[0] && !onExpired ? decodeURIComponent(rest[0]) : '';
  const expiredId = onExpired && rest[1] ? decodeURIComponent(rest[1]) : '';
  const expired = useExpiredSessions(api);
  const [tab, setTab] = useState<SidebarTab>(
    onExpired ? 'expired' : 'sessions',
  );
  // The list follows what is open: an expired session opens on its tab, and
  // a session (also a copy just made of an expired one) on the other.
  useEffect(() => {
    if (expiredId) setTab('expired');
    else if (openId) setTab('sessions');
  }, [expiredId, openId]);
  const { reload: reloadExpired } = expired;
  const changeTab = useCallback(
    (next: SidebarTab) => {
      setTab(next);
      if (next === 'expired') reloadExpired();
    },
    [reloadExpired],
  );

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [actionError, setActionError] = useState<string>();
  const openIdRef = useRef(openId);
  openIdRef.current = openId;
  const basePathRef = useRef(basePath);
  basePathRef.current = basePath;
  const reloadRef = useRef<(() => void) | undefined>();

  useEffect(() => {
    const trimmed = search.trim();
    if (!trimmed) {
      setDebouncedSearch('');
      return undefined;
    }
    const timer = setTimeout(
      () => setDebouncedSearch(trimmed),
      SEARCH_DEBOUNCE_MS,
    );
    return () => clearTimeout(timer);
  }, [search]);

  const clearActionError = useCallback(() => {
    setActionError(undefined);
  }, []);

  const reportActionError = useCallback((error: unknown) => {
    setActionError(describeError(error));
  }, []);

  const handleArchivedRef = useRef((remoteId: string) => {
    clearActiveSessionId(remoteId);
  });
  handleArchivedRef.current = (remoteId: string) => {
    clearActiveSessionId(remoteId);
  };

  const handleDeletedRef = useRef((remoteId: string) => {
    clearActiveSessionId(remoteId);
    if (remoteId === openIdRef.current) {
      navigate(basePathRef.current || '/');
    }
  });
  handleDeletedRef.current = (remoteId: string) => {
    clearActiveSessionId(remoteId);
    if (remoteId === openIdRef.current) {
      navigate(basePathRef.current || '/');
    }
  };

  const paging = useSessionListPaging(`${debouncedSearch}\n${showArchived}`);
  const { getPageCount, onListed } = paging;

  const adapter = useMemo(
    () =>
      createThreadListAdapter({
        api,
        query: debouncedSearch,
        includeArchived: showArchived,
        getPageCount,
        getOpenSessionId: () => openIdRef.current || undefined,
        onListed,
        onActionStart: clearActionError,
        onActionSuccess: clearActionError,
        onActionError: reportActionError,
        onCustomUpdated: () => reloadRef.current?.(),
        onArchived: id => handleArchivedRef.current(id),
        onDeleted: id => handleDeletedRef.current(id),
      }),
    [
      api,
      debouncedSearch,
      showArchived,
      getPageCount,
      onListed,
      clearActionError,
      reportActionError,
    ],
  );

  const onThreadIdChange = useCallback(
    (nextId: string | undefined) => {
      // Archive stays on the current URL and delete navigates in `onDeleted`,
      // so `undefined` from assistant-ui never triggers navigation.
      if (nextId === undefined) return;
      if (nextId !== openId) {
        navigate(`${basePath}/${encodeURIComponent(nextId)}`);
      }
    },
    [basePath, navigate, openId],
  );

  const threadListRuntime = useRemoteThreadListRuntime({
    adapter,
    threadId: openId || undefined,
    onThreadIdChange,
    runtimeHook: usePlaceholderThreadRuntime,
  });

  return (
    <AssistantRuntimeProvider runtime={threadListRuntime}>
      <ChatPageBody
        api={api}
        basePath={basePath}
        openId={openId}
        toolsets={toolsets}
        search={search}
        onSearchChange={setSearch}
        showArchived={showArchived}
        onShowArchivedChange={setShowArchived}
        actionError={actionError}
        onActionError={reportActionError}
        onClearError={clearActionError}
        reloadRef={reloadRef}
        expired={expired}
        expiredId={expiredId}
        tab={tab}
        onTabChange={changeTab}
        hasMoreSessions={paging.hasMore}
        onLoadMoreSessions={() => paging.loadMore(reloadRef.current)}
        getActiveSessionId={getActiveSessionId}
        onActiveSessionChange={setActiveSessionId}
        onClearActiveSession={clearActiveSessionId}
      />
    </AssistantRuntimeProvider>
  );
}

/** The page for the new frontend system, under the page header of the app. */
export function ChatPageInContainer() {
  return (
    <FullPage className={cx('chat-full-page')} data-ai-chat-root="true">
      <ChatPageContent />
    </FullPage>
  );
}

/** The page with its own header, for the legacy frontend system. */
export function ChatPageWithHeader() {
  return (
    <div className={cx('chat-page')} data-ai-chat-root="true">
      <PluginHeader
        icon={<RiChat3Line />}
        title="AI chat"
        className={cx('chat-plugin-header')}
      />
      <FullPage className={cx('chat-full-page')}>
        <ChatPageContent />
      </FullPage>
    </div>
  );
}
