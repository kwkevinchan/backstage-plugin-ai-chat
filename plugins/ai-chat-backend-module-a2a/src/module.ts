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
import { actionsRegistryServiceRef } from '@backstage/backend-plugin-api/alpha';
import { aiChatHarnessExtensionPoint } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { createA2AAgentRuntime } from './a2aRuntime';
import { readA2ATargetsFromConfig, registerA2AActions } from './actions';

/**
 * Backend module that registers the `a2a` external `AgentRuntime` and, when
 * `aiChat.a2a.targets` is configured, registers the `a2a:send-message` and
 * `a2a:get-task` Backstage Actions for `AsyncTaskToolGateway` (`preset: a2a`).
 *
 * @public
 */
export const aiChatA2AModule = createBackendModule({
  pluginId: 'ai-chat',
  moduleId: 'a2a',
  register(env) {
    env.registerInit({
      deps: {
        harness: aiChatHarnessExtensionPoint,
        logger: coreServices.logger,
        config: coreServices.rootConfig,
        actionsRegistry: actionsRegistryServiceRef,
      },
      async init({ harness, logger, config, actionsRegistry }) {
        const targets = readA2ATargetsFromConfig(config);
        harness.addAgentRuntime(createA2AAgentRuntime({ logger, targets }));
        if (Object.keys(targets).length > 0) {
          registerA2AActions({ actionsRegistry, targets, logger });
        }
      },
    });
  },
});
