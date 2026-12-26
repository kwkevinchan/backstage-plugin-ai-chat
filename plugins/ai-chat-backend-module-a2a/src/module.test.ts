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

import { createServiceFactory } from '@backstage/backend-plugin-api';
import { actionsRegistryServiceRef } from '@backstage/backend-plugin-api/alpha';
import { mockServices, startTestBackend } from '@backstage/backend-test-utils';
import {
  aiChatHarnessExtensionPoint,
  aiChatTokenExchangeExtensionPoint,
  type AgentRuntime,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { aiChatA2AModule } from './module';

describe('aiChatA2AModule', () => {
  it('registers the a2a AgentRuntime and A2A actions when targets are configured', async () => {
    const registered: AgentRuntime[] = [];
    const registeredActions: string[] = [];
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
    const tokenExchangeExtensionPoint = {
      getTokenExchangeHandle: () => ({
        exchange: jest.fn(async () => ({ accessToken: 'tok-ex' })),
      }),
    };

    const actionsRegistryFactory = createServiceFactory({
      service: actionsRegistryServiceRef,
      deps: {},
      factory: () => ({
        register: jest.fn((action: { name: string }) => {
          registeredActions.push(action.name);
        }),
      }),
    });

    await startTestBackend({
      extensionPoints: [
        [aiChatHarnessExtensionPoint, extensionPoint],
        [aiChatTokenExchangeExtensionPoint, tokenExchangeExtensionPoint],
      ],
      features: [
        actionsRegistryFactory,
        mockServices.rootConfig.factory({
          data: {
            aiChat: {
              a2a: {
                targets: {
                  'deploy-bot': {
                    agentCardUrl: 'https://agent.example.com',
                  },
                },
              },
            },
          },
        }),
        aiChatA2AModule,
      ],
    });

    expect(registered).toHaveLength(1);
    expect(registered[0].id).toBe('a2a');
    expect(registered[0].capabilities?.cancel).toBe(true);
    expect(registeredActions).toEqual([
      'a2a:send-message',
      'a2a:get-task',
      'a2a:cancel-task',
    ]);
  });
});
