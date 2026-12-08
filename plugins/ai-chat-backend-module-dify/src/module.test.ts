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

import { startTestBackend } from '@backstage/backend-test-utils';
import {
  aiChatHarnessExtensionPoint,
  type AgentRuntime,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { aiChatDifyModule } from './module';

describe('aiChatDifyModule', () => {
  it('registers the dify AgentRuntime on aiChatHarnessExtensionPoint', async () => {
    const registered: AgentRuntime[] = [];
    const extensionPoint = {
      addAgent: jest.fn(),
      addToolset: jest.fn(),
      addSkill: jest.fn(),
      addModelClient: jest.fn(),
      addContextProvider: jest.fn(),
      addToolOutputRule: jest.fn(),
      addAgentRuntime: jest.fn((runtime: AgentRuntime) => {
        registered.push(runtime);
      }),
    };

    await startTestBackend({
      extensionPoints: [[aiChatHarnessExtensionPoint, extensionPoint]],
      features: [aiChatDifyModule],
    });

    expect(registered).toHaveLength(1);
    expect(registered[0].id).toBe('dify');
    expect(registered[0].capabilities?.cancel).toBe(true);
  });
});
