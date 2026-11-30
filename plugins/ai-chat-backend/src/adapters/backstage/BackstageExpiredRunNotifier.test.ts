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

import {
  DelegatingExpiredRunNotifier,
  NoopExpiredRunNotifier,
} from '../../application/ports';
import {
  AI_CHAT_NOTIFICATION_TOPIC,
  BackstageExpiredRunNotifier,
} from './BackstageExpiredRunNotifier';

const baseNotice = {
  ownerRef: 'user:default/jane',
  sessionId: 's/1',
  sessionTitle: 'Release checklist',
  link: '/ai-chat/s%2F1',
};

describe('BackstageExpiredRunNotifier', () => {
  it('sends a notification to the owner with the session title and the link of the notice', async () => {
    const send = jest.fn(async () => {});
    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const notifier = new BackstageExpiredRunNotifier({ send }, logger);

    await notifier.notifyExpired(baseNotice);

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({
      recipients: { type: 'entity', entityRef: 'user:default/jane' },
      payload: {
        title: 'AI chat reply interrupted',
        description:
          'The response in "Release checklist" was interrupted. Open the conversation to send your message again.',
        link: '/ai-chat/s%2F1',
        topic: AI_CHAT_NOTIFICATION_TOPIC,
      },
    });
    expect(AI_CHAT_NOTIFICATION_TOPIC).toBe('ai-chat');
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('uses a generic description when the session has no title', async () => {
    const send = jest.fn(async () => {});
    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const notifier = new BackstageExpiredRunNotifier({ send }, logger);

    await notifier.notifyExpired({
      ownerRef: 'user:default/jane',
      sessionId: 's1',
      link: '/chat/s1',
    });

    expect(send).toHaveBeenCalledWith({
      recipients: { type: 'entity', entityRef: 'user:default/jane' },
      payload: {
        title: 'AI chat reply interrupted',
        description:
          'The response was interrupted. Open the conversation to send your message again.',
        link: '/chat/s1',
        topic: AI_CHAT_NOTIFICATION_TOPIC,
      },
    });
  });

  it('logs a warning and resolves false when send fails', async () => {
    const send = jest.fn(async () => {
      throw new Error('notifications down');
    });
    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const notifier = new BackstageExpiredRunNotifier({ send }, logger);

    await expect(notifier.notifyExpired(baseNotice)).resolves.toBe(false);
    expect(logger.warn).toHaveBeenCalledWith(
      'Could not send an expired-run notification',
      { sessionId: 's/1', error: 'notifications down' },
    );
  });
});

describe('NoopExpiredRunNotifier and DelegatingExpiredRunNotifier', () => {
  it('does nothing by default and forwards once a notifier is installed', async () => {
    await expect(
      new NoopExpiredRunNotifier().notifyExpired(baseNotice),
    ).resolves.toBeUndefined();

    const delegating = new DelegatingExpiredRunNotifier();
    expect(delegating.isInstalled()).toBe(false);
    await expect(delegating.notifyExpired(baseNotice)).resolves.toBeUndefined();

    const inner = { notifyExpired: jest.fn(async () => true) };
    delegating.use(inner);
    expect(delegating.isInstalled()).toBe(true);
    await expect(delegating.notifyExpired(baseNotice)).resolves.toBe(true);
    expect(inner.notifyExpired).toHaveBeenCalledWith(baseNotice);
  });
});
