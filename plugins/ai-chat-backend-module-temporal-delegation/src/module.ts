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
} from '@backstage/backend-plugin-api';
import { aiChatDelegationExtensionPoint } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  readTemporalDelegationConfig,
  TemporalDelegationClient,
} from './TemporalDelegationClient';

/**
 * Optional Backstage AI chat backend module that registers a Temporal-backed
 * {@link @kwkevinchan/backstage-plugin-ai-chat-node#DelegationWorkflowClient}
 * on {@link @kwkevinchan/backstage-plugin-ai-chat-node#aiChatDelegationExtensionPoint}.
 *
 * @public
 */
export const aiChatTemporalDelegationModule = createBackendModule({
  pluginId: 'ai-chat',
  moduleId: 'temporal-delegation',
  register(reg) {
    reg.registerInit({
      deps: {
        config: coreServices.rootConfig,
        logger: coreServices.logger,
        rootLifecycle: coreServices.rootLifecycle,
        delegation: aiChatDelegationExtensionPoint,
      },
      async init({ config, logger, rootLifecycle, delegation }) {
        const temporalConfig = readTemporalDelegationConfig(config);
        const client = new TemporalDelegationClient({
          config: temporalConfig,
          logger,
        });
        delegation.setWorkflowClient(client);
        rootLifecycle.addShutdownHook(async () => {
          await client.close();
        });
        logger.info(
          `Registered Temporal delegation workflow client (address=${temporalConfig.address}, namespace=${temporalConfig.namespace}, taskQueue=${temporalConfig.taskQueue})`,
        );
      },
    });
  },
});
