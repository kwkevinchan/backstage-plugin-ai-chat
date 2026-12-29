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
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import type {
  ChatAttachment,
  ChatExpiredSession,
  ChatReferenceInput,
  ChatSessionDetail,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { describeError } from '../application/describeError';
import { usePageContext } from '../application/usePageContext';
import type { UiText } from '../domain/uiText';
import { chatPageKey, type ChatPageBasics } from './chatPageBasics';
import {
  ConversationError,
  ConversationLoading,
} from './ConversationPlaceholders';
import { ExpiredSessionView } from './ExpiredSessionView';
import { SessionView } from './SessionView';

/** A session opens on its own URL: `<page>/<session id>` (SE-01). */
export function OpenSession({
  api,
  basePath,
  toolsets,
  mcpServers,
  a2aAuth,
  inputConfig,
  liveActivity,
  onChanged,
  contents,
  onActiveSessionChange,
  onClearActiveSession,
}: ChatPageBasics) {
  const { sessionId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [state, setState] = useState<
    | { id: string; detail: ChatSessionDetail }
    | { id: string; error: UiText }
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
        // Do not let read-only shared views or archived sessions overwrite
        // the user's active conversation memory.
        if (!detail.shared && !detail.session.archivedAt) {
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
    return <ConversationLoading />;
  }
  if ('error' in state) {
    return <ConversationError message={state.error} />;
  }
  return (
    <SessionView
      key={sessionId}
      api={api}
      detail={state.detail}
      toolsets={toolsets}
      mcpServers={mcpServers}
      a2aAuth={a2aAuth}
      inputConfig={inputConfig}
      firstMessage={firstMessage}
      firstAttachments={firstAttachments}
      firstReferences={firstReferences}
      contents={contents}
      pageKey={page ? chatPageKey(basePath, page.entityRef) : undefined}
      liveActivity={liveActivity}
      onChanged={onChanged}
      onForked={forked => {
        onActiveSessionChange(forked.id);
        onChanged();
        navigate(`${basePath}/${encodeURIComponent(forked.id)}`);
      }}
    />
  );
}

/** An expired session on its own URL, read-only (SE-07). */
export function OpenExpiredSession({
  api,
  basePath,
  onChanged,
  onActiveSessionChange,
}: Pick<
  ChatPageBasics,
  'api' | 'basePath' | 'onChanged' | 'onActiveSessionChange'
>) {
  const { sessionId = '' } = useParams();
  const navigate = useNavigate();
  const [state, setState] = useState<
    | { id: string; expired: ChatExpiredSession }
    | { id: string; error: UiText }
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
    return <ConversationLoading />;
  }
  if ('error' in state) {
    return <ConversationError message={state.error} />;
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
