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
  DelegationExpiredNotice,
  DelegationNotifier,
  Logger,
} from '../../application/ports';
import { AI_CHAT_NOTIFICATION_TOPIC } from './BackstageExpiredRunNotifier';

/**
 * Sends a Backstage notification to the session owner when a delegated run's
 * grant expires or fails renewal. The payload carries only the session title
 * and link — never tokens or tool outputs.
 */
export class BackstageDelegationNotifier implements DelegationNotifier {
  constructor(
    private readonly notifications: Pick<NotificationService, 'send'>,
    private readonly logger: Logger,
  ) {}

  async notifyDelegationExpired(
    notice: DelegationExpiredNotice,
  ): Promise<boolean> {
    const sessionTitle = notice.sessionTitle?.trim();
    const description = sessionTitle
      ? `Delegated authorization for "${sessionTitle}" expired. Sign in again and confirm in the conversation to continue.`
      : 'Delegated authorization expired. Sign in again and confirm in the conversation to continue.';
    try {
      await this.notifications.send({
        recipients: { type: 'entity', entityRef: notice.ownerRef },
        payload: {
          title: 'AI chat delegation expired',
          description,
          link: notice.link,
          topic: AI_CHAT_NOTIFICATION_TOPIC,
        },
      });
      return true;
    } catch (error) {
      this.logger.warn('Could not send a delegation-expired notification', {
        sessionId: notice.sessionId,
        chainId: notice.chainId,
        error: error instanceof Error ? error.name : 'failed',
      });
      return false;
    }
  }
}
