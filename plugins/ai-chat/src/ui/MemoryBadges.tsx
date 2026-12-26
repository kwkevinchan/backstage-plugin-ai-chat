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

import type { ChatMemoryKind, ChatMemorySource } from '../api';
import { cx } from './styles';

function kindLabel(kind: ChatMemoryKind): string {
  return kind === 'long_term' ? 'Long-term' : 'Short-term';
}

function sourceLabel(source: ChatMemorySource): string {
  return source === 'stated' ? 'Stated' : 'Inferred';
}

/** How long a memory is kept, whether it is pinned in core, and where it is from. */
export function MemoryBadges({
  memory,
}: {
  memory: { kind: ChatMemoryKind; source: ChatMemorySource; pinned?: boolean };
}) {
  return (
    <div className={cx('chat-memories-badges')}>
      {memory.kind === 'long_term' && memory.pinned && (
        <span
          className={cx('chat-memories-badge', 'chat-memories-badge-pinned')}
        >
          Pinned
        </span>
      )}
      <span
        className={cx(
          'chat-memories-badge',
          memory.kind === 'long_term'
            ? 'chat-memories-badge-long'
            : 'chat-memories-badge-short',
        )}
      >
        {kindLabel(memory.kind)}
      </span>
      <span
        className={cx(
          'chat-memories-badge',
          memory.source === 'stated'
            ? 'chat-memories-badge-stated'
            : 'chat-memories-badge-inferred',
        )}
      >
        {sourceLabel(memory.source)}
      </span>
    </div>
  );
}
