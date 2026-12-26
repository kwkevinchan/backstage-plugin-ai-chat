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

import type {
  LoggerService,
  SchedulerService,
} from '@backstage/backend-plugin-api';
import type { AiChatConfig } from '../config';
import type { Host } from '../host';

/** How often the runs whose lease expired are marked `expired`. */
const EXPIRE_STALE_RUNS_EVERY = { seconds: 30 };

/** How often the images that no message uses are deleted (IN-04). */
const PURGE_ATTACHMENTS_EVERY = { hours: 1 };

/**
 * How often sessions past `aiChat.retention.days` are deleted (SE-05), and
 * kept in `aiChat.retention.expired` first when it is set (SE-07).
 * The same hour as the unused images: a day is the unit of the retention.
 */
const PURGE_EXPIRED_SESSIONS_EVERY = { hours: 1 };

export async function scheduleTasks(deps: {
  scheduler: SchedulerService;
  useCases: Host['useCases'];
  aiChat: AiChatConfig;
  logger: LoggerService;
}): Promise<void> {
  const { scheduler, useCases, aiChat, logger } = deps;
  await scheduler.scheduleTask({
    id: 'ai-chat-expire-stale-runs',
    frequency: EXPIRE_STALE_RUNS_EVERY,
    timeout: { seconds: 30 },
    fn: async () => {
      await useCases.expireStaleRuns.execute();
    },
  });

  await scheduler.scheduleTask({
    id: 'ai-chat-purge-unused-attachments',
    frequency: PURGE_ATTACHMENTS_EVERY,
    timeout: { minutes: 5 },
    fn: async () => {
      const deleted = await useCases.purgeUnusedAttachments.execute();
      if (deleted > 0) {
        logger.info(`AI chat deleted ${deleted} unused images`);
      }
    },
  });

  await scheduler.scheduleTask({
    id: 'ai-chat-purge-expired-sessions',
    frequency: PURGE_EXPIRED_SESSIONS_EVERY,
    timeout: { minutes: 5 },
    fn: async () => {
      const deleted = await useCases.purgeExpiredSessions.execute();
      if (deleted > 0) {
        logger.info(
          `AI chat deleted ${deleted} session(s) past the retention of ${
            aiChat.retentionDays
          } day(s)${
            aiChat.expiredSessions.store === 's3'
              ? ', each kept in the object store first'
              : ''
          }`,
        );
      }
    },
  });
}
