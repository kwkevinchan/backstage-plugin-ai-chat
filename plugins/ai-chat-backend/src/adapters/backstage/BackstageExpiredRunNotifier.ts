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
  ExpiredRunNotice,
  ExpiredRunNotifier,
  Logger,
} from '../../application/ports';

/** The Notifications topic used for AI chat notices. */
export const AI_CHAT_NOTIFICATION_TOPIC = 'ai-chat';

/**
 * Sends a Backstage notification to the owner of a session when a run ends
 * because its lease expired (H-04). The title and description contain only
 * the session title and link, never conversation content. A send failure is
 * logged and swallowed so expiring runs is never affected.
 */
export class BackstageExpiredRunNotifier implements ExpiredRunNotifier {
  constructor(
    private readonly notifications: Pick<NotificationService, 'send'>,
    private readonly logger: Logger,
  ) {}

  async notifyExpired(notice: ExpiredRunNotice): Promise<void> {
    const title = notice.sessionTitle?.trim();
    const description = title
      ? `The response in "${title}" was interrupted. Open the conversation to send your message again.`
      : 'The response was interrupted. Open the conversation to send your message again.';
    try {
      await this.notifications.send({
        recipients: { type: 'entity', entityRef: notice.ownerRef },
        payload: {
          title: 'AI chat reply interrupted',
          description,
          link: `/ai-chat/${encodeURIComponent(notice.sessionId)}`,
          topic: AI_CHAT_NOTIFICATION_TOPIC,
        },
      });
    } catch (error) {
      this.logger.warn('Could not send an expired-run notification', {
        sessionId: notice.sessionId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
