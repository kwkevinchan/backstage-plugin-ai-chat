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
import {
  mockCredentials,
  mockServices,
  startTestBackend,
} from '@backstage/backend-test-utils';
import {
  signalsServiceRef,
  type SignalsService,
} from '@backstage/plugin-signals-node';
import { AI_CHAT_SIGNAL_CHANNEL } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import request from 'supertest';
import {
  createDb,
  FakeActions,
  sseBody,
  startLlmServer,
} from './__testUtils__';
import {
  parseSse,
  readMessage,
} from './adapters/http/__testUtils__/uiMessageStream';
import { TITLE_PROMPT_MARK } from './application';
import { until } from './integration/__testUtils__';
import { aiChatPlugin } from './plugin';
import { aiChatSignalsModule } from './signals';

const chunk = (delta: unknown) => ({ choices: [{ index: 0, delta }] });
const text = (content: string) => sseBody([chunk({ content }), chunk({})]);

describe('aiChatPlugin optional Signals wiring', () => {
  const alice = mockCredentials.user.header('user:default/alice');

  it('starts and completes a chat turn without aiChatSignalsModule or a Signals service', async () => {
    const llm = await startLlmServer(body => {
      const system = body.messages?.find(
        (m: { role?: string }) => m.role === 'system',
      )?.content;
      if (typeof system === 'string' && system.startsWith(TITLE_PROMPT_MARK)) {
        return { body: text('No-signals title') };
      }
      return { body: text('Hello without signals') };
    });
    const db = await createDb();
    try {
      const backend = await startTestBackend({
        features: [
          aiChatPlugin,
          mockServices.rootConfig.factory({
            data: {
              aiChat: { llm: { baseUrl: llm.url, model: 'test-model' } },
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
        ],
      });
      try {
        const created = await request(backend.server)
          .post('/api/ai-chat/sessions')
          .set('Authorization', alice)
          .send({})
          .expect(201);

        const runRes = await request(backend.server)
          .post(`/api/ai-chat/sessions/${created.body.id}/runs`)
          .set('Authorization', alice)
          .send({ text: 'Hi' })
          .expect(200);

        const uiMessage = await readMessage(await parseSse(runRes.text));
        expect(uiMessage.parts).toContainEqual(
          expect.objectContaining({
            type: 'text',
            text: 'Hello without signals',
          }),
        );

        const listRes = await request(backend.server)
          .get('/api/ai-chat/sessions')
          .set('Authorization', alice)
          .expect(200);
        expect(listRes.body.items).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: created.body.id }),
          ]),
        );
      } finally {
        await backend.stop();
      }
    } finally {
      await db.destroy();
      await llm.close();
    }
  });

  it('publishes session activity over Signals when aiChatSignalsModule is registered', async () => {
    const published: Array<Parameters<SignalsService['publish']>[0]> = [];
    const signals: SignalsService = {
      publish: jest.fn(async payload => {
        published.push(payload);
      }),
    };
    const llm = await startLlmServer(body => {
      const system = body.messages?.find(
        (m: { role?: string }) => m.role === 'system',
      )?.content;
      if (typeof system === 'string' && system.startsWith(TITLE_PROMPT_MARK)) {
        return { body: text('Signals title') };
      }
      return { body: text('Hello with signals') };
    });
    const db = await createDb();
    try {
      const backend = await startTestBackend({
        features: [
          aiChatPlugin,
          aiChatSignalsModule,
          mockServices.rootConfig.factory({
            data: {
              aiChat: { llm: { baseUrl: llm.url, model: 'test-model' } },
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
            service: signalsServiceRef,
            deps: {},
            factory: () => signals,
          }),
        ],
      });
      try {
        const created = await request(backend.server)
          .post('/api/ai-chat/sessions')
          .set('Authorization', alice)
          .send({})
          .expect(201);

        const runRes = await request(backend.server)
          .post(`/api/ai-chat/sessions/${created.body.id}/runs`)
          .set('Authorization', alice)
          .send({ text: 'Hi' })
          .expect(200);

        const uiMessage = await readMessage(await parseSse(runRes.text));
        expect(uiMessage.parts).toContainEqual(
          expect.objectContaining({
            type: 'text',
            text: 'Hello with signals',
          }),
        );

        // Signals go out on the side: the stream can end before 'replied' does.
        await until(() =>
          published.some(
            payload =>
              (payload.message as { activity?: string }).activity === 'replied',
          ),
        );

        expect(published).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              recipients: { type: 'user', entityRef: 'user:default/alice' },
              channel: AI_CHAT_SIGNAL_CHANNEL,
              message: { sessionId: created.body.id, activity: 'running' },
            }),
            expect.objectContaining({
              recipients: { type: 'user', entityRef: 'user:default/alice' },
              channel: AI_CHAT_SIGNAL_CHANNEL,
              message: { sessionId: created.body.id, activity: 'replied' },
            }),
          ]),
        );
      } finally {
        await backend.stop();
      }
    } finally {
      await db.destroy();
      await llm.close();
    }
  });
});
