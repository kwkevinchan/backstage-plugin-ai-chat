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

import { RiSparkling2Line } from '@remixicon/react';
import { cx } from './styles';

/** What a conversation without messages shows. */
export function EmptyChat({ compact }: { compact?: boolean }) {
  return (
    <div className={cx('chat-empty', compact && 'chat-empty-compact')}>
      <div className={cx('chat-empty-icon')} aria-hidden="true">
        <RiSparkling2Line size={24} />
      </div>
      <p className={cx('chat-empty-text')}>
        Ask a question. The assistant can use the actions of Backstage as you.
        Actions that only read run at once; every action that changes something
        waits for your approval here.
      </p>
    </div>
  );
}

/** The place of a conversation while it loads. */
export function ConversationLoading() {
  return (
    <div className={cx('chat-main')}>
      <div className={cx('chat-empty')}>Loading the conversation...</div>
    </div>
  );
}

/** The place of a conversation that could not be read. */
export function ConversationError({ message }: { message: string }) {
  return (
    <div className={cx('chat-main')}>
      <div className={cx('chat-error')} role="alert">
        {message}
      </div>
    </div>
  );
}
