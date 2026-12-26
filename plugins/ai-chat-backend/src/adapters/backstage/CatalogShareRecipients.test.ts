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

import { mockCredentials } from '@backstage/backend-test-utils';
import { catalogServiceMock } from '@backstage/plugin-catalog-node/testUtils';
import {
  DEFAULT_SHARE_RECIPIENTS,
  type ShareRecipientEntry,
} from '../../config/sharing';
import type { Principal } from '../../domain';
import { CatalogShareRecipients } from './CatalogShareRecipients';

const alice = principal('user:default/alice');

function principal(ref: string): Principal {
  return {
    userRef: ref,
    ownershipRefs: [ref],
    credentials: mockCredentials.user(ref),
  };
}

function user(
  name: string,
  profile?: { displayName?: string; email?: string },
  title?: string,
) {
  return {
    apiVersion: 'backstage.io/v1alpha1' as const,
    kind: 'User',
    metadata: {
      name,
      namespace: 'default',
      ...(title !== undefined && { title }),
    },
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

const TEAM_FILTER: ShareRecipientEntry[] = [
  { kind: 'User' },
  { kind: 'Group', filter: { 'spec.type': { $in: ['team'] } } },
  { kind: 'System' },
];

describe('CatalogShareRecipients', () => {
  it('searches only User and Group, matches part of a display name, and leaves the caller out', async () => {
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
        group('team', 'team', 'Platform'),
        {
          apiVersion: 'backstage.io/v1alpha1',
          kind: 'System',
          metadata: {
            name: 'payments',
            namespace: 'default',
            title: 'Payments',
          },
          spec: { owner: 'group:default/team' },
          relations: [
            { type: 'ownedBy', targetRef: 'group:default/team' },
            { type: 'ownedBy', targetRef: 'group:default/missing' },
            { type: 'ownedBy', targetRef: 'component:default/shop' },
          ],
        },
        {
          apiVersion: 'backstage.io/v1alpha1',
          kind: 'Component',
          metadata: { name: 'shop', namespace: 'default', title: 'Shop' },
          spec: { type: 'service' },
        },
      ],
    });
    const queryEntities = jest.spyOn(catalog, 'queryEntities');
    const recipients = new CatalogShareRecipients(
      catalog,
      DEFAULT_SHARE_RECIPIENTS,
    );

    const byName = await recipients.search({
      principal: alice,
      query: 'obert',
    });
    expect(byName).toEqual({
      truncated: false,
      items: [
        {
          subjectRef: 'user:default/bob',
          title: 'Robert Builder',
          kind: 'User',
        },
      ],
    });
    expect(JSON.stringify(byName)).not.toContain('secret-bob@example.com');
    const textRequest = queryEntities.mock.calls.at(-1)?.[0];
    expect(textRequest).toEqual(
      expect.objectContaining({
        fullTextFilter: {
          term: 'obert',
          fields: [
            'metadata.name',
            'metadata.title',
            'spec.profile.displayName',
            'spec.profile.email',
          ],
        },
        limit: 20,
        totalItems: 'exclude',
        orderFields: { field: 'metadata.name', order: 'asc' },
      }),
    );
    expect(queryEntities.mock.calls.at(-1)?.[1]).toEqual({
      credentials: alice.credentials,
    });

    const byEmail = await recipients.search({
      principal: alice,
      query: 'secret-bob@example.com',
    });
    expect(byEmail.items.map(item => item.subjectRef)).toEqual([
      'user:default/bob',
    ]);
    expect(JSON.stringify(byEmail)).not.toContain('secret-bob@example.com');

    queryEntities.mockClear();
    const listed = await recipients.search({ principal: alice, query: '   ' });
    expect(listed.truncated).toBe(false);
    expect(listed.items).toEqual([
      {
        subjectRef: 'user:default/bob',
        title: 'Robert Builder',
        kind: 'User',
      },
      {
        subjectRef: 'group:default/team',
        title: 'Platform',
        kind: 'Group',
      },
    ]);
    const sent = queryEntities.mock.calls[0]?.[0];
    expect(sent).not.toHaveProperty('fullTextFilter');
    if (!sent || !('query' in sent) || sent.query === undefined) {
      throw new Error('expected an initial catalog query');
    }
    const query = sent.query as {
      $any: { $all: { kind?: string }[] }[];
    };
    expect(query.$any.map(part => part.$all[0]?.kind)).toEqual([
      'User',
      'Group',
    ]);
  });

  it('applies a group filter and does not apply it again when the subject is an owner', async () => {
    const catalog = catalogServiceMock({
      entities: [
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
    const recipients = new CatalogShareRecipients(catalog, TEAM_FILTER);
    const found = await recipients.search({
      principal: alice,
      query: 'department',
    });
    expect(found.items.map(item => item.subjectRef)).toEqual([]);
    expect(
      await recipients.allows({
        principal: alice,
        subjectRef: 'group:default/department',
      }),
    ).toBe(false);
    expect(
      await recipients.allows({
        principal: alice,
        subjectRef: 'group:default/team',
      }),
    ).toBe(true);

    const via = await recipients.search({ principal: alice, query: 'billing' });
    expect(via.items).toEqual([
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
    expect(
      await recipients.allows({
        principal: alice,
        subjectRef: 'group:default/department',
        viaRef: 'system:default/billing',
      }),
    ).toBe(true);
    expect(
      await recipients.allows({
        principal: alice,
        subjectRef: 'group:default/team',
        viaRef: 'system:default/billing',
      }),
    ).toBe(false);
  });

  it('lists each existing owner, keeps the lower-case ref, and drops a missing target', async () => {
    const catalog = catalogServiceMock({
      entities: [
        {
          apiVersion: 'backstage.io/v1alpha1',
          kind: 'Group',
          metadata: { name: 'Team-A', namespace: 'default', title: 'Team A' },
          spec: { type: 'team', children: [] },
        },
        group('sre'),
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
            { type: 'ownedBy', targetRef: 'group:default/sre' },
            { type: 'ownedBy', targetRef: 'group:default/gone' },
            { type: 'ownedBy', targetRef: 'group:default/Team-A' },
          ],
        },
        {
          apiVersion: 'backstage.io/v1alpha1',
          kind: 'System',
          metadata: { name: 'ghost', namespace: 'default' },
          spec: {},
          relations: [{ type: 'ownedBy', targetRef: 'group:default/gone' }],
        },
      ],
    });
    const recipients = new CatalogShareRecipients(catalog, [
      { kind: 'System' },
      { kind: 'Group' },
    ]);
    const page = await recipients.search({ principal: alice, query: '' });
    expect(page.items.filter(item => item.via !== undefined)).toEqual([
      {
        subjectRef: 'group:default/sre',
        title: 'sre',
        kind: 'Group',
        via: {
          entityRef: 'system:default/payments',
          title: 'Payments',
          kind: 'System',
        },
      },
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
    expect(
      await recipients.allows({
        principal: alice,
        subjectRef: 'group:default/team-a',
        viaRef: 'system:default/payments',
      }),
    ).toBe(true);
    expect(
      await recipients.allows({
        principal: alice,
        subjectRef: 'group:default/gone',
        viaRef: 'system:default/ghost',
      }),
    ).toBe(false);
  });

  it('sets truncated when the catalog has another page', async () => {
    const entities = Array.from({ length: 21 }, (_, index) =>
      user(`user-${String(index + 1).padStart(2, '0')}`),
    );
    const recipients = new CatalogShareRecipients(
      catalogServiceMock({ entities }),
      DEFAULT_SHARE_RECIPIENTS,
    );
    const page = await recipients.search({ principal: alice, query: '' });
    expect(page.items).toHaveLength(20);
    expect(page.truncated).toBe(true);
    expect(page.items[0]?.subjectRef).toBe('user:default/user-01');
    expect(page.items[19]?.subjectRef).toBe('user:default/user-20');
  });

  it('passes the caller credentials through and fails when the catalog fails', async () => {
    const down = catalogServiceMock.mock({
      queryEntities: jest.fn(async () => {
        throw new Error('catalog down');
      }),
      getEntitiesByRefs: jest.fn(async () => {
        throw new Error('catalog down');
      }),
    });
    const recipients = new CatalogShareRecipients(
      down,
      DEFAULT_SHARE_RECIPIENTS,
    );
    await expect(
      recipients.search({ principal: alice, query: 'bob' }),
    ).rejects.toThrow('catalog down');
    expect(down.queryEntities).toHaveBeenCalledWith(expect.anything(), {
      credentials: alice.credentials,
    });
    await expect(
      recipients.allows({
        principal: alice,
        subjectRef: 'user:default/bob',
      }),
    ).rejects.toThrow('catalog down');
  });
});
