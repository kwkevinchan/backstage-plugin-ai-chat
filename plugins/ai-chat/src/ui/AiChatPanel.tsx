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
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  identityApiRef,
  useApi,
  useApiHolder,
} from '@backstage/core-plugin-api';
import { Button, ButtonIcon, Menu, MenuItem, MenuTrigger } from '@backstage/ui';
import {
  RiAddLine,
  RiArrowDownSLine,
  RiChat3Line,
  RiCheckLine,
  RiCloseLine,
  RiExternalLinkLine,
  RiPushpinFill,
  RiPushpinLine,
  RiSparkling2Line,
} from '@remixicon/react';
import type {
  ChatAttachment,
  ChatReasoningEffort,
  ChatReferenceInput,
  ChatSession,
  ChatSessionDetail,
  SessionSignalActivity,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  aiChatPanelApiRef,
  type AiChatPanelApi,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { aiChatApiRef } from '../api';
import type { AttachmentSource } from '../adapters/assistantUi/attachmentAdapter';
import { describeError } from '../adapters/describeError';
import { useBindIdpToken } from '../application/useBindIdpToken';
import {
  getAiChatPanelStore,
  type AiChatPanelStore,
} from '../application/panelStore';
import { useSendContents } from '../application/sendContents';
import { useInputConfig } from '../application/useInputConfig';
import { usePageContext } from '../application/usePageContext';
import {
  isOnChatRootPath,
  useChatRootPath,
} from '../application/useChatRootPath';
import {
  panelTabAriaLabel,
  usePanelActivity,
} from '../application/usePanelActivity';
import { usePanelPinned } from '../application/usePanelPinned';
import { useToolsets } from '../application/useToolsets';
import { usePanelWidth } from '../application/usePanelWidth';
import { panelMessagePage } from '../domain/launch';
import { resolveModelSelection } from '../domain/modelSelector';
import type { PanelState } from '../domain/panel';
import type { OutgoingMessage } from '../domain/types';
import { DraftComposer } from './Composer';
import { SessionView } from './SessionView';
import { cx } from './styles';

const RECENT_SESSIONS_LIMIT = 20;
const DEFAULT_SESSION_TITLE = 'New conversation';
const MENU_LOADING = '__loading';
const MENU_ERROR = '__error';
const MENU_EMPTY = '__empty';

function sessionDisplayTitle(
  item: Pick<ChatSession, 'title' | 'previewTitle'>,
): string {
  return item.title || item.previewTitle || DEFAULT_SESSION_TITLE;
}

interface HeldSession {
  sessionId: string;
  detail: ChatSessionDetail;
  firstMessage?: string;
  firstAttachments?: ChatAttachment[];
  firstReferences?: ChatReferenceInput[];
}

/**
 * The side panel of the chat. Render it once, inside the router and outside
 * the routes, so a conversation stays mounted when the page changes. The new
 * frontend system mounts this at the app root.
 *
 * Nothing renders while the user has not finished signing in. A conversation
 * that has started stays mounted while the panel is closed, so a run is not
 * stopped by closing it or by changing page. Before the first message the
 * closed panel is only the button on the edge.
 *
 * @public
 */
export function AiChatPanel(): JSX.Element | null {
  const identityApi = useApiHolder().get(identityApiRef);
  const [signedIn, setSignedIn] = useState(!identityApi);

  useEffect(() => {
    if (!identityApi) {
      setSignedIn(true);
      return () => undefined;
    }
    let cancelled = false;
    setSignedIn(false);
    identityApi.getBackstageIdentity().then(
      () => {
        if (!cancelled) setSignedIn(true);
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [identityApi]);

  if (!signedIn) return null;
  return <AiChatPanelInner />;
}

const PANEL_POPOVER_SELECTOR = [
  '[role="menu"]',
  '[role="listbox"]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[data-react-aria-top-layer]',
  '.react-aria-Popover',
  '.react-aria-ModalOverlay',
  '.react-aria-Underlay',
].join(',');

function isEditableElement(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  if (element.isContentEditable) return true;
  const tag = element.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function isInsidePanelPortal(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest(PANEL_POPOVER_SELECTOR));
}

function AiChatPanelInner() {
  const location = useLocation();
  const chatRootPath = useChatRootPath();
  const api = useApi(aiChatApiRef);
  useBindIdpToken(api);
  const panelApi = useApi(aiChatPanelApiRef);
  const store = getAiChatPanelStore(panelApi);
  const state = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  const [starting, setStarting] = useState(false);
  const [localActivity, setLocalActivity] = useState<
    SessionSignalActivity | undefined
  >(undefined);
  const panelWidth = usePanelWidth();
  const { pinned, togglePinned } = usePanelPinned();
  const indicator = usePanelActivity({
    open: state.open,
    sessionId: state.sessionId,
    starting,
    api,
    localActivity,
  });
  const onChatPage = isOnChatRootPath(location.pathname, chatRootPath);
  const showConversation =
    state.open || state.sessionId !== undefined || starting;
  const tabRef = useRef<HTMLButtonElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(state.open);

  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = state.open;

    if (state.open && !wasOpen) {
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active !== document.body &&
        !asideRef.current?.contains(active)
      ) {
        openerRef.current = active;
      }
      const input =
        asideRef.current?.querySelector<HTMLTextAreaElement>('textarea');
      input?.focus();
    } else if (!state.open && wasOpen) {
      const active = document.activeElement;
      const shouldRestore =
        !active ||
        active === document.body ||
        Boolean(asideRef.current?.contains(active));
      const target =
        openerRef.current && openerRef.current.isConnected
          ? openerRef.current
          : tabRef.current;
      openerRef.current = null;
      if (shouldRestore) {
        target?.focus();
      }
    }
  }, [state.open]);

  const handleAsideKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (
      !state.open ||
      event.key !== 'Escape' ||
      event.defaultPrevented ||
      event.nativeEvent.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.nativeEvent.keyCode === 229
    ) {
      return;
    }
    if (
      !(event.target instanceof Node) ||
      !asideRef.current?.contains(event.target)
    ) {
      return;
    }
    panelApi.close();
  };

  // When unpinned, clicking outside the panel (excluding its portaled menus
  // and dialogs) or pressing Escape outside inputs/popups auto-collapses the
  // panel while keeping any active conversation mounted in the background.
  useEffect(() => {
    if (!state.open || pinned) return undefined;

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (asideRef.current?.contains(target)) return;
      if (isInsidePanelPortal(target)) return;
      if (target instanceof Element && target.closest('[aria-expanded]')) {
        return;
      }
      panelApi.close();
    };

    const onDocumentKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229
      ) {
        return;
      }
      const active = document.activeElement;
      if (asideRef.current?.contains(active)) return;
      if (isEditableElement(active)) return;
      if (isInsidePanelPortal(active)) return;
      if (document.querySelector(PANEL_POPOVER_SELECTOR)) return;
      panelApi.close();
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onDocumentKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onDocumentKeyDown);
    };
  }, [panelApi, pinned, state.open]);

  return (
    <>
      {!state.open && !onChatPage && (
        <button
          ref={tabRef}
          type="button"
          data-ai-chat-root="true"
          className={cx(
            'panel-tab',
            indicator !== 'idle' && `panel-tab-${indicator}`,
          )}
          aria-label={panelTabAriaLabel(indicator)}
          aria-expanded={false}
          onClick={() => {
            openerRef.current = null;
            panelApi.open();
          }}
        >
          {indicator !== 'idle' && (
            <span
              className={cx('panel-tab-dot', `panel-tab-dot-${indicator}`)}
              data-testid="panel-status-indicator"
              data-status={indicator}
              aria-hidden="true"
            />
          )}
          <RiChat3Line size="1em" aria-hidden="true" />
          <span>AI chat</span>
        </button>
      )}
      {showConversation && (
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
        <aside
          ref={asideRef}
          data-ai-chat-root="true"
          className={cx(
            'panel-frame',
            panelWidth.resizing && 'panel-frame-resizing',
          )}
          style={{ width: `${panelWidth.width}px`, maxWidth: '100vw' }}
          hidden={!state.open}
          aria-label="AI chat"
          onKeyDown={handleAsideKeyDown}
        >
          <div
            className={cx('panel-resize-handle')}
            {...panelWidth.handleProps}
          />
          <PanelConversation
            panelApi={panelApi}
            store={store}
            state={state}
            chatRootPath={chatRootPath}
            asideRef={asideRef}
            pinned={pinned}
            onTogglePinned={togglePinned}
            onStartingChange={setStarting}
            onActivityChange={setLocalActivity}
          />
        </aside>
      )}
    </>
  );
}

