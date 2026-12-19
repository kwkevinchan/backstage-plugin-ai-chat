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
  coreServices,
  createBackendModule,
  createExtensionPoint,
  type ExtensionPoint,
} from '@backstage/backend-plugin-api';
import { notificationService } from '@backstage/plugin-notifications-node';
import type {
  AsyncTaskNotifier,
  DelegationNotifier,
  ExpiredRunNotifier,
} from './application/ports';
import { BackstageAsyncTaskNotifier } from './adapters/backstage/BackstageAsyncTaskNotifier';
import { BackstageDelegationNotifier } from './adapters/backstage/BackstageDelegationNotifier';
import { BackstageExpiredRunNotifier } from './adapters/backstage/BackstageExpiredRunNotifier';

/**
 * Where the Notifications module installs the expired-run, async-task, and
 * delegation notifiers. The plugin registers it. The notification service ref
 * is not a dependency of the plugin: Backstage 1.56 has no optional service,
 * so a plugin that required Notifications would not start without it.
 */
export interface AiChatNotificationsExtension {
  setExpiredRunNotifier(notifier: ExpiredRunNotifier): void;
  setAsyncTaskNotifier?(notifier: AsyncTaskNotifier): void;
  setDelegationNotifier?(notifier: DelegationNotifier): void;
}

/** @internal */
export const aiChatNotificationsExtensionPoint: ExtensionPoint<AiChatNotificationsExtension> =
  createExtensionPoint<AiChatNotificationsExtension>({
    id: 'ai-chat.notifications',
  });

/**
 * Sends Backstage notifications to the session owner when a run ends as
 * `expired` (H-04a, H-11), when a dispatched async task finishes, or when a
 * delegation grant expires. Add it next to the plugin when
 * `@backstage/plugin-notifications-backend` is installed. Without this module
 * the plugin does not call Notifications.
 *
 * @public
 */
export const aiChatNotificationsModule = createBackendModule({
  pluginId: 'ai-chat',
  moduleId: 'notifications',
  register(env) {
    env.registerInit({
      deps: {
        notifications: notificationService,
        logger: coreServices.logger,
        aiChat: aiChatNotificationsExtensionPoint,
      },
      async init({ notifications, logger, aiChat }) {
        aiChat.setExpiredRunNotifier(
          new BackstageExpiredRunNotifier(notifications, logger),
        );
        aiChat.setAsyncTaskNotifier?.(
          new BackstageAsyncTaskNotifier(notifications, logger),
        );
        aiChat.setDelegationNotifier?.(
          new BackstageDelegationNotifier(notifications, logger),
        );
      },
    });
  },
});
