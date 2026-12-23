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

import {
  coreServices,
  createServiceFactory,
  type UserInfoService,
} from '@backstage/backend-plugin-api';
import { actionsServiceRef } from '@backstage/backend-plugin-api/alpha';
import {
  mockCredentials,
  mockServices,
  startTestBackend,
} from '@backstage/backend-test-utils';
import { catalogServiceMock } from '@backstage/plugin-catalog-node/testUtils';
import request from 'supertest';
import { FakeActions, createDb } from '../__testUtils__';
import { aiChatPlugin } from '../plugin';

const alice = mockCredentials.user.header('user:default/alice');
const bob = mockCredentials.user.header('user:default/bob');

const NOT_ALLOWED =
  'The recipient is not in the catalog or not allowed by the administrator';

type CatalogEntities = NonNullable<
  Parameters<typeof catalogServiceMock>[0]
>['entities'];

function user(
  name: string,
  profile?: { displayName?: string; email?: string },
) {
  return {
    apiVersion: 'backstage.io/v1alpha1' as const,
    kind: 'User',
    metadata: { name, namespace: 'default' },
    spec: { profile },
  };
}

function group(name: string, type = 'team', title?: string) {
  return {
    apiVersion: 'backstage.io/v1alpha1' as const,
    kind: 'Group',
    metadata: {
      name,
      namespace: 'default',
      ...(title !== undefined && { title }),
    },
    spec: { type, children: [] as string[] },
  };
}

function userInfoFor(groups: Record<string, readonly string[]>) {
  const service: UserInfoService = {
    async getUserInfo(credentials) {
      const principal = credentials.principal;
      if (
        typeof principal !== 'object' ||
        principal === null ||
        !('type' in principal) ||
        principal.type !== 'user' ||
        !('userEntityRef' in principal) ||
        typeof principal.userEntityRef !== 'string'
      ) {
        throw new Error('User info is only available for a user principal');
      }
      const userEntityRef = principal.userEntityRef;
      return {
        userEntityRef,
        ownershipEntityRefs: [userEntityRef, ...(groups[userEntityRef] ?? [])],
      };
    },
  };
  return createServiceFactory({
    service: coreServices.userInfo,
    deps: {},
    factory: async () => service,
  });
}

async function start(options: {
  entities?: CatalogEntities;
  catalog?: ReturnType<typeof catalogServiceMock.mock>;
  recipients?: unknown;
  groups?: Record<string, readonly string[]>;
}) {
  const actions = new FakeActions([]);
  const backend = await startTestBackend({
    features: [
      aiChatPlugin,
      options.catalog
        ? options.catalog.factory
        : catalogServiceMock.factory({ entities: options.entities ?? [] }),
      mockServices.rootConfig.factory({
        data: {
          aiChat: {
            llm: { baseUrl: 'http://127.0.0.1:9', model: 'test-model' },
            ...(options.recipients !== undefined && {
              sharing: { recipients: options.recipients },
            }),
          },
        },
      }),
      mockServices.database.factory({ knex: await createDb() }),
      mockServices.httpAuth.factory({
        defaultCredentials: mockCredentials.none(),
      }),
      createServiceFactory({
        service: actionsServiceRef,
        deps: {},
        factory: () => actions,
      }),
      ...(options.groups !== undefined ? [userInfoFor(options.groups)] : []),
    ],
  });
  return { server: backend.server, stop: () => backend.stop() };
}