/** The panel top bar and conversation. Not mounted until the panel opens or a conversation exists. */
function PanelConversation(props: {
  panelApi: AiChatPanelApi;
  store: AiChatPanelStore;
  state: PanelState;
  chatRootPath: string;
  asideRef: React.RefObject<HTMLElement>;
  pinned: boolean;
  onTogglePinned: () => void;
  onStartingChange: (starting: boolean) => void;
  onActivityChange: (activity: SessionSignalActivity | undefined) => void;
}) {
  const {
    panelApi,
    store,
    state,
    chatRootPath,
    asideRef,
    pinned,
    onTogglePinned,
    onStartingChange,
    onActivityChange,
  } = props;
  const navigate = useNavigate();
  const api = useApi(aiChatApiRef);
  const toolsets = useToolsets(api);
  const inputConfig = useInputConfig(api);
  const images = inputConfig?.images;
  const live = usePageContext();
  const page = panelMessagePage(state.launch, live);
  const contents = useSendContents({
    store: store.contents,
    page,
    inputConfig,
  });
  const [held, setHeld] = useState<HeldSession>();
  const heldRef = useRef<HeldSession>();
  const updateHeld = useCallback((next: HeldSession | undefined) => {
    heldRef.current = next;
    setHeld(next);
  }, []);
  const [opening, setOpening] = useState(false);
  const [loadingSession, setLoadingSession] = useState(false);
  const [error, setError] = useState<string>();
  const [draftKey, setDraftKey] = useState(0);
  const [recentSessions, setRecentSessions] = useState<ChatSession[]>();
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [sessionsError, setSessionsError] = useState<string>();
  const creating = useRef<Promise<ChatSession>>();
  const listRequestId = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      onStartingChange(false);
    };
  }, [onStartingChange]);
  const active = held && held.sessionId === state.sessionId ? held : undefined;

  // Keep focus in the panel composer when DraftComposer swaps to SessionView
  // (e.g. launching with a prompt or sending the first message).
  const activeSessionId = active?.sessionId;
  useEffect(() => {
    if (!state.open || !activeSessionId) return;
    const focused = document.activeElement;
    if (
      !focused ||
      focused === document.body ||
      asideRef.current?.contains(focused)
    ) {
      asideRef.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus();
    }
  }, [activeSessionId, asideRef, state.open]);

  const prompt = state.launch?.prompt;
  const draftPrompt = state.launch?.draft;
  const launchId = state.launchId;
  const sessionId = state.sessionId;
  const { clearActiveSessionId, reset, selectSession, setSession, start } =
    store;
  const launchIdRef = useRef(launchId);
  launchIdRef.current = launchId;

  // The prompt of a launch with references waits in the input: focus it.
  useEffect(() => {
    if (!state.open || !draftPrompt) return;
    asideRef.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus();
  }, [asideRef, draftPrompt, launchId, state.open]);

  // Focus the composer after clicking "New chat".
  useEffect(() => {
    if (!state.open || draftKey === 0 || sessionId) return;
    asideRef.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus();
  }, [asideRef, draftKey, sessionId, state.open]);

  const loadRecentSessions = useCallback(() => {
    const requestId = listRequestId.current + 1;
    listRequestId.current = requestId;
    setLoadingSessions(true);
    setSessionsError(undefined);
    api
      .listSessions({ limit: RECENT_SESSIONS_LIMIT })
      .then(list => {
        if (!mounted.current || listRequestId.current !== requestId) return;
        setRecentSessions(list);
        setLoadingSessions(false);
      })
      .catch(cause => {
        if (!mounted.current || listRequestId.current !== requestId) return;
        setSessionsError(describeError(cause));
        setLoadingSessions(false);
      });
  }, [api]);

  // Load a selected existing session when state.sessionId is not already held.
  useEffect(() => {
    if (!sessionId || heldRef.current?.sessionId === sessionId) {
      setLoadingSession(false);
      return () => undefined;
    }
    let cancelled = false;
    setLoadingSession(true);
    setError(undefined);
    api
      .getSession(sessionId)
      .then(loaded => {
        if (cancelled) return;
        updateHeld({ sessionId, detail: loaded });
        setLoadingSession(false);
      })
      .catch(() => {
        if (cancelled) return;
        creating.current = undefined;
        updateHeld(undefined);
        setError(undefined);
        setLoadingSession(false);
        clearActiveSessionId(sessionId);
      });
    return () => {
      cancelled = true;
    };
  }, [api, clearActiveSessionId, sessionId, updateHeld]);

  const [draftModelId, setDraftModelId] = useState<string>();
  const [draftReasoning, setDraftReasoning] = useState<ChatReasoningEffort>();
  const draftModelSelection = useMemo(
    () =>
      resolveModelSelection(
        inputConfig,
        inputConfig?.defaultAgentId,
        draftModelId,
        draftReasoning,
      ),
    [draftModelId, draftReasoning, inputConfig],
  );
  const draftModelRef = useRef({
    modelId: draftModelSelection.showModelSelector
      ? draftModelSelection.effectiveModelId
      : draftModelId,
    reasoningEffort: draftModelSelection.effectiveReasoningEffort,
  });
  draftModelRef.current = {
    modelId: draftModelSelection.showModelSelector
      ? draftModelSelection.effectiveModelId
      : draftModelId,
    reasoningEffort: draftModelSelection.effectiveReasoningEffort,
  };

  const handleNewChat = () => {
    creating.current = undefined;
    updateHeld(undefined);
    setOpening(false);
    setLoadingSession(false);
    setError(undefined);
    setDraftModelId(undefined);
    setDraftReasoning(undefined);
    onStartingChange(false);
    onActivityChange(undefined);
    setDraftKey(k => k + 1);
    reset();
  };

  const handleSelectSession = (targetId: string) => {
    if (
      targetId === MENU_LOADING ||
      targetId === MENU_ERROR ||
      targetId === MENU_EMPTY
    ) {
      return;
    }
    creating.current = undefined;
    setError(undefined);
    selectSession(targetId);
  };

  const handleOpenFullPage = () => {
    const target = sessionId
      ? `${chatRootPath}/${encodeURIComponent(sessionId)}`
      : chatRootPath || '/';
    panelApi.close();
    navigate(target);
  };

  const defaultToolsets = () =>
    toolsets.length > 0
      ? {
          enabledToolsets: toolsets
            .filter(item => item.default)
            .map(item => item.id),
        }
      : undefined;

  const ensureDraftSession = (): Promise<ChatSession> => {
    if (!creating.current) {
      const { modelId, reasoningEffort } = draftModelRef.current;
      const body = {
        ...(defaultToolsets() ?? {}),
        ...(modelId !== undefined ? { modelId } : {}),
        ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
      };
      creating.current = api
        .createSession(Object.keys(body).length > 0 ? body : undefined)
        .catch(cause => {
          creating.current = undefined;
          throw cause;
        });
    }
    return creating.current;
  };

  useEffect(() => {
    if (!prompt || sessionId) return () => undefined;
    let cancelled = false;
    setOpening(true);
    setError(undefined);
    const promise = start(launchId, async () => {
      const created = await api.createSession(
        toolsets.length > 0
          ? {
              enabledToolsets: toolsets
                .filter(item => item.default)
                .map(item => item.id),
            }
          : undefined,
      );
      const loaded = await api.getSession(created.id);
      // The references of the box go with the prompt.
      const box = store.contents.getSnapshot().references;
      store.contents.remove(box.map(draft => draft.id));
      return {
        sessionId: created.id,
        detail: loaded,
        firstMessage: prompt,
        ...(box.length > 0 && {
          firstReferences: box.map(draft => draft.reference),
        }),
      };
    });
    promise.then(
      result => {
        // A remount shares the promise. Its own flag is the one that applies
        // the result. A newer launch leaves this result unused.
        if (cancelled || launchIdRef.current !== launchId) return;
        creating.current = undefined;
        updateHeld(result);
        setSession(result.sessionId);
        setOpening(false);
      },
      (cause: unknown) => {
        if (cancelled || launchIdRef.current !== launchId) return;
        setError(describeError(cause));
        setOpening(false);
      },
    );
    return () => {
      cancelled = true;
      setOpening(false);
    };
  }, [
    api,
    launchId,
    prompt,
    sessionId,
    setSession,
    start,
    store,
    toolsets,
    updateHeld,
  ]);

  const attachments = useMemo<AttachmentSource | undefined>(
    () =>
      images && draftModelSelection.imagesEnabled
        ? {
            limits: images,
            upload: async file => {
              const created = await ensureDraftSession();
              return api.uploadAttachment(created.id, file, file.name);
            },
            remove: async attachmentId => {
              const created = creating.current
                ? await creating.current
                : undefined;
              if (created) await api.deleteAttachment(created.id, attachmentId);
            },
          }
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, images, draftModelSelection.imagesEnabled],
  );

  const handleDraftModelChange = useCallback(
    (nextModelId: string) => {
      const nextInfo = draftModelSelection.models.find(
        m => m.id === nextModelId,
      );
      const nextReasoning = nextInfo?.reasoning ? draftReasoning : undefined;
      setDraftModelId(nextModelId);
      setDraftReasoning(nextReasoning);
      if (creating.current) {
        creating.current
          .then(created =>
            api.updateSession(created.id, {
              modelId: nextModelId,
              reasoningEffort: nextReasoning ?? null,
            }),
          )
          .catch(cause => setError(describeError(cause)));
      }
    },
    [api, draftModelSelection.models, draftReasoning],
  );

  const handleDraftReasoningChange = useCallback(
    (nextEffort: ChatReasoningEffort | undefined) => {
      setDraftReasoning(nextEffort);
      if (creating.current) {
        creating.current
          .then(created =>
            api.updateSession(created.id, {
              reasoningEffort: nextEffort ?? null,
            }),
          )
          .catch(cause => setError(describeError(cause)));
      }
    },
    [api],
  );

  const send = async (message: OutgoingMessage) => {
    const sendLaunchId = launchIdRef.current;
    setOpening(true);
    onStartingChange(true);
    setError(undefined);
    try {
      const created = await ensureDraftSession();
      const loaded = await api.getSession(created.id);
      if (!mounted.current || launchIdRef.current !== sendLaunchId) {
        return false;
      }
      creating.current = undefined;
      const box = contents.take();
      updateHeld({
        sessionId: created.id,
        detail: loaded,
        firstMessage: message.text,
        ...(message.attachments?.length && {
          firstAttachments: message.attachments,
        }),
        ...(box.references.length > 0 && {
          firstReferences: box.references,
        }),
      });
      box.sent();
      setSession(created.id);
      return true;
    } catch (cause) {
      if (mounted.current && launchIdRef.current === sendLaunchId) {
        setError(describeError(cause));
      }
      return false;
    } finally {
      if (mounted.current && launchIdRef.current === sendLaunchId) {
        setOpening(false);
      }
      onStartingChange(false);
    }
  };

  const matchedRecent = sessionId
    ? recentSessions?.find(item => item.id === sessionId)
    : undefined;
  const switcherLabel = sessionId
    ? active?.detail.session.title ||
      matchedRecent?.title ||
      active?.detail.session.previewTitle ||
      matchedRecent?.previewTitle ||
      DEFAULT_SESSION_TITLE
    : 'AI chat';

  const renderSessionMenuItems = () => {
    if (loadingSessions && !recentSessions) {
      return (
        <MenuItem key={MENU_LOADING} id={MENU_LOADING} isDisabled>
          Loading conversations...
        </MenuItem>
      );
    }
    if (sessionsError) {
      return (
        <MenuItem key={MENU_ERROR} id={MENU_ERROR} isDisabled>
          {sessionsError}
        </MenuItem>
      );
    }
    if (!recentSessions || recentSessions.length === 0) {
      return (
        <MenuItem key={MENU_EMPTY} id={MENU_EMPTY} isDisabled>
          No recent conversations
        </MenuItem>
      );
    }
    return recentSessions.map(item => {
      const label = sessionDisplayTitle(item);
      return (
        <MenuItem
          key={item.id}
          id={item.id}
          iconStart={
            item.id === sessionId ? <RiCheckLine size="1em" /> : undefined
          }
        >
          <span className={cx('panel-session-item-label')} title={label}>
            {label}
          </span>
        </MenuItem>
      );
    });
  };

  let body: JSX.Element;
  if (active) {
    body = (
      <SessionView
        key={active.sessionId}
        api={api}
        detail={active.detail}
        toolsets={toolsets}
        inputConfig={inputConfig}
        firstMessage={active.firstMessage}
        firstAttachments={active.firstAttachments}
        firstReferences={active.firstReferences}
        page={page}
        contents={store.contents}
        onActivityChange={onActivityChange}
        onForked={forked => selectSession(forked.id)}
      />
    );
  } else if (sessionId && loadingSession) {
    body = (
      <div className={cx('chat-main')}>
        <div className={cx('chat-empty')}>Loading the conversation...</div>
      </div>
    );
  } else if (sessionId && error) {
    body = (
      <div className={cx('chat-main')}>
        <div className={cx('chat-error')} role="alert">
          {error}
        </div>
      </div>
    );
  } else {
    body = (
      <div className={cx('chat-main')}>
        <div className={cx('chat-timeline')}>
          <div className={cx('chat-timeline-inner')}>
            <div className={cx('chat-empty')}>
              <div className={cx('chat-empty-icon')} aria-hidden="true">
                <RiSparkling2Line size={24} />
              </div>
              <p className={cx('chat-empty-text')}>
                Ask a question. The assistant can use the actions of Backstage
                as you. Actions that only read run at once; every action that
                changes something waits for your approval here.
              </p>
            </div>
            {error && (
              <div className={cx('chat-error')} role="alert">
                {error}
              </div>
            )}
          </div>
        </div>
        <div className={cx('chat-composer-dock')}>
          <DraftComposer
            key={draftKey}
            onSend={send}
            disabled={opening}
            attachments={attachments}
            contents={contents}
            text={draftPrompt}
            textKey={launchId}
            modelSelector={{
              showModelSelector: draftModelSelection.showModelSelector,
              showReasoningSelector: draftModelSelection.showReasoningSelector,
              models: draftModelSelection.models,
              modelId: draftModelSelection.effectiveModelId,
              reasoningEffort: draftModelSelection.effectiveReasoningEffort,
              disabled: opening,
              onModelChange: handleDraftModelChange,
              onReasoningChange: handleDraftReasoningChange,
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <>
      <div className={cx('panel-bar')}>
        <div className={cx('panel-bar-left')}>
          <MenuTrigger
            onOpenChange={open => {
              if (open) loadRecentSessions();
            }}
          >
            <Button
              variant="tertiary"
              size="small"
              className={cx('panel-session-trigger')}
              iconStart={<RiChat3Line size="1em" />}
              iconEnd={<RiArrowDownSLine size="1em" />}
              aria-label="Switch conversation"
            >
              <span
                className={cx('panel-session-trigger-label')}
                title={switcherLabel}
              >
                {switcherLabel}
              </span>
            </Button>
            <Menu
              aria-label="Recent conversations"
              onAction={key => handleSelectSession(String(key))}
            >
              {renderSessionMenuItems()}
            </Menu>
          </MenuTrigger>
        </div>
        <div className={cx('panel-bar-actions')}>
          <ButtonIcon
            variant="tertiary"
            size="small"
            icon={<RiAddLine size="1em" />}
            aria-label="New chat"
            onPress={handleNewChat}
          />
          <ButtonIcon
            variant="tertiary"
            size="small"
            icon={<RiExternalLinkLine size="1em" />}
            aria-label="Open in full page"
            onPress={handleOpenFullPage}
          />
          <ButtonIcon
            variant="tertiary"
            size="small"
            className={cx(pinned && 'panel-pin-active')}
            icon={
              pinned ? (
                <RiPushpinFill size="1em" />
              ) : (
                <RiPushpinLine size="1em" />
              )
            }
            aria-label="Pin AI chat panel"
            aria-pressed={pinned}
            onPress={onTogglePinned}
          />
          <ButtonIcon
            variant="tertiary"
            size="small"
            icon={<RiCloseLine size="1em" />}
            aria-label="Close AI chat"
            onPress={() => panelApi.close()}
          />
        </div>
      </div>
      <div className={cx('panel-body')}>{body}</div>
    </>
  );
}
