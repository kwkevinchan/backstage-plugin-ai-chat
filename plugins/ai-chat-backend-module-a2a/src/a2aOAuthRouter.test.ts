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

import { mockCredentials, mockServices } from '@backstage/backend-test-utils';
import express from 'express';
import request from 'supertest';
import type { A2AOAuthManager } from './A2AOAuthManager';
import { createA2AOAuthRouter } from './a2aOAuthRouter';

const jwt = (payload: object) =>
  `Bearer ${[{ typ: 'vnd.backstage.user', alg: 'ES256' }, payload]
    .map(part => Buffer.from(JSON.stringify(part)).toString('base64url'))
    .join('.')}.sig`;

describe('createA2AOAuthRouter for a delegated credential', () => {
  it('refuses to start or disconnect a sign-in, and keeps the list', async () => {
    const manager = {
      listTargets: jest.fn().mockResolvedValue([]),
      startAuthorization: jest.fn(),
      disconnect: jest.fn(),
    };
    const app = express().use(
      createA2AOAuthRouter({
        httpAuth: mockServices.httpAuth.mock({
          credentials: jest
            .fn()
            .mockResolvedValue(mockCredentials.user('user:default/jane')),
        }),
        manager: manager as unknown as A2AOAuthManager,
      }),
    );
    const delegated = jwt({ sub: 'user:default/jane', delegated: true });

    for (const call of [
      request(app).post('/a2a/targets/corp/oauth/start'),
      request(app).delete('/a2a/targets/corp/oauth'),
    ]) {
      await call.set('Authorization', delegated).expect(403);
    }
    expect(manager.startAuthorization).not.toHaveBeenCalled();
    expect(manager.disconnect).not.toHaveBeenCalled();

    await request(app)
      .get('/a2a/targets')
      .set('Authorization', delegated)
      .expect(200);
  });
});
