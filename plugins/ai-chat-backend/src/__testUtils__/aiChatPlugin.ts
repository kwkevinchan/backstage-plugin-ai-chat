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
import { actionsServiceRef } from '@backstage/backend-plugin-api/alpha';
import { catalogServiceMock } from '@backstage/plugin-catalog-node/testUtils';
import {
  mockCredentials,
  mockServices,
  startTestBackend,
} from '@backstage/backend-test-utils';
import { TITLE_PROMPT_MARK } from '../application';
import { createDb, FakeActions, sseBody, startLlmServer } from '.';
import { SHARE_TEST_ENTITIES } from './shareCatalog';
import { aiChatPlugin } from '../plugin';

const chunk = (delta: unknown) => ({ choices: [{ index: 0, delta }] });
export const text = (content: string) =>
  sseBody([chunk({ content }), chunk({})]);
export const call = (name: string, args: unknown) =>
  sseBody([
    chunk({
      tool_calls: [
        {
          index: 0,
          id: 'call_1',
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    }),
  ]);

/** True when a feature already supplies the catalog client. */
function providesCatalog(features: readonly unknown[]): boolean {
  return features.some(feature => {
    if (typeof feature !== 'object' || feature === null) return false;
    const service = (feature as { service?: { id?: string } }).service;
    return service?.id === 'catalog-client';
  });
}

export const alice = mockCredentials.user.header('user:default/alice');
export const bob = mockCredentials.user.header('user:default/bob');

export type ChatBackendArgs = [
  respond?: Parameters<typeof startLlmServer>[0],
  features?: Parameters<typeof startTestBackend>[0]['features'],
  config?: Record<string, unknown>,
];

/**
 * The plugin on a test backend with a model server that gives the scripted
 * answers. `answersOf` is read at each call, so a test can set them later.
 */
export async function startChatBackend(
  answersOf: () => string[],
  ...[respond, features = [], config = {}]: ChatBackendArgs
) {
  // A title call is not one of the scripted answers. It gets a fixed title
  // so the next step of the conversation still gets the answer it expects.
  let scripted = 0;
  const llm = await startLlmServer(
    respond ??
      (body => {
        const system = body.messages?.find(
          (message: { role?: string }) => message.role === 'system',
        );
        const content = system?.content;
        if (
          typeof content === 'string' &&
          content.startsWith(TITLE_PROMPT_MARK)
        ) {
          return { body: text('Generated title') };
        }
        const index = scripted;
        scripted += 1;
        const answers = answersOf();
        return {
          body: answers[Math.min(index, answers.length - 1)],
        };
      }),
  );
  const actions = new FakeActions([
    { id: 'demo:list-things', readOnly: true, run: () => ({ things: [1] }) },
    { id: 'demo:change-thing', destructive: true },
  ]);
  const auditEvents: string[] = [];
  const auditor = mockServices.auditor.mock({
    createEvent: async options => {
      auditEvents.push(options.eventId);
      return { success: async () => {}, fail: async () => {} };
    },
  });
  const backend = await startTestBackend({
    features: [
      aiChatPlugin,
      ...features,
      ...(providesCatalog(features)
        ? []
        : [catalogServiceMock.factory({ entities: SHARE_TEST_ENTITIES })]),
      mockServices.rootConfig.factory({
        data: {
          aiChat: { llm: { baseUrl: llm.url, model: 'test-model' } },
          ...config,
        },
      }),
      // The plugin runs its own migrations.
      mockServices.database.factory({ knex: await createDb() }),
      auditor.factory,
      // A request without credentials is a request of nobody.
      mockServices.httpAuth.factory({
        defaultCredentials: mockCredentials.none(),
      }),
      createServiceFactory({
        service: actionsServiceRef,
        deps: {},
        factory: () => actions,
      }),
    ],
  });
  return {
    server: backend.server,
    llm,
    actions,
    auditEvents,
    stop: () => backend.stop(),
  };
}

/** The plugin with a configuration under test, and no model server. */
export async function startConfigured(options: {
  aiChat?: Record<string, unknown>;
  features?: Parameters<typeof startTestBackend>[0]['features'];
  logger?: ReturnType<typeof mockServices.logger.mock>;
}) {
  const db = await createDb();
  const logger = options.logger ?? mockServices.logger.mock();
  try {
    const started = await startTestBackend({
      features: [
        aiChatPlugin,
        ...(options.features ?? []),
        mockServices.rootConfig.factory({
          data: {
            aiChat: {
              llm: { baseUrl: 'http://127.0.0.1:9', model: 'test-model' },
              ...options.aiChat,
            },
          },
        }),
        mockServices.database.factory({ knex: db }),
        mockServices.auditor.mock().factory,
        mockServices.httpAuth.factory({
          defaultCredentials: mockCredentials.none(),
        }),
        logger.factory,
        createServiceFactory({
          service: actionsServiceRef,
          deps: {},
          factory: () => new FakeActions([]),
        }),
      ],
    });
    return { server: started.server, logger, db };
  } catch (error) {
    await db.destroy();
    throw error;
  }
}
