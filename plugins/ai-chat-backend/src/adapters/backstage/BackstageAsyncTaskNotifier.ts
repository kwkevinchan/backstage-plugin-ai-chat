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

import type { NotificationService } from '@backstage/plugin-notifications-node';
import type {
  AsyncTaskNotice,
  AsyncTaskNotifier,
  Logger,
} from '../../application/ports';
import { AI_CHAT_NOTIFICATION_TOPIC } from './BackstageExpiredRunNotifier';

const STATUS_LABEL: Record<AsyncTaskNotice['status'], string> = {
  completed: 'completed',
  failed: 'failed',
  canceled: 'canceled',
};

/**
 * Sends a Backstage notification to the session owner when an async task
 * reaches a terminal status. The title and description contain only the
 * session title and task status, never task content.
 */
export class BackstageAsyncTaskNotifier implements AsyncTaskNotifier {
  constructor(
    private readonly notifications: Pick<NotificationService, 'send'>,
    private readonly logger: Logger,
  ) {}

  async notifyAsyncTask(notice: AsyncTaskNotice): Promise<boolean> {
    const label = STATUS_LABEL[notice.status];
    const sessionTitle = notice.sessionTitle?.trim();
    const description = sessionTitle
      ? `A background task in "${sessionTitle}" ${label}. Open the conversation to view the result.`
      : `A background task ${label}. Open the conversation to view the result.`;
    try {
      await this.notifications.send({
        recipients: { type: 'entity', entityRef: notice.ownerRef },
        payload: {
          title: `AI chat task ${label}`,
          description,
          link: notice.link,
          topic: AI_CHAT_NOTIFICATION_TOPIC,
        },
      });
      return true;
    } catch (error) {
      this.logger.warn('Could not send an async-task notification', {
        sessionId: notice.sessionId,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }
}
