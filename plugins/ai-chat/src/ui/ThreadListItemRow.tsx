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
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  ThreadListItemPrimitive,
  useAui,
  useAuiState,
} from '@assistant-ui/react';
import {
  RiArchiveLine,
  RiCheckLine,
  RiCloseLine,
  RiDeleteBinLine,
  RiInboxUnarchiveLine,
  RiPencilLine,
  RiPushpinFill,
  RiPushpinLine,
} from '@remixicon/react';
import { readThreadCustom } from '../adapters/assistantUi/threadListAdapter';
import type { SessionSignalActivity } from '../application/signals';
import { DEFAULT_SESSION_TITLE } from '../domain/sessionDefaults';
import type { PendingConfirm } from './SidebarConfirmDialog';
import { cx } from './styles';

/** What the sidebar gives to its rows: the list renders them without props. */
export type SidebarContextValue = {
  openId: string;
  signalActivities: Record<string, SessionSignalActivity>;
  onClearError(): void;
  onUnarchive(remoteId: string): void;
  onRequestConfirm(confirm: PendingConfirm): void;
  onSelectConversation?(): void;
};

export const SidebarContext = createContext<SidebarContextValue>({
  openId: '',
  signalActivities: {},
  onClearError: () => {},
  onUnarchive: () => {},
  onRequestConfirm: () => {},
});

export const DEFAULT_TITLE = DEFAULT_SESSION_TITLE;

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

/** One conversation of the list, with its badge and its actions. */
export function ThreadListItemRow() {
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
