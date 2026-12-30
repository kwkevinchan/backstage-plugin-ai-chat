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
import { mockServices } from '@backstage/backend-test-utils';
import { say } from '@kwkevinchan/ai-chat-harness/testing';
import express from 'express';
import request from 'supertest';
import { createRouter } from '../adapters/http';
import {
  httpRoutes,
  JANE,
  principal,
  type World,
  write,
} from './__testUtils__/httpRoutes';
import { testInputConfig } from './__testUtils__';

describe('the routes for a delegated credential', () => {
  let world: World;
  const { backend, newSession, waiting } = httpRoutes(created => {
    world = created;
  });

  /** The routes, for the user of JANE with a delegated credential. */
  function delegatedApp(b: ReturnType<typeof backend>) {
    const router = createRouter({
      principal: async () => ({ ...(await principal(JANE)), delegated: true }),
      useCases: b.useCases,
      inputConfig: testInputConfig,
      logger: b.logger,
    });
    const app = express()
      .use(router)
      .use(
        MiddlewareFactory.create({
          config: mockServices.rootConfig(),
          logger: mockServices.rootLogger(),
        }).error(),
      );
    return { router, app };
  }

  it('refuses every route that changes something, and keeps the reads', async () => {
    const b = backend([[write()], [say('Done.')]]);
    const id = await newSession(b);
    await waiting(b, id);
    const { router, app } = delegatedApp(b);

    const writes = (router as unknown as { stack: any[] }).stack.flatMap(
      layer =>
        layer.route
          ? Object.keys(layer.route.methods)
              .filter(method => method !== 'get')
              .map(method => [method, layer.route.path as string] as const)
          : [],
    );
    expect(writes.length).toBeGreaterThan(20);
    for (const [method, path] of writes) {
      const url = path.replace(':id', id).replace(/:\w+/g, 'x');
      const res = await (request(app) as any)[method](url).send({});
      expect([method, path, res.status, res.body.error?.name]).toEqual([
        method,
        path,
        403,
        'DelegatedApprovalForbidden',
      ]);
    }
    expect(world.actions.count('demo:write')).toBe(0);

    await request(app).get(`/sessions/${id}`).expect(200);
  });

  it('refuses the decision of a delegated principal in the use case too', async () => {
    const b = backend([[write()]]);
    const id = await newSession(b);
    const { callIds } = await waiting(b, id);

    await expect(
      b.useCases.decideApproval.execute({
        principal: { ...(await principal(JANE)), delegated: true },
        sessionId: id,
        callId: callIds[0],
        decision: 'allow',
      }),
    ).rejects.toMatchObject({ code: 'DELEGATED_APPROVAL_FORBIDDEN' });
    expect(world.actions.count('demo:write')).toBe(0);
  });

  it('refuses a change of a share in the use case too', async () => {
    const b = backend([]);

    await expect(
      b.useCases.updateShare.execute({
        principal: { ...(await principal(JANE)), delegated: true },
        sessionId: 's1',
        shareId: 'x',
        includeToolOutputs: true,
      }),
    ).rejects.toMatchObject({ code: 'DELEGATED_APPROVAL_FORBIDDEN' });
  });
});
