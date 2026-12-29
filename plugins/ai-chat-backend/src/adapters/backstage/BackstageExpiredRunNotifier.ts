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

type NoticeTexts = {
  title: string;
  description: string;
  descriptionOf(sessionTitle: string): string;
};

const ENGLISH: NoticeTexts = {
  title: 'AI chat reply interrupted',
  description:
    'The response was interrupted. Open the conversation to send your message again.',
  descriptionOf: sessionTitle =>
    `The response in "${sessionTitle}" was interrupted. Open the conversation to send your message again.`,
};

/**
 * The texts in other languages. The Notifications page shows the text that it
 * got, so the backend writes it in the language of the reader.
 */
const TEXTS = new Map<string, NoticeTexts>([
  [
    'zh-TW',
    {
      title: 'AI Chat 的回覆中斷了',
      description: '回覆中斷了。請開啟對話，重新送出你的訊息。',
      descriptionOf: sessionTitle =>
        `「${sessionTitle}」裡的回覆中斷了。請開啟對話，重新送出你的訊息。`,
    },
  ],
]);

/**
 * Sends a Backstage notification to the owner of a session when a run ends
 * as `expired` (H-04a). The title and description contain only
 * the session title and link, never conversation content, and are in the
 * language of the session, or in English without one. A send failure is
 * logged and swallowed so expiring runs is never affected.
 */
export class BackstageExpiredRunNotifier implements ExpiredRunNotifier {
  constructor(
    private readonly notifications: Pick<NotificationService, 'send'>,
    private readonly logger: Logger,
  ) {}

  async notifyExpired(notice: ExpiredRunNotice): Promise<boolean> {
    const texts = TEXTS.get(notice.language ?? '') ?? ENGLISH;
    const title = notice.sessionTitle?.trim();
    try {
      await this.notifications.send({
        recipients: { type: 'entity', entityRef: notice.ownerRef },
        payload: {
          title: texts.title,
          description: title ? texts.descriptionOf(title) : texts.description,
          link: notice.link,
          topic: AI_CHAT_NOTIFICATION_TOPIC,
        },
      });
      return true;
    } catch (error) {
      this.logger.warn('Could not send an expired-run notification', {
        sessionId: notice.sessionId,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }
}
