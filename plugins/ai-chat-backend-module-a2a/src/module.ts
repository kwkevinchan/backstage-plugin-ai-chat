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
import { aiChatHarnessExtensionPoint } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { createA2AAgentRuntime } from './a2aRuntime';

/**
 * Backend module that registers the `a2a` external {@link @kwkevinchan/backstage-plugin-ai-chat-node#AgentRuntime}
 * for delegating Backstage AI Chat agents to A2A Protocol servers (v0.3 and v1.0).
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
      },
      async init({ harness, logger }) {
        harness.addAgentRuntime(createA2AAgentRuntime({ logger }));
      },
    });
  },
});
