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

import type { SignalsService } from '@backstage/plugin-signals-node';
import {
  AI_CHAT_SIGNAL_CHANNEL,
  type AsyncTaskSignal,
  type AsyncTaskTerminalStatus,
  type SessionActivitySignal,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { Notifier, SessionActivity } from '../../application/ports';

export { AI_CHAT_SIGNAL_CHANNEL };

/**
 * Publishes session activity and async-task completion events to the session
 * owner (B-05). A failure of `publish` is swallowed: runs and watchdog ticks
 * must not fail because the notification did.
 */
export class SignalsNotifier implements Notifier {
  constructor(private readonly signals: Pick<SignalsService, 'publish'>) {}

  async notify(input: {
    ownerRef: string;
    sessionId: string;
    activity: SessionActivity;
  }): Promise<void> {
    try {
      await this.signals.publish({
        recipients: { type: 'user', entityRef: input.ownerRef },
        channel: AI_CHAT_SIGNAL_CHANNEL,
        message: {
          sessionId: input.sessionId,
          activity: input.activity,
        } satisfies SessionActivitySignal,
      });
    } catch {
      // The page still learns the state from the list.
    }
  }

  async notifyAsyncTask(input: {
    ownerRef: string;
    sessionId: string;
    taskId: string;
    status: AsyncTaskTerminalStatus;
  }): Promise<void> {
    try {
      await this.signals.publish({
        recipients: { type: 'user', entityRef: input.ownerRef },
        channel: AI_CHAT_SIGNAL_CHANNEL,
        message: {
          sessionId: input.sessionId,
          taskId: input.taskId,
          status: input.status,
        } satisfies AsyncTaskSignal,
      });
    } catch {
      // The page still learns the state from polling.
    }
  }
}
