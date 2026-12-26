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
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  ThreadListItemPrimitive,
  ThreadListPrimitive,
  useAui,
  useAuiState,
} from '@assistant-ui/react';
import { Button, ButtonIcon, SearchField } from '@backstage/ui';
import {
  RiAddLine,
  RiArchiveLine,
  RiBrainLine,
  RiCheckLine,
  RiCloseLine,
  RiDeleteBinLine,
  RiInboxUnarchiveLine,
  RiPencilLine,
  RiPushpinFill,
  RiPushpinLine,
  RiSideBarLine,
} from '@remixicon/react';
import type { ChatExpiredSessionSummary } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { readThreadCustom } from '../adapters/assistantUi/threadListAdapter';
import type { SessionSignalActivity } from '../application/signals';
import { describeError } from '../application/describeError';
import { cx } from './styles';

type PendingConfirm =
  | {
      kind: 'delete';
      title: string;
      isArchived: boolean;
      waitingApproval: boolean;
      onDelete(): void;
      onArchive?(): void;
    }
  | {
      kind: 'archive';
      title: string;
      onArchive(): void;
    };

type SidebarContextValue = {
  openId: string;
  signalActivities: Record<string, SessionSignalActivity>;
  onClearError(): void;
  onUnarchive(remoteId: string): void;
  onRequestConfirm(confirm: PendingConfirm): void;
  onSelectConversation?(): void;
};

const SidebarContext = createContext<SidebarContextValue>({
  openId: '',
  signalActivities: {},
  onClearError: () => {},
  onUnarchive: () => {},
  onRequestConfirm: () => {},
});

const DEFAULT_TITLE = 'New conversation';

type DisplayBadge = 'running' | 'waiting_approval' | 'replied';

function badgeFor(
  remoteId: string | undefined,
  openId: string,
  listActivity: 'running' | 'waiting_approval' | undefined,
  signalActivities: Record<string, SessionSignalActivity>,
): DisplayBadge | undefined {
  if (!remoteId) return listActivity;
  const pushed = signalActivities[remoteId];
  if (pushed === 'running' || pushed === 'waiting_approval') return pushed;
  if (pushed === 'replied') {
    return remoteId === openId ? undefined : 'replied';
  }
  if (pushed === 'idle') return undefined;
  return listActivity;
}

const BADGE_LABEL: Record<DisplayBadge, string> = {
  running: 'Processing',
  waiting_approval: 'Waiting for approval',
  replied: 'New reply',
};

const BADGE_CLASS: Record<DisplayBadge, string> = {
  running: 'chat-conversation-badge-running',
  waiting_approval: 'chat-conversation-badge-waiting',
  replied: 'chat-conversation-badge-replied',
};

