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

import { useCallback, useId, useMemo, useState } from 'react';
import { ThreadListPrimitive, useAuiState } from '@assistant-ui/react';
import { Button, ButtonIcon, SearchField } from '@backstage/ui';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import {
  RiAddLine,
  RiBrainLine,
  RiSideBarLine,
  RiTaskLine,
} from '@remixicon/react';
import type { BackgroundTaskCounts } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { ChatExpiredSessionSummary } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { SessionSignalActivity } from '../application/signals';
import { describeError } from '../application/describeError';
import { aiChatTranslationRef } from '../translation';
import { textOf, type UiText } from '../domain/uiText';
import { BackgroundTasksBadge } from './BackgroundTasksBadge';
import { ExpiredSessionList } from './ExpiredSessionList';
import {
  SidebarConfirmDialog,
  type PendingConfirm,
} from './SidebarConfirmDialog';
import { cx } from './styles';
import {
  SidebarContext,
  ThreadListItemRow,
  type SidebarContextValue,
} from './ThreadListItemRow';

/** Which list the sidebar shows. */
export type SidebarTab = 'sessions' | 'expired';

/** The button under a list that has more pages: it reads the next one. */
function LoadMore({ onLoadMore }: { onLoadMore(): void }) {
  return (
    <Button variant="secondary" onPress={onLoadMore}>
      Load more
    </Button>
  );
}

export interface ThreadListSidebarProps {
  openId: string;
  search: string;
  onSearchChange(value: string): void;
  showArchived: boolean;
  onShowArchivedChange(value: boolean): void;
  actionError?: UiText;
  onClearError(): void;
  onUnarchive(remoteId: string): void;
  onNewChat(): void;
  signalActivities: Record<string, SessionSignalActivity>;
  /**
   * The expired sessions (SE-07). Without it, or when the backend keeps
   * none, the sidebar has no tabs.
   */
  expired?: {
    enabled: boolean;
    items: readonly ChatExpiredSessionSummary[];
    error?: UiText;
    /** The backend has expired sessions after the ones listed. */
    hasMore?: boolean;
    /** Reads the next page of the expired sessions. */
    onLoadMore?(): void;
    /** The expired session that is open. */
    openId: string;
    onOpen(id: string): void;
  };
  /** The backend has sessions after the ones listed. */
  hasMore?: boolean;
  /** Reads the next page of the sessions. */
  onLoadMore?(): void;
  tab?: SidebarTab;
  onTabChange?(tab: SidebarTab): void;
  /** Optional DOM id applied to the sidebar `<nav>` element for `aria-controls`. */
  sidebarId?: string;
  /** When provided, renders a collapse toggle button next to New chat. */
  onCollapse?(): void;
  /** Called after selecting any conversation (active, archived, expired, or New chat). */
  onSelectConversation?(): void;
  /** When provided, renders a Personal memories button above the lists. */
  memories?: {
    count: number;
    onOpen(): void;
  };
  /** When provided, renders a Background tasks button above the lists. */
  backgroundTasks?: {
    counts?: BackgroundTaskCounts;
    onOpen(): void;
  };
}

