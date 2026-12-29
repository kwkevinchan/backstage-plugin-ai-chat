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

import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Route, Routes, useNavigate } from 'react-router-dom';
import { useAui, useAuiState } from '@assistant-ui/react';
import { Button, ButtonIcon } from '@backstage/ui';
import {
  RiAddLine,
  RiBrainLine,
  RiFullscreenExitLine,
  RiFullscreenLine,
  RiSideBarLine,
  RiTaskLine,
} from '@remixicon/react';
import type { ChatToolset } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatApi } from '../api';
import {
  readThreadCustom,
  type SessionListActivity,
} from '../adapters/assistantUi/threadListAdapter';
import type { SessionThreadList } from '../adapters/assistantUi/useSessionThreadList';
import { useThreadListLiveUpdates } from '../adapters/assistantUi/useThreadListLiveUpdates';
import { createSendContentsStore } from '../application/sendContents';
import { useChatSidebarCollapsed } from '../application/useChatSidebarCollapsed';
import type { ExpiredSessions } from '../application/useExpiredSessions';
import { useA2AAuth } from '../application/useA2AAuth';
import { useBackgroundTasks } from '../application/useBackgroundTasks';
import { useInputConfig } from '../application/useInputConfig';
import { useMcpServers } from '../application/useMcpServers';
import { usePersonalMemories } from '../application/usePersonalMemories';
import { A2AAuthErrorBanner } from './A2AAuthRequiredToolResult';
import { BackgroundTasksBadge } from './BackgroundTasksBadge';
import { BackgroundTasksDialog } from './BackgroundTasksDialog';
import { EXPIRED_SEGMENT, type ChatPageBasics } from './chatPageBasics';
import { McpAuthErrorBanner } from './McpAccountsPanel';
import { MemoriesDialog } from './MemoriesDialog';
import { NewSession } from './NewSession';
import { OpenExpiredSession, OpenSession } from './OpenSession';
import { isUnhandledEscape } from './overlays';
import { cx } from './styles';
import { ThreadListSidebar, type SidebarTab } from './ThreadListSidebar';
import { useFullscreen } from './useFullscreen';

export interface ChatPageBodyProps {
  api: AiChatApi;
  basePath: string;
  openId: string;
  toolsets: ChatToolset[];
  threadList: SessionThreadList;
  expired: ExpiredSessions;
  /** The expired session that is open; empty when none is. */
  expiredId: string;
  tab: SidebarTab;
  onTabChange(tab: SidebarTab): void;
  getActiveSessionId(): string | undefined;
  onActiveSessionChange(sessionId: string): void;
  onClearActiveSession(matchId?: string): void;
}

/**
 * The conversation list next to the open conversation: the sidebar and its
 * drawer, the fullscreen mode and the personal memories.
 */
export function ChatPageBody(props: ChatPageBodyProps) {
  const {
    api,
    basePath,
    openId,
    toolsets,
    threadList,
    expired,
    expiredId,
    tab,
    onTabChange,
    getActiveSessionId,
    onActiveSessionChange,
    onClearActiveSession,
  } = props;
  const { onClearError } = threadList.sidebar;
  const aui = useAui();
  const navigate = useNavigate();
  const threadItems = useAuiState(s => s.threads.threadItems);
  const { signalActivities, reloadList } = useThreadListLiveUpdates(openId, {
    paused: tab === 'expired',
  });

  threadList.reloadRef.current = reloadList;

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

  const sidebar = useChatSidebarCollapsed();
  const sidebarId = useId();
  const { collapse: collapseSidebar, isDrawerOpen } = sidebar;

  const inputConfig = useInputConfig(api);
  const mcpServers = useMcpServers(api);
  const a2aAuth = useA2AAuth(api);
  const memories = usePersonalMemories(api, inputConfig);
  const { clearError: clearMemoriesError, reload: reloadMemories } = memories;
  const [memoriesOpen, setMemoriesOpen] = useState(false);
  const openMemories = useCallback(() => {
    clearMemoriesError();
    setMemoriesOpen(true);
    void reloadMemories();
  }, [clearMemoriesError, reloadMemories]);

  const backgroundTasks = useBackgroundTasks({ api, inputConfig });

  useEffect(() => {
    if (!isDrawerOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isUnhandledEscape(event)) return;
      if (
        document.querySelector(
          '[role="alertdialog"], [data-memories-dialog="true"], [data-background-tasks-dialog="true"]',
        )
      ) {
        return;
      }
      collapseSidebar();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [collapseSidebar, isDrawerOpen]);

  const { fullscreen, toggleFullscreen } = useFullscreen(
    isDrawerOpen || memoriesOpen || backgroundTasks.open,
  );

  const [contents] = useState(createSendContentsStore);
  const basics: ChatPageBasics = {
    api,
    basePath,
    toolsets,
    mcpServers,
    a2aAuth,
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
      {...threadList.sidebar}
      sidebarId={sidebarId}
      onCollapse={sidebar.collapse}
      onSelectConversation={sidebar.closeIfNarrow}
      openId={openId}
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
      backgroundTasks={
        backgroundTasks.supported
          ? {
              counts: backgroundTasks.list?.counts,
              onOpen: backgroundTasks.openView,
            }
          : undefined
      }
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
              {backgroundTasks.supported && (
                <Button
                  variant="tertiary"
                  size="small"
                  iconStart={<RiTaskLine size="1em" />}
                  onPress={backgroundTasks.openView}
                >
                  <span className={cx('chat-background-button')}>
                    Background tasks
                    <BackgroundTasksBadge
                      counts={backgroundTasks.list?.counts}
                    />
                  </span>
                </Button>
              )}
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
            onPress={toggleFullscreen}
          />
        </div>
        <McpAuthErrorBanner
          message={mcpServers.authError}
          onDismiss={mcpServers.dismissAuthError}
        />
        <A2AAuthErrorBanner
          message={a2aAuth.authError}
          onDismiss={a2aAuth.dismissAuthError}
        />
        <Routes>
          <Route index element={<NewSession {...basics} />} />
          <Route
            path={`${EXPIRED_SEGMENT}/:sessionId`}
            element={<OpenExpiredSession {...basics} />}
          />
          <Route path=":sessionId" element={<OpenSession {...basics} />} />
        </Routes>
      </div>
      {backgroundTasks.open && (
        <BackgroundTasksDialog
          tasks={backgroundTasks}
          workflowUiBaseUrl={inputConfig?.delegation?.workflowUiBaseUrl}
          tokenExchangeEnabled={inputConfig?.tokenExchange?.enabled}
          onOpenSession={id =>
            navigate(`${basePath}/${encodeURIComponent(id)}`)
          }
        />
      )}
      {memoriesOpen && memories.supported && (
        <MemoriesDialog
          items={memories.items}
          usage={memories.usage}
          loading={memories.loading}
          error={memories.error}
          onReload={memories.reload}
          onCreate={memories.create}
          onUpdate={memories.update}
          onDelete={memories.remove}
          onPreviewOrganize={memories.previewOrganize}
          onApplyOrganize={memories.applyOrganize}
          onClearError={memories.clearError}
          onClose={() => setMemoriesOpen(false)}
        />
      )}
    </div>
  );
}
