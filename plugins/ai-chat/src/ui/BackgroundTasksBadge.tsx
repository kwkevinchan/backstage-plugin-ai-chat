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

import type { BackgroundTaskCounts } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { cx } from './styles';

/**
 * The count of the tasks that wait or run, stronger when one waits for the
 * user. Nothing when there is none.
 */
export function BackgroundTasksBadge({
  counts,
}: {
  counts?: BackgroundTaskCounts;
}) {
  if (!counts || counts.totalAttention === 0) return null;
  const needsUser = counts.pendingConfirm + counts.waitingApproval > 0;
  return (
    <span
      className={cx(
        'chat-background-badge',
        needsUser && 'chat-background-badge-attention',
      )}
      data-testid="background-tasks-badge"
      data-attention={needsUser ? 'true' : undefined}
    >
      {counts.totalAttention}
    </span>
  );
}