function ThreadListItemRow() {
  const aui = useAui();
  const item = useAuiState(s => s.threadListItem);
  const {
    openId,
    signalActivities,
    onClearError,
    onUnarchive,
    onRequestConfirm,
    onSelectConversation,
  } = useContext(SidebarContext);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const remoteId = item.remoteId ?? item.id;
  const isArchived = item.status === 'archived';
  const isSelected = Boolean(openId && remoteId === openId);
  const custom = readThreadCustom(item.custom);
  const displayTitle = item.title || custom.previewTitle || DEFAULT_TITLE;
  const badge = badgeFor(remoteId, openId, custom.activity, signalActivities);
  const waitingApproval = badge === 'waiting_approval';

  useEffect(() => {
    if (renaming) {
      inputRef.current?.focus();
    }
  }, [renaming]);

  const startRename = () => {
    onClearError();
    // Initial value is the actual stored title, or empty when untitled.
    setDraft(item.title ?? '');
    setRenaming(true);
  };

  const cancelRename = () => {
    setRenaming(false);
  };

  const submitRename = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    onClearError();
    aui.threadListItem.rename(trimmed);
    setRenaming(false);
  };

  const togglePin = () => {
    onClearError();
    aui.threadListItem.updateCustom({
      ...item.custom,
      pinned: !custom.pinned,
    });
  };

  return (
    <ThreadListItemPrimitive.Root
      className={cx(
        'chat-conversation',
        isSelected && 'chat-conversation-selected',
      )}
    >
      {renaming ? (
        <form
          className={cx('chat-conversation-rename')}
          onSubmit={submitRename}
        >
          <input
            ref={inputRef}
            type="text"
            className={cx('chat-conversation-rename-input')}
            aria-label="Conversation title"
            value={draft}
            onChange={e => setDraft(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape') {
                e.preventDefault();
                cancelRename();
              }
            }}
          />
          <button
            type="submit"
            className={cx('chat-icon-button')}
            aria-label="Save title"
            disabled={!draft.trim()}
          >
            <RiCheckLine size="1em" />
          </button>
          <button
            type="button"
            className={cx('chat-icon-button')}
            aria-label="Cancel rename"
            onClick={cancelRename}
          >
            <RiCloseLine size="1em" />
          </button>
        </form>
      ) : (
        <div className={cx('chat-conversation-row')}>
          <ThreadListItemPrimitive.Trigger
            className={cx('chat-conversation-open')}
            aria-current={isSelected || undefined}
            onClick={event => {
              onClearError();
              if (isArchived) {
                event.preventDefault();
                aui.threadListItem.switchTo({ unarchive: false });
              }
              onSelectConversation?.();
            }}
          >
            {custom.pinned && (
              <RiPushpinFill
                size="0.85em"
                className={cx('chat-pin-indicator')}
                aria-hidden="true"
              />
            )}
            <span className={cx('chat-conversation-title')}>
              <ThreadListItemPrimitive.Title
                fallback={custom.previewTitle || DEFAULT_TITLE}
              />
            </span>
          </ThreadListItemPrimitive.Trigger>
          <div className={cx('chat-conversation-actions')}>
            {!isArchived && (
              <button
                type="button"
                className={cx(
                  'chat-icon-button',
                  custom.pinned && 'chat-icon-button-active',
                )}
                aria-label={
                  custom.pinned
                    ? `Unpin conversation ${displayTitle}`
                    : `Pin conversation ${displayTitle}`
                }
                aria-pressed={custom.pinned}
                onClick={togglePin}
              >
                {custom.pinned ? (
                  <RiPushpinFill size="1em" />
                ) : (
                  <RiPushpinLine size="1em" />
                )}
              </button>
            )}
            <button
              type="button"
              className={cx('chat-icon-button')}
              aria-label={`Rename conversation ${displayTitle}`}
              onClick={startRename}
            >
              <RiPencilLine size="1em" />
            </button>
            {isArchived ? (
              <button
                type="button"
                className={cx('chat-icon-button')}
                aria-label={`Unarchive conversation ${displayTitle}`}
                onClick={() => onUnarchive(remoteId)}
              >
                <RiInboxUnarchiveLine size="1em" />
              </button>
            ) : (
              <button
                type="button"
                className={cx('chat-icon-button')}
                aria-label={`Archive conversation ${displayTitle}`}
                onClick={() => {
                  onClearError();
                  if (waitingApproval) {
                    onRequestConfirm({
                      kind: 'archive',
                      title: displayTitle,
                      onArchive: () => aui.threadListItem.archive(),
                    });
                  } else {
                    aui.threadListItem.archive();
                  }
                }}
              >
                <RiArchiveLine size="1em" />
              </button>
            )}
            <button
              type="button"
              className={cx('chat-icon-button')}
              aria-label={`Delete conversation ${displayTitle}`}
              onClick={() => {
                onClearError();
                onRequestConfirm({
                  kind: 'delete',
                  title: displayTitle,
                  isArchived,
                  waitingApproval,
                  onDelete: () => aui.threadListItem.delete(),
                  ...(!isArchived && {
                    onArchive: () => aui.threadListItem.archive(),
                  }),
                });
              }}
            >
              <RiDeleteBinLine size="1em" />
            </button>
          </div>
        </div>
      )}
      {badge && (
        <span className={cx('chat-conversation-badge', BADGE_CLASS[badge])}>
          {BADGE_LABEL[badge]}
        </span>
      )}
    </ThreadListItemPrimitive.Root>
  );
}

/** Which list the sidebar shows. */
export type SidebarTab = 'sessions' | 'expired';

export const EXPIRED_EMPTY_TEXT =
  'No expired conversations. A conversation that the retention removes is kept here, read-only.';

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleDateString();
}

/** The button under a list that has more pages: it reads the next one. */
function LoadMore({ onLoadMore }: { onLoadMore(): void }) {
  return (
    <Button variant="secondary" onPress={onLoadMore}>
      Load more
    </Button>
  );
}

