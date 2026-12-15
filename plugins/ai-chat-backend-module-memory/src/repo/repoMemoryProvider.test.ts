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
import type { Entity } from '@backstage/catalog-model';
import type {
  Item,
  StepContext,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { createRepoMemoryContextProvider } from './repoMemoryProvider';

describe('createRepoMemoryContextProvider', () => {
  const aliceCreds = mockCredentials.user('user:default/alice');
  const paymentsEntity: Entity = {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'Component',
    metadata: {
      name: 'payments',
      namespace: 'default',
      annotations: {
        'backstage.io/source-location':
          'url:https://github.com/org/payments/tree/main/',
      },
    },
  };

  function makeCtx(entityRef?: string): StepContext {
    return {
      sessionId: 'sess-1',
      runId: 'run-1',
      agentId: 'default',
      step: 1,
      ...(entityRef ? { entityRef } : {}),
      principal: { userRef: 'user:default/alice', credentials: aliceCreds },
      signal: new AbortController().signal,
    } as unknown as StepContext;
  }

  it('loads matching repo memories by path glob, marks stale files, and returns undefined when no entity is bound', async () => {
    const searchMock = jest.fn(async () => ({
      etag: 'etag-1',
      files: [
        {
          url: 'https://github.com/org/payments/blob/main/.ai-chat/memory/payments.md',
          content: async () =>
            Buffer.from(
              '---\ntitle: Payments\npaths: ["src/payments/**"]\nlast_verified: 2026-01-01\n---\nRun migrations first.',
              'utf8',
            ),
        },
        {
          url: 'https://github.com/org/payments/blob/main/.ai-chat/memory/billing.md',
          content: async () =>
            Buffer.from(
              '---\ntitle: Billing\npaths: ["src/billing/**"]\nlast_verified: 2026-12-10\n---\nBilling note.',
              'utf8',
            ),
        },
      ],
    }));

    const provider = createRepoMemoryContextProvider({
      catalog: {
        getEntityByRef: async ref =>
          ref === 'component:default/payments' ? paymentsEntity : undefined,
      },
      urlReader: { search: searchMock },
      runItemsReader: {
        readRunItems: async () => ({
          sessionId: 'sess-1',
          runId: 'run-1',
          items: [
            {
              sessionId: 'sess-1',
              seq: 1,
              runId: 'run-1',
              createdAt: '2026-12-15T00:00:00Z',
              kind: 'user_message',
              text: 'Please check src/payments/checkout.ts for timeouts.',
            } as unknown as Item,
          ],
        }),
      },
      logger: mockServices.logger.mock(),
      now: () => new Date('2026-12-15T00:00:00Z'),
    });

    // 1. No entity bound -> returns undefined without calling urlReader.
    expect(await provider.provide(makeCtx())).toBeUndefined();
    expect(searchMock).not.toHaveBeenCalled();

    // 2. Bound entity -> matches src/payments/** only, annotates stale (>180 days).
    const text = await provider.provide(makeCtx('component:default/payments'));
    expect(text).toBeDefined();
    expect(text).toContain('Run migrations first.');
    expect(text).toContain('[stale: last_verified 2026-01-01]');
    expect(text).not.toContain('Billing note.');

    // 3. Unreadable entity -> returns undefined.
    expect(
      await provider.provide(makeCtx('component:default/secret')),
    ).toBeUndefined();
  });
});
