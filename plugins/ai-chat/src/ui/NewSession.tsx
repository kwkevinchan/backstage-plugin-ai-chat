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

import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import { describeError } from '../application/describeError';
import { useSendContents } from '../application/sendContents';
import { useDraftSession } from '../application/useDraftSession';
import {
  ENTITY_REF_PARAM,
  usePageContext,
  useRouteEntityRef,
} from '../application/usePageContext';
import {
  defaultToolsetIds,
  defaultToolsetsRequest,
} from '../domain/sessionDefaults';
import type { OutgoingMessage } from '../domain/types';
import { textOf, type UiText } from '../domain/uiText';
import { aiChatTranslationRef } from '../translation';
import { chatPageKey, type ChatPageBasics } from './chatPageBasics';
import { DraftComposer } from './Composer';
import { ConversationLoading, EmptyChat } from './ConversationPlaceholders';
import { QuickPrompts } from './QuickPrompts';
import { McpAccountsPanel } from './McpAccountsPanel';
import { cx } from './styles';
import { ToolsetPanel } from './ToolsetPanel';

/**
 * The page of a conversation that does not exist yet. The first message
 * creates it, or the first image does: an image is uploaded to a session.
 * Then the toolsets chosen later are written to that session, and the first
 * message waits until they are.
 */
export function NewSession({
  api,
  basePath,
  toolsets,
  mcpServers,
  inputConfig,
  onChanged,
  contents: contentsStore,
  getActiveSessionId,
  onActiveSessionChange,
}: ChatPageBasics) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const location = useLocation();
  const navigate = useNavigate();
  const page = usePageContext();
  const routeEntityRef = useRouteEntityRef();
  const [resumeId] = useState(() => {
    const params = new URLSearchParams(location.search);
    return params.has(ENTITY_REF_PARAM) ||
      params.has('mcpAuthError') ||
      params.has('a2aAuthError') ||
      params.has('a2aAuthConnected')
      ? undefined
      : getActiveSessionId();
  });

  useEffect(() => {
    if (!resumeId) return;
    navigate(`${basePath}/${encodeURIComponent(resumeId)}`, {
      replace: true,
      state: { autoResumed: true },
    });
  }, [basePath, navigate, resumeId]);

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
  const [error, setError] = useState<UiText>();
  const [sending, setSending] = useState(false);
  const chosen = enabled ?? defaultToolsetIds(toolsets);
  const latest = useRef({
    chosen,
    toolsets,
    onChanged,
    routeEntityRef,
  });
  latest.current = {
    chosen,
    toolsets,
    onChanged,
    routeEntityRef,
  };
  /** The toolsets written to the session of the draft, and the write on its way. */
  const written = useRef<string>();
  const writing = useRef<Promise<void>>();

  const toolsetsOf = () =>
    defaultToolsetsRequest(latest.current.toolsets, latest.current.chosen);

  const {
    creating,
    ensureSession,
    attachments,
    modelSelection,
    changeModel,
    changeReasoning,
  } = useDraftSession({
    api,
    inputConfig,
    onError: setError,
    createSession: async ({ modelId, reasoningEffort }) => {
      const toolsetRequest = toolsetsOf();
      const entityRef = latest.current.routeEntityRef;
      const session = await api.createSession({
        ...(toolsetRequest ?? {}),
        ...(entityRef ? { entityRef } : {}),
        ...(modelId !== undefined ? { modelId } : {}),
        ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
      });
      written.current = toolsetRequest?.enabledToolsets?.join('\0');
      return session;
    },
  });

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
    return <ConversationLoading />;
  }

  const quickPrompts = inputConfig?.quickPrompts;
  const hasQuickPrompts = Boolean(quickPrompts && quickPrompts.length > 0);
  const hasMcpAccounts = Boolean(mcpServers && mcpServers.servers.length > 0);
  return (
    <div className={cx('chat-main')}>
      {(toolsets.length > 0 || hasMcpAccounts) && (
        <div className={cx('session-toolbar')}>
          <ToolsetPanel
            toolsets={toolsets}
            enabled={chosen}
            onChange={setEnabled}
          />
          {mcpServers && hasMcpAccounts && (
            <McpAccountsPanel
              servers={mcpServers.servers}
              busyServerId={mcpServers.busyServerId}
              error={mcpServers.error}
              disabled={sending}
              onConnect={serverId => void mcpServers.connect(serverId)}
              onDisconnect={serverId => void mcpServers.disconnect(serverId)}
            />
          )}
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
              <EmptyChat compact />
              <QuickPrompts
                prompts={quickPrompts}
                disabled={sending}
                onSelect={item => {
                  void send({ text: item.prompt });
                }}
              />
            </div>
          ) : (
            <EmptyChat />
          )}
          {error && (
            <div className={cx('chat-error')} role="alert">
              {textOf(t, error)}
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
            onModelChange: changeModel,
            onReasoningChange: changeReasoning,
          }}
        />
      </div>
    </div>
  );
}
