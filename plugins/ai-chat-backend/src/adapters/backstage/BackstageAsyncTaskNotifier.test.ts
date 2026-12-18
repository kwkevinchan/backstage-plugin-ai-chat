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

import { AI_CHAT_SIGNAL_CHANNEL } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { BackstageAsyncTaskNotifier } from './BackstageAsyncTaskNotifier';
import { AI_CHAT_NOTIFICATION_TOPIC } from './BackstageExpiredRunNotifier';
import { SignalsNotifier } from './SignalsNotifier';

describe('BackstageAsyncTaskNotifier and SignalsNotifier.notifyAsyncTask', () => {
  it('sends Backstage notification with session title, status, and link only', async () => {
    const send = jest.fn(async () => {});
    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const notifier = new BackstageAsyncTaskNotifier({ send }, logger);

    const ok = await notifier.notifyAsyncTask({
      ownerRef: 'user:default/alice',
      sessionId: 's-1',
      sessionTitle: 'Deploy check',
      status: 'completed',
      link: '/ai-chat/s-1',
    });

    expect(ok).toBe(true);
    expect(send).toHaveBeenCalledWith({
      recipients: { type: 'entity', entityRef: 'user:default/alice' },
      payload: {
        title: 'AI chat task completed',
        description:
          'A background task in "Deploy check" completed. Open the conversation to view the result.',
        link: '/ai-chat/s-1',
        topic: AI_CHAT_NOTIFICATION_TOPIC,
      },
    });
  });

  it('publishes AsyncTaskSignal without the activity field', async () => {
    const publish = jest.fn(async () => {});
    const signals = new SignalsNotifier({ publish });

    await signals.notifyAsyncTask({
      ownerRef: 'user:default/alice',
      sessionId: 's-1',
      taskId: 'wf-1',
      status: 'failed',
    });

    expect(publish).toHaveBeenCalledWith({
      recipients: { type: 'user', entityRef: 'user:default/alice' },
      channel: AI_CHAT_SIGNAL_CHANNEL,
      message: {
        sessionId: 's-1',
        taskId: 'wf-1',
        status: 'failed',
      },
    });
  });
});