/** The expired sessions of the user (SE-07); a row opens one, read-only. */
function ExpiredSessionList({
  items,
  openId,
  onOpen,
}: {
  items: readonly ChatExpiredSessionSummary[];
  openId: string;
  onOpen(id: string): void;
}) {
  if (items.length === 0) {
    return <div className={cx('chat-sidebar-empty')}>{EXPIRED_EMPTY_TEXT}</div>;
  }
  return (
    <ul className={cx('chat-expired-list')} aria-label="Expired conversations">
      {items.map(item => {
        const selected = item.id === openId;
        const title = item.title || DEFAULT_TITLE;
        return (
          <li
            key={item.id}
            className={cx(
              'chat-conversation',
              selected && 'chat-conversation-selected',
            )}
          >
            <button
              type="button"
              className={cx('chat-conversation-open')}
              aria-current={selected || undefined}
              onClick={() => onOpen(item.id)}
            >
              <span className={cx('chat-conversation-title')}>{title}</span>
            </button>
            <span className={cx('chat-conversation-meta')}>
              Expired {formatDate(item.expiredAt)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export interface ThreadListSidebarProps {
  openId: string;
  search: string;
  onSearchChange(value: string): void;
  showArchived: boolean;
  onShowArchivedChange(value: boolean): void;
  actionError?: string;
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
    error?: string;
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
  /** When provided, renders a Personal memories button in the sidebar footer. */
  memories?: {
    count: number;
    onOpen(): void;
  };
}

/** Conversation list built on assistant-ui's ThreadList primitives. */
export function ThreadListSidebar(props: ThreadListSidebarProps) {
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
  } = props;
  const tabs = Boolean(expired?.enabled);
  const tab: SidebarTab = tabs ? props.tab ?? 'sessions' : 'sessions';
  const loadError = useAuiState(s => s.threads.loadError);
  const archivedCount = useAuiState(s => s.threads.archivedThreadIds.length);
  const archivedToggleId = useId();
  const errorText =
    actionError ?? (loadError ? describeError(loadError) : undefined);

  const [confirm, setConfirm] = useState<PendingConfirm>();
  const confirmTitleId = useId();
  const confirmBodyId = useId();

  useEffect(() => {
    if (!confirm) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setConfirm(undefined);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirm]);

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
                {expired.error}
              </div>
            )}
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
                {errorText}
              </div>
            )}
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
          </>
        )}
        {memories && (
          <div className={cx('chat-sidebar-footer')}>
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
          </div>
        )}
      </nav>
      {confirm && (
        <div className={cx('chat-confirm-backdrop')}>
          <div
            className={cx('chat-confirm-dialog')}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={confirmTitleId}
            aria-describedby={confirmBodyId}
          >
            <h2 id={confirmTitleId} className={cx('chat-confirm-title')}>
              {confirm.kind === 'delete'
                ? 'Delete conversation?'
                : 'Archive conversation with pending approval?'}
            </h2>
            <p id={confirmBodyId} className={cx('chat-confirm-body')}>
              {confirm.kind === 'delete' ? (
                <>
                  This permanently deletes &ldquo;{confirm.title}&rdquo;,
                  including all messages and attachments. This cannot be undone.
                  {!confirm.isArchived &&
                    ' You can archive it instead to hide it from your active list.'}
                  {confirm.waitingApproval &&
                    ' This conversation has a pending approval that will be cancelled.'}
                </>
              ) : (
                <>
                  &ldquo;{confirm.title}&rdquo; has an action waiting for your
                  approval. Archiving it cancels the pending approval.
                </>
              )}
            </p>
            <div className={cx('chat-confirm-actions')}>
              <Button
                variant="secondary"
                size="small"
                onPress={() => setConfirm(undefined)}
              >
                Cancel
              </Button>
              {confirm.kind === 'delete' && confirm.onArchive && (
                <Button
                  variant="secondary"
                  size="small"
                  onPress={() => {
                    const runArchive = confirm.onArchive;
                    setConfirm(undefined);
                    runArchive?.();
                  }}
                >
                  Archive instead
                </Button>
              )}
              {confirm.kind === 'delete' ? (
                <Button
                  variant="primary"
                  size="small"
                  onPress={() => {
                    const runDelete = confirm.onDelete;
                    setConfirm(undefined);
                    runDelete();
                  }}
                >
                  Delete permanently
                </Button>
              ) : (
                <Button
                  variant="primary"
                  size="small"
                  onPress={() => {
                    const runArchive = confirm.onArchive;
                    setConfirm(undefined);
                    runArchive();
                  }}
                >
                  Archive and cancel approval
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </SidebarContext.Provider>
  );
}
