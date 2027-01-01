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
import {
  actionsRegistryServiceRef,
  actionsServiceRef,
} from '@backstage/backend-plugin-api/alpha';
import {
  mockCredentials,
  mockServices,
  startTestBackend,
} from '@backstage/backend-test-utils';
import { createDb, FakeActions } from './__testUtils__';
import { aiChatPlugin } from './plugin';

describe('aiChatPlugin actions on conversations', () => {
  async function registered(mcpActions?: { enabled: boolean }) {
    const names: string[] = [];
    const db = await createDb();
    try {
      const backend = await startTestBackend({
        features: [
          aiChatPlugin,
          mockServices.rootConfig.factory({
            data: {
              app: { baseUrl: 'http://localhost:3000' },
              aiChat: {
                llm: { baseUrl: 'http://127.0.0.1:9', model: 'test-model' },
                ...(mcpActions && { conversations: { mcpActions } }),
              },
            },
          }),
          mockServices.database.factory({ knex: db }),
          mockServices.auditor.mock().factory,
          mockServices.httpAuth.factory({
            defaultCredentials: mockCredentials.none(),
          }),
          createServiceFactory({
            service: actionsServiceRef,
            deps: {},
            factory: () => new FakeActions([]),
          }),
          createServiceFactory({
            service: actionsRegistryServiceRef,
            deps: {},
            factory: () => ({
              register: (action: { name: string }) => {
                names.push(action.name);
              },
            }),
          }),
        ],
      });
      await backend.stop();
    } finally {
      await db.destroy();
    }
    return names.filter(name => /session|-run$/.test(name));
  }

  it('registers none unless enabled', async () => {
    expect(await registered()).toEqual([]);
    expect(await registered({ enabled: false })).toEqual([]);
  });

  it('registers the five actions when enabled', async () => {
    expect(await registered({ enabled: true })).toEqual([
      'list-sessions',
      'get-session',
      'ask-session',
      'get-run',
      'cancel-run',
    ]);
  });
});
