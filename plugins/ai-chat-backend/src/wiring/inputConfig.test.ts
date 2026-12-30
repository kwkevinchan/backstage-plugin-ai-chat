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

import { mockServices } from '@backstage/backend-test-utils';
import { AiChatHarnessRegistry } from '../adapters/backstage/AiChatHarnessRegistry';
import { readAiChatConfig } from '../config';
import { wireInputConfig } from './inputConfig';

const memoriesEnabled = (...providerIds: string[]) => {
  const extensions = new AiChatHarnessRegistry();
  for (const id of providerIds) {
    extensions.addContextProvider({ id, provide: async () => undefined });
  }
  return wireInputConfig({
    aiChat: readAiChatConfig(
      mockServices.rootConfig({
        data: {
          aiChat: {
            llm: { baseUrl: 'http://llm.example.com/v1', model: 'm' },
          },
        },
      }),
    ),
    models: { list: () => [], agentModelsOf: () => ({}) } as never,
    agents: [],
    defaultAgentId: 'default',
    extensions,
    delegationActive: false,
  }).memories?.enabled;
};

describe('wireInputConfig', () => {
  it.each([
    ['personal-memory-core'],
    ['personal-memory-recall'],
    ['personal-memory'],
  ])('enables memories when only %s is registered', id => {
    expect(memoriesEnabled(id)).toBe(true);
  });

  it('leaves memories disabled without a memory context provider', () => {
    expect(memoriesEnabled()).toBe(false);
  });
});
