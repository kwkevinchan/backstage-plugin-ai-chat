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

import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApi } from '@backstage/core-plugin-api';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import type {
  ChatAttachment,
  ChatReferenceInput,
  ChatSessionDetail,
  SessionSignalActivity,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatPanelApi } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { aiChatApiRef } from '../api';
import { useBackgroundTasks } from '../application/useBackgroundTasks';
import { describeError } from '../application/describeError';
import type { AiChatPanelStore } from '../application/panelStore';
import { useSendContents } from '../application/sendContents';
import { useDraftSession } from '../application/useDraftSession';
import { useInputConfig } from '../application/useInputConfig';
import { useMcpServers } from '../application/useMcpServers';
import { usePageContext } from '../application/usePageContext';
import { useToolsets } from '../application/useToolsets';
import { panelMessagePage } from '../domain/launch';
import type { PanelState } from '../domain/panel';
import { defaultToolsetsRequest } from '../domain/sessionDefaults';
import type { OutgoingMessage } from '../domain/types';
import { textOf, type UiText } from '../domain/uiText';
import { aiChatTranslationRef } from '../translation';
import { BackgroundTasksDialog } from './BackgroundTasksDialog';
import { DraftComposer } from './Composer';
import {
  ConversationError,
  ConversationLoading,
  EmptyChat,
} from './ConversationPlaceholders';
import { McpAccountsPanel, McpAuthErrorBanner } from './McpAccountsPanel';
import { PanelBar } from './PanelBar';
import { SessionView } from './SessionView';
import { cx } from './styles';

interface HeldSession {
  sessionId: string;
  detail: ChatSessionDetail;
  firstMessage?: string;
  firstAttachments?: ChatAttachment[];
  firstReferences?: ChatReferenceInput[];
}

/** The panel top bar and conversation. Not mounted until the panel opens or a conversation exists. */
export function PanelConversation(props: {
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
  const { t } = useTranslationRef(aiChatTranslationRef);
  const navigate = useNavigate();
  const api = useApi(aiChatApiRef);
  const toolsets = useToolsets(api);
  const mcpServers = useMcpServers(api);
  const inputConfig = useInputConfig(api);
  const backgroundTasks = useBackgroundTasks({
    api,
    inputConfig,
    active: state.open,
  });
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
  const [error, setError] = useState<UiText>();
  const [draftKey, setDraftKey] = useState(0);
  const {
    creating,
    ensureSession,
    attachments,
    modelSelection,
    changeModel,
    changeReasoning,
    resetModel,
  } = useDraftSession({
    api,
    inputConfig,
    onError: setError,
    createSession: ({ modelId, reasoningEffort }) => {
      const body = {
        ...(defaultToolsetsRequest(toolsets) ?? {}),
        ...(modelId !== undefined ? { modelId } : {}),
        ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
      };
      return api.createSession(Object.keys(body).length > 0 ? body : undefined);
    },
  });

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
  }, [api, clearActiveSessionId, creating, sessionId, updateHeld]);

  const handleNewChat = () => {
    creating.current = undefined;
    updateHeld(undefined);
    setOpening(false);
    setLoadingSession(false);
    setError(undefined);
    resetModel();
    onStartingChange(false);
    onActivityChange(undefined);
    setDraftKey(k => k + 1);
    reset();
  };

  const handleSelectSession = (targetId: string) => {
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

  useEffect(() => {
    if (!prompt || sessionId) return () => undefined;
    let cancelled = false;
    setOpening(true);
    setError(undefined);
    const promise = start(launchId, async () => {
      const created = await api.createSession(defaultToolsetsRequest(toolsets));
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
    creating,
    launchId,
    prompt,
    sessionId,
    setSession,
    start,
    store,
    toolsets,
    updateHeld,
  ]);

  const send = async (message: OutgoingMessage) => {
    const sendLaunchId = launchIdRef.current;
    setOpening(true);
    onStartingChange(true);
    setError(undefined);
    try {
      const created = await ensureSession();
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

  let body: JSX.Element;
  if (active) {
    body = (
      <SessionView
        key={active.sessionId}
        api={api}
        detail={active.detail}
        toolsets={toolsets}
        mcpServers={mcpServers}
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
    body = <ConversationLoading />;
  } else if (sessionId && error) {
    body = <ConversationError message={error} />;
  } else {
    body = (
      <div className={cx('chat-main')}>
        {mcpServers.servers.length > 0 && (
          <div className={cx('session-toolbar')}>
            <McpAccountsPanel
              servers={mcpServers.servers}
              busyServerId={mcpServers.busyServerId}
              error={mcpServers.error}
              disabled={opening}
              onConnect={serverId => void mcpServers.connect(serverId)}
              onDisconnect={serverId => void mcpServers.disconnect(serverId)}
            />
          </div>
        )}
        <div className={cx('chat-timeline')}>
          <div className={cx('chat-timeline-inner')}>
            <EmptyChat />
            {error && (
              <div className={cx('chat-error')} role="alert">
                {textOf(t, error)}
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
              showModelSelector: modelSelection.showModelSelector,
              showReasoningSelector: modelSelection.showReasoningSelector,
              models: modelSelection.models,
              modelId: modelSelection.effectiveModelId,
              reasoningEffort: modelSelection.effectiveReasoningEffort,
              disabled: opening,
              onModelChange: changeModel,
              onReasoningChange: changeReasoning,
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <>
      <PanelBar
        sessionId={sessionId}
        session={active?.detail.session}
        pinned={pinned}
        onSelectSession={handleSelectSession}
        onNewChat={handleNewChat}
        onOpenFullPage={handleOpenFullPage}
        onTogglePinned={onTogglePinned}
        onClose={() => panelApi.close()}
        backgroundTasks={
          backgroundTasks.supported
            ? {
                counts: backgroundTasks.list?.counts,
                onOpen: backgroundTasks.openView,
              }
            : undefined
        }
      />
      {backgroundTasks.open && state.open && (
        <BackgroundTasksDialog
          tasks={backgroundTasks}
          workflowUiBaseUrl={inputConfig?.delegation?.workflowUiBaseUrl}
          tokenExchangeEnabled={inputConfig?.tokenExchange?.enabled}
          onOpenSession={id => {
            panelApi.close();
            navigate(`${chatRootPath}/${encodeURIComponent(id)}`);
          }}
        />
      )}
      <div className={cx('panel-body')}>
        <McpAuthErrorBanner
          message={mcpServers.authError}
          onDismiss={mcpServers.dismissAuthError}
        />
        {body}
      </div>
    </>
  );
}
