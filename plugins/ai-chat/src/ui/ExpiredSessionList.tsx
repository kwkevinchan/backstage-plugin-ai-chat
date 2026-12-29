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

import type { ChatExpiredSessionSummary } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import { aiChatTranslationRef } from '../translation';
import { formatDate } from './formatTime';
import { cx } from './styles';
import { DEFAULT_TITLE } from './ThreadListItemRow';

/** The expired sessions of the user (SE-07); a row opens one, read-only. */
export function ExpiredSessionList({
  items,
  openId,
  onOpen,
}: {
  items: readonly ChatExpiredSessionSummary[];
  openId: string;
  onOpen(id: string): void;
}) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  if (items.length === 0) {
    return (
      <div className={cx('chat-sidebar-empty')}>
        {t('conversationList.expiredEmpty')}
      </div>
    );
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