describe('share recipients', () => {
  it('searches users and groups by display name and leaves the caller out', async () => {
    const catalog = catalogServiceMock({
      entities: [
        user('alice', {
          displayName: 'Alice Admin',
          email: 'alice@secret.example',
        }),
        user('bob', {
          displayName: 'Robert Builder',
          email: 'secret-bob@example.com',
        }),
        group('team'),
        {
          apiVersion: 'backstage.io/v1alpha1',
          kind: 'System',
          metadata: {
            name: 'payments',
            namespace: 'default',
            title: 'Payments',
          },
          spec: { owner: 'group:default/team' },
          relations: [{ type: 'ownedBy', targetRef: 'group:default/team' }],
        },
      ],
    });
    const queryEntities = jest.spyOn(catalog, 'queryEntities');
    const started = await start({
      catalog: catalogServiceMock.mock({
        queryEntities: jest.fn((entityRequest, options) =>
          catalog.queryEntities(entityRequest, options),
        ),
        getEntitiesByRefs: jest.fn((entityRequest, options) =>
          catalog.getEntitiesByRefs(entityRequest, options),
        ),
      }),
    });
    try {
      const found = await request(started.server)
        .get('/api/ai-chat/share-recipients')
        .query({ q: 'obert' })
        .set('Authorization', alice)
        .expect(200);
      expect(found.body).toEqual({
        truncated: false,
        items: [
          {
            subjectRef: 'user:default/bob',
            title: 'Robert Builder',
            kind: 'User',
          },
        ],
      });
      expect(JSON.stringify(found.body)).not.toContain(
        'secret-bob@example.com',
      );
      expect(JSON.stringify(found.body)).not.toContain('alice@secret.example');

      const listed = await request(started.server)
        .get('/api/ai-chat/share-recipients')
        .set('Authorization', alice)
        .expect(200);
      expect(
        listed.body.items.map(
          (item: { subjectRef: string }) => item.subjectRef,
        ),
      ).toEqual(['user:default/bob', 'group:default/team']);
      expect(
        listed.body.items.some(
          (item: { via?: unknown; kind: string }) =>
            item.via !== undefined || item.kind === 'System',
        ),
      ).toBe(false);

      const searchCall = queryEntities.mock.calls.find(call => {
        const sent = call[0] as { fullTextFilter?: { term?: string } };
        return sent?.fullTextFilter?.term === 'obert';
      });
      expect(searchCall?.[1]).toEqual(
        expect.objectContaining({
          credentials: expect.objectContaining({
            principal: expect.objectContaining({
              type: 'user',
              userEntityRef: 'user:default/alice',
            }),
          }),
        }),
      );

      const session = await request(started.server)
        .post('/api/ai-chat/sessions')
        .set('Authorization', alice)
        .expect(201);
      queryEntities.mockClear();
      await request(started.server)
        .post(`/api/ai-chat/sessions/${session.body.id}/shares`)
        .set('Authorization', alice)
        .send({ subjectRef: 'user:default/bob' })
        .expect(201);
      expect(queryEntities.mock.calls[0]?.[1]).toEqual(
        expect.objectContaining({
          credentials: expect.objectContaining({
            principal: expect.objectContaining({
              type: 'user',
              userEntityRef: 'user:default/alice',
            }),
          }),
        }),
      );

      await request(started.server)
        .get('/api/ai-chat/share-recipients')
        .query({ q: 'a'.repeat(201) })
        .set('Authorization', alice)
        .expect(400);
    } finally {
      await started.stop();
    }
  });

  it('refuses a group the filter excludes, from search and from create', async () => {
    const started = await start({
      recipients: [
        { kind: 'User' },
        { kind: 'Group', filter: { 'spec.type': { $in: ['team'] } } },
        { kind: 'System' },
      ],
      entities: [
        user('bob', { displayName: 'Bob' }),
        group('team', 'team'),
        group('department', 'department'),
        {
          apiVersion: 'backstage.io/v1alpha1',
          kind: 'System',
          metadata: { name: 'billing', namespace: 'default', title: 'Billing' },
          spec: {},
          relations: [
            { type: 'ownedBy', targetRef: 'group:default/department' },
          ],
        },
      ],
    });
    try {
      const hidden = await request(started.server)
        .get('/api/ai-chat/share-recipients')
        .query({ q: 'department' })
        .set('Authorization', alice)
        .expect(200);
      expect(hidden.body.items).toEqual([]);

      const session = await request(started.server)
        .post('/api/ai-chat/sessions')
        .set('Authorization', alice)
        .expect(201);
      const base = `/api/ai-chat/sessions/${session.body.id}`;
      const refused = await request(started.server)
        .post(`${base}/shares`)
        .set('Authorization', alice)
        .send({ subjectRef: 'group:default/department' })
        .expect(400);
      expect(refused.body.error.name).toBe('InvalidShare');
      expect(refused.body.error.message).toBe(NOT_ALLOWED);

      const created = await request(started.server)
        .post(`${base}/shares`)
        .set('Authorization', alice)
        .send({ subjectRef: 'group:default/team' })
        .expect(201);
      expect(created.body.subjectRef).toBe('group:default/team');

      const via = await request(started.server)
        .get('/api/ai-chat/share-recipients')
        .query({ q: 'billing' })
        .set('Authorization', alice)
        .expect(200);
      expect(via.body.items).toEqual([
        {
          subjectRef: 'group:default/department',
          title: 'department',
          kind: 'Group',
          via: {
            entityRef: 'system:default/billing',
            title: 'Billing',
            kind: 'System',
          },
        },
      ]);
      const throughOwner = await request(started.server)
        .post(`${base}/shares`)
        .set('Authorization', alice)
        .send({
          subjectRef: 'group:default/department',
          viaRef: 'system:default/billing',
        })
        .expect(201);
      expect(throughOwner.body.subjectRef).toBe('group:default/department');
      expect(throughOwner.body.viaRef).toBeUndefined();
    } finally {
      await started.stop();
    }
  });

  it('stores the owning group and lets a member read, and rejects a via that does not match', async () => {
    const started = await start({
      recipients: [{ kind: 'User' }, { kind: 'Group' }, { kind: 'System' }],
      groups: { 'user:default/bob': ['group:default/team-a'] },
      entities: [
        user('bob', { displayName: 'Bob' }),
        {
          apiVersion: 'backstage.io/v1alpha1',
          kind: 'Group',
          metadata: { name: 'Team-A', namespace: 'default', title: 'Team A' },
          spec: { type: 'team', children: [] },
        },
        {
          apiVersion: 'backstage.io/v1alpha1',
          kind: 'System',
          metadata: {
            name: 'payments',
            namespace: 'default',
            title: 'Payments',
          },
          spec: {},
          relations: [
            { type: 'ownedBy', targetRef: 'group:default/Team-A' },
            { type: 'ownedBy', targetRef: 'group:default/gone' },
          ],
        },
      ],
    });
    try {
      const found = await request(started.server)
        .get('/api/ai-chat/share-recipients')
        .query({ q: 'payments' })
        .set('Authorization', alice)
        .expect(200);
      expect(found.body.items).toEqual([
        {
          subjectRef: 'group:default/team-a',
          title: 'Team A',
          kind: 'Group',
          via: {
            entityRef: 'system:default/payments',
            title: 'Payments',
            kind: 'System',
          },
        },
      ]);

      const session = await request(started.server)
        .post('/api/ai-chat/sessions')
        .set('Authorization', alice)
        .expect(201);
      const base = `/api/ai-chat/sessions/${session.body.id}`;
      const created = await request(started.server)
        .post(`${base}/shares`)
        .set('Authorization', alice)
        .send({
          subjectRef: 'group:default/Team-A',
          viaRef: 'system:default/payments',
        })
        .expect(201);
      expect(created.body.subjectRef).toBe('group:default/team-a');
      expect(created.body.viaRef).toBeUndefined();

      const shares = await request(started.server)
        .get(`${base}/shares`)
        .set('Authorization', alice)
        .expect(200);
      expect(shares.body.items).toEqual([
        expect.objectContaining({
          audience: 'subject',
          subjectRef: 'group:default/team-a',
        }),
      ]);
      expect(JSON.stringify(shares.body)).not.toContain('viaRef');
      expect(JSON.stringify(shares.body)).not.toContain('system:');

      await request(started.server)
        .get(base)
        .set('Authorization', bob)
        .expect(200);

      const unrelated = await request(started.server)
        .post(`${base}/shares`)
        .set('Authorization', alice)
        .send({
          subjectRef: 'group:default/team-a',
          viaRef: 'system:default/other',
        })
        .expect(400);
      expect(unrelated.body.error.name).toBe('InvalidShare');
      expect(unrelated.body.error.message).toBe(NOT_ALLOWED);

      const missingOwner = await request(started.server)
        .post(`${base}/shares`)
        .set('Authorization', alice)
        .send({
          subjectRef: 'group:default/gone',
          viaRef: 'system:default/payments',
        })
        .expect(400);
      expect(missingOwner.body.error.message).toBe(NOT_ALLOWED);

      const signedIn = await request(started.server)
        .post(`${base}/shares`)
        .set('Authorization', alice)
        .send({
          audience: 'signed-in',
          viaRef: 'system:default/payments',
        })
        .expect(400);
      expect(signedIn.body.error.name).toBe('InputError');
    } finally {
      await started.stop();
    }
  });

  it('reports truncated when more than 20 entities match', async () => {
    const entities = Array.from({ length: 21 }, (_, index) =>
      user(`user-${String(index + 1).padStart(2, '0')}`, {
        displayName: `Person ${index + 1}`,
      }),
    );
    const started = await start({ entities });
    try {
      const page = await request(started.server)
        .get('/api/ai-chat/share-recipients')
        .set('Authorization', alice)
        .expect(200);
      expect(page.body.items).toHaveLength(20);
      expect(page.body.truncated).toBe(true);
    } finally {
      await started.stop();
    }
  });

  it('fails a named share when the catalog fails and still creates a signed-in share', async () => {
    const catalog = catalogServiceMock.mock({
      queryEntities: jest.fn(async () => {
        throw new Error('catalog down');
      }),
      getEntitiesByRefs: jest.fn(async () => {
        throw new Error('catalog down');
      }),
    });
    const started = await start({ catalog });
    try {
      const session = await request(started.server)
        .post('/api/ai-chat/sessions')
        .set('Authorization', alice)
        .expect(201);
      const base = `/api/ai-chat/sessions/${session.body.id}`;
      const named = await request(started.server)
        .post(`${base}/shares`)
        .set('Authorization', alice)
        .send({ subjectRef: 'user:default/bob' });
      expect(named.status).toBeGreaterThanOrEqual(400);
      expect(catalog.queryEntities).toHaveBeenCalled();

      catalog.queryEntities.mockClear();
      catalog.getEntitiesByRefs.mockClear();
      const signedIn = await request(started.server)
        .post(`${base}/shares`)
        .set('Authorization', alice)
        .send({ audience: 'signed-in' })
        .expect(201);
      expect(signedIn.body.audience).toBe('signed-in');
      expect(catalog.queryEntities).not.toHaveBeenCalled();
      expect(catalog.getEntitiesByRefs).not.toHaveBeenCalled();

      const shares = await request(started.server)
        .get(`${base}/shares`)
        .set('Authorization', alice)
        .expect(200);
      expect(shares.body.items).toEqual([
        expect.objectContaining({ audience: 'signed-in' }),
      ]);
    } finally {
      await started.stop();
    }
  });

  it.each([
    ['an empty list', [], /aiChat\.sharing\.recipients must not be empty/],
    [
      'a repeated kind',
      [{ kind: 'User' }, { kind: 'user' }],
      /lists the kind user more than once/,
    ],
    [
      'a filter that is not a predicate',
      [{ kind: 'Group', filter: { $all: 'nope' } }],
      /not a valid filter predicate/,
    ],
  ] as const)(
    'does not start when recipients are %s',
    async (_name, recipients, message) => {
      const actions = new FakeActions([]);
      await expect(
        startTestBackend({
          features: [
            aiChatPlugin,
            mockServices.rootConfig.factory({
              data: {
                aiChat: {
                  llm: { baseUrl: 'http://127.0.0.1:9', model: 'test-model' },
                  sharing: { recipients: recipients as never },
                },
              },
            }),
            mockServices.database.factory({ knex: await createDb() }),
            createServiceFactory({
              service: actionsServiceRef,
              deps: {},
              factory: () => actions,
            }),
          ],
        }),
      ).rejects.toThrow(message);
    },
  );
});
