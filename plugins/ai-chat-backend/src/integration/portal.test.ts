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

import { MiddlewareFactory } from '@backstage/backend-defaults/rootHttpRouter';
import { mockCredentials, mockServices } from '@backstage/backend-test-utils';
import { callTool, say } from '@kwkevinchan/ai-chat-harness/testing';
import express from 'express';
import request from 'supertest';
import { principalFromRequest } from '../adapters/backstage/principalFromRequest';
import { createRouter } from '../adapters/http';
import { createWorld, jane, testInputConfig } from './__testUtils__';

const JANE = mockCredentials.user.header('user:default/jane');

describe('describe_portal over HTTP', () => {
  let world: Awaited<ReturnType<typeof createWorld>>;
  let b: ReturnType<typeof world.backend>;

  afterEach(async () => {
    await b.supervisor.shutdown(0);
    await world.cleanup();
  });

  it('answers from the list sent with the message, which is not stored', async () => {
    world = await createWorld();
    b = world.backend([[callTool('m1', 'describe_portal')], [say('ok')]]);
    const app = express()
      .use(
        createRouter({
          principal: req =>
            principalFromRequest(req, {
              httpAuth: mockServices.httpAuth(),
              userInfo: mockServices.userInfo(),
              auth: mockServices.auth(),
            }),
          useCases: b.useCases,
          inputConfig: testInputConfig,
          logger: b.logger,
        }),
      )
      .use(
        MiddlewareFactory.create({
          config: mockServices.rootConfig(),
          logger: mockServices.rootLogger(),
        }).error(),
      );
    const session = await world.newSession(jane);

    await request(app)
      .post(`/sessions/${session.id}/runs`)
      .set('Authorization', JANE)
      .send({
        text: 'where are the workflows?',
        portal: {
          pages: [
            { title: 'Workflows', path: '/temporal', plugin: 'temporal' },
            { title: 'Elsewhere', path: '//other.example' },
          ],
        },
      })
      .expect(200);

    const stored = await request(app)
      .get(`/sessions/${session.id}`)
      .set('Authorization', JANE)
      .expect(200);
    const [message, ...rest] = stored.body.items;
    expect(message).not.toHaveProperty('portal');
    expect(
      rest.find((item: { kind: string }) => item.kind === 'tool_result'),
    ).toMatchObject({
      status: 'ok',
      output: {
        pages: [{ title: 'Workflows', path: '/temporal', plugin: 'temporal' }],
      },
    });
  });
});