/** Conversation list built on assistant-ui's ThreadList primitives. */
export function ThreadListSidebar(props: ThreadListSidebarProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const {
    openId,
    search,
    onSearchChange,
    showArchived,
    onShowArchivedChange,
    actionError,
    onClearError,
    onUnarchive,
    onNewChat,
    signalActivities,
    expired,
    onTabChange,
    hasMore,
    onLoadMore,
    sidebarId,
    onCollapse,
    onSelectConversation,
    memories,
    backgroundTasks,
  } = props;
  const tabs = Boolean(expired?.enabled);
  const tab: SidebarTab = tabs ? props.tab ?? 'sessions' : 'sessions';
  const loadError = useAuiState(s => s.threads.loadError);
  const archivedCount = useAuiState(s => s.threads.archivedThreadIds.length);
  const archivedToggleId = useId();
  const errorText =
    actionError ?? (loadError ? describeError(loadError) : undefined);

  const [confirm, setConfirm] = useState<PendingConfirm>();
  const closeConfirm = useCallback(() => setConfirm(undefined), []);

  const contextValue = useMemo<SidebarContextValue>(
    () => ({
      openId,
      signalActivities,
      onClearError,
      onUnarchive,
      onRequestConfirm: setConfirm,
      onSelectConversation,
    }),
    [openId, signalActivities, onClearError, onUnarchive, onSelectConversation],
  );

  const newChatButton = (
    <Button
      variant="primary"
      className={cx('chat-new-chat-btn')}
      iconStart={<RiAddLine size="1em" />}
      onPress={() => {
        onClearError();
        onNewChat();
        onSelectConversation?.();
      }}
    >
      New chat
    </Button>
  );

  return (
    <SidebarContext.Provider value={contextValue}>
      <nav
        id={sidebarId}
        className={cx('chat-sidebar')}
        aria-label="Conversations"
      >
        {onCollapse ? (
          <div className={cx('chat-sidebar-header')}>
            {newChatButton}
            <ButtonIcon
              variant="tertiary"
              size="small"
              icon={<RiSideBarLine size="1em" />}
              aria-label="Collapse conversations sidebar"
              aria-expanded
              aria-controls={sidebarId}
              onPress={onCollapse}
            />
          </div>
        ) : (
          newChatButton
        )}
        {(memories || backgroundTasks) && (
          <div className={cx('chat-sidebar-actions')}>
            {backgroundTasks && (
              <button
                type="button"
                className={cx('chat-sidebar-memory-btn')}
                onClick={() => {
                  onClearError();
                  backgroundTasks.onOpen();
                  onSelectConversation?.();
                }}
              >
                <span className={cx('chat-sidebar-memory-btn-label')}>
                  <RiTaskLine size="1em" aria-hidden="true" />
                  <span>Background tasks</span>
                </span>
                <BackgroundTasksBadge counts={backgroundTasks.counts} />
              </button>
            )}
            {memories && (
              <button
                type="button"
                className={cx('chat-sidebar-memory-btn')}
                onClick={() => {
                  onClearError();
                  memories.onOpen();
                  onSelectConversation?.();
                }}
              >
                <span className={cx('chat-sidebar-memory-btn-label')}>
                  <RiBrainLine size="1em" aria-hidden="true" />
                  <span>Personal memories</span>
                </span>
                <span className={cx('chat-sidebar-memory-count')}>
                  {memories.count}
                </span>
              </button>
            )}
          </div>
        )}
        {tabs && (
          <div
            className={cx('chat-sidebar-tabs')}
            role="tablist"
            aria-label="Conversation lists"
          >
            {(
              [
                ['sessions', 'Conversations'],
                ['expired', 'Expired'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                className={cx(
                  'chat-sidebar-tab',
                  tab === id && 'chat-sidebar-tab-selected',
                )}
                onClick={() => {
                  onClearError();
                  onTabChange?.(id);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {tab === 'expired' && expired ? (
          <>
            {expired.error && (
              <div className={cx('chat-error')} role="alert">
                {textOf(t, expired.error)}
              </div>
            )}
            <div className={cx('chat-sidebar-body')}>
              <ExpiredSessionList
                items={expired.items}
                openId={expired.openId}
                onOpen={id => {
                  expired.onOpen(id);
                  onSelectConversation?.();
                }}
              />
              {expired.hasMore && expired.onLoadMore && (
                <LoadMore onLoadMore={expired.onLoadMore} />
              )}
            </div>
          </>
        ) : (
          <>
            <div className={cx('chat-sidebar-search-wrap')}>
              <SearchField
                aria-label="Search conversations"
                placeholder="Search conversations"
                size="small"
                value={search}
                onChange={value => {
                  onClearError();
                  onSearchChange(value);
                }}
              />
            </div>
            <div className={cx('chat-sidebar-toggle')}>
              <input
                id={archivedToggleId}
                type="checkbox"
                role="switch"
                className={cx('chat-switch-input')}
                checked={showArchived}
                onChange={e => {
                  onClearError();
                  onShowArchivedChange(e.target.checked);
                }}
              />
              <label htmlFor={archivedToggleId}>Show archived</label>
            </div>
            {errorText && (
              <div className={cx('chat-error')} role="alert">
                {textOf(t, errorText)}
              </div>
            )}
            <div className={cx('chat-sidebar-body')}>
              <ThreadListPrimitive.Root className={cx('chat-sidebar-list')}>
                <ThreadListPrimitive.Items
                  components={{ ThreadListItem: ThreadListItemRow }}
                />
                {showArchived && archivedCount > 0 && (
                  <>
                    <div className={cx('chat-sidebar-section')}>Archived</div>
                    <ThreadListPrimitive.Items
                      archived
                      components={{ ThreadListItem: ThreadListItemRow }}
                    />
                  </>
                )}
              </ThreadListPrimitive.Root>
              {hasMore && onLoadMore && <LoadMore onLoadMore={onLoadMore} />}
            </div>
          </>
        )}
      </nav>
      {confirm && (
        <SidebarConfirmDialog confirm={confirm} onClose={closeConfirm} />
      )}
    </SidebarContext.Provider>
  );
}
