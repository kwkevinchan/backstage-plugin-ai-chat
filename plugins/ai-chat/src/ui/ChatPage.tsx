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

import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { AssistantRuntimeProvider } from '@assistant-ui/react';
import { useApi } from '@backstage/core-plugin-api';
import { FullPage, PluginHeader } from '@backstage/ui';
import { RiChat3Line } from '@remixicon/react';
import { aiChatApiRef } from '../api';
import { useSessionThreadList } from '../adapters/assistantUi/useSessionThreadList';
import { useBindIdpToken } from '../adapters/useBindIdpToken';
import { useActiveSession } from '../application/useActiveSession';
import { useRegisterChatPageMount } from '../application/useChatRootPath';
import { useExpiredSessions } from '../application/useExpiredSessions';
import { useToolsets } from '../application/useToolsets';
import { EXPIRED_SEGMENT } from './chatPageBasics';
import { ChatPageBody } from './ChatPageBody';
import { cx } from './styles';
import type { SidebarTab } from './ThreadListSidebar';

/** The list of sessions, the open session and the input box. */
export function ChatPageContent() {
  useRegisterChatPageMount();
  const api = useApi(aiChatApiRef);
  useBindIdpToken(api);
  const { getActiveSessionId, setActiveSessionId, clearActiveSessionId } =
    useActiveSession();
  const toolsets = useToolsets(api);
  const navigate = useNavigate();
  const location = useLocation();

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

  const openSession = useCallback(
    (sessionId: string) =>
      navigate(`${basePath}/${encodeURIComponent(sessionId)}`),
    [basePath, navigate],
  );
  const threadList = useSessionThreadList({
    api,
    openId,
    onOpen: openSession,
    onArchived: clearActiveSessionId,
    onDeleted: sessionId => {
      clearActiveSessionId(sessionId);
      if (sessionId === openId) navigate(basePath || '/');
    },
  });

  return (
    <AssistantRuntimeProvider runtime={threadList.runtime}>
      <ChatPageBody
        api={api}
        basePath={basePath}
        openId={openId}
        toolsets={toolsets}
        threadList={threadList}
        expired={expired}
        expiredId={expiredId}
        tab={tab}
        onTabChange={changeTab}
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
