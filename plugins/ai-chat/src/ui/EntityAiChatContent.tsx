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

import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { AssistantRuntimeProvider } from '@assistant-ui/react';
import { stringifyEntityRef } from '@backstage/catalog-model';
import { useApi, useRouteRef } from '@backstage/core-plugin-api';
import { useEntity } from '@backstage/plugin-catalog-react';
import { aiChatApiRef } from '../api';
import {
  useSessionThreadList,
  type SessionThreadList,
} from '../adapters/assistantUi/useSessionThreadList';
import { useThreadListLiveUpdates } from '../adapters/assistantUi/useThreadListLiveUpdates';
import { rootRouteRef } from '../routes';
import { cx } from './styles';
import { ThreadListSidebar } from './ThreadListSidebar';

function EntityThreadListBody({
  entityRef,
  chatBasePath,
  threadList,
}: {
  entityRef: string;
  chatBasePath: string;
  threadList: SessionThreadList;
}) {
  const navigate = useNavigate();
  const { signalActivities, reloadList } = useThreadListLiveUpdates('');

  threadList.reloadRef.current = reloadList;

  const handleNewChat = useCallback(() => {
    navigate(
      `${chatBasePath || '/'}?entityRef=${encodeURIComponent(entityRef)}`,
    );
  }, [chatBasePath, entityRef, navigate]);

  return (
    <div className={cx('chat-entity-tab')} data-ai-chat-root="true">
      <ThreadListSidebar
        {...threadList.sidebar}
        openId=""
        onNewChat={handleNewChat}
        signalActivities={signalActivities}
      />
    </div>
  );
}

/**
 * Entity page tab content listing the signed-in user's sessions bound to the
 * current entity, with a button to start a new conversation for that entity.
 */
export function EntityAiChatContentView() {
  const { entity } = useEntity();
  const entityRef = stringifyEntityRef(entity);
  const api = useApi(aiChatApiRef);
  const navigate = useNavigate();
  const rootRoute = useRouteRef(rootRouteRef);
  const chatBasePath = rootRoute().replace(/\/+$/, '');

  const openSession = useCallback(
    (sessionId: string) =>
      navigate(`${chatBasePath}/${encodeURIComponent(sessionId)}`),
    [chatBasePath, navigate],
  );
  const threadList = useSessionThreadList({
    api,
    entityRef,
    onOpen: openSession,
  });

  return (
    <AssistantRuntimeProvider runtime={threadList.runtime}>
      <EntityThreadListBody
        entityRef={entityRef}
        chatBasePath={chatBasePath}
        threadList={threadList}
      />
    </AssistantRuntimeProvider>
  );
}
