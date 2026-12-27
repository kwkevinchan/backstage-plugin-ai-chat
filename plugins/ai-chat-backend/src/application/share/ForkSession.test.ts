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
  insertStatesOf,
  type Item,
  type ItemBody,
} from '@kwkevinchan/ai-chat-harness';
import type { Principal, Session, Share } from '../../domain';
import type { AuditEvent } from '../ports';
import { ForkSession } from './ForkSession';

const bob: Principal = {
  userRef: 'user:default/bob',
  ownershipRefs: ['user:default/bob'],
  credentials: {} as Principal['credentials'],
};

const sourceSession: Session = {
  id: 's-src',
  ownerRef: 'user:default/bob',
  agentId: 'default',
  title: 'Original',
  enabledToolsets: ['read'],
  pinned: false,
  autoApproveTasks: false,
  createdAt: '2026-11-26T00:00:00.000Z',
  updatedAt: '2026-11-26T00:00:00.000Z',
};

function makeHarness(opts: {
  sourceItems?: Item[];
  seedItems?: (sessionId: string, drafts: ItemBody[]) => Promise<Item[]>;
  deleteSession?: jest.Mock;
  source?: Session;
  shares?: Share[];
  agentError?: Error;
  readableEntities?: ReadonlySet<string>;
}) {
  const auditEvents: Array<AuditEvent & { outcome?: string; reason?: string }> =
    [];
  const createdSessions: Session[] = [];
  const deleteSession = opts.deleteSession ?? jest.fn(async () => {});
  const seedItems = opts.seedItems ?? jest.fn(async () => []);
  const copyAttachments = jest.fn(
    async ({ ids }: { ids: readonly string[] }) =>
      new Map(
        ids.map(id => [
          id,
          {
            id: `copied-${id}`,
            mediaType: 'image/png',
            name: `${id}.png`,
            size: 42,
          },
        ]),
      ),
  );

  const usecase = new ForkSession({
    sessions: {
      get: jest.fn(async () => opts.source ?? sourceSession),
      listByOwner: jest.fn(async () => []),
      create: jest.fn(async input => {
        const created: Session = {
          id: input.id ?? 'generated',
          ownerRef: input.ownerRef,
          agentId: input.agentId,
          title: input.title,
          entityRef: input.entityRef,
          enabledToolsets: [...(input.enabledToolsets ?? [])],
          pinned: false,
          autoApproveTasks: false,
          createdAt: '2026-11-26T00:01:00.000Z',
          updatedAt: '2026-11-26T00:01:00.000Z',
        };
        createdSessions.push(created);
        return created;
      }),
      update: jest.fn(async () => sourceSession),
      delete: deleteSession,
      seedItems,
    } as never,
    items: {
      read: jest.fn(async () => opts.sourceItems ?? []),
      append: jest.fn(),
      latest: jest.fn(),
    } as never,
    attachments: {
      copy: copyAttachments,
    } as never,
    shares: {
      listBySession: jest.fn(async () => opts.shares ?? []),
    } as never,
    access: {
      canReadSession: jest.fn(async () => true),
      usableToolsets: jest.fn(
        async ({ toolsetIds }: { toolsetIds: string[] }) => toolsetIds,
      ),
    } as never,
    agents: {
      default: { id: 'default' },
      find: jest.fn(() => ({ id: 'default' })),
      agent: jest.fn(async (id: string) => {
        if (opts.agentError) throw opts.agentError;
        return { id };
      }),
      defaultAgentId: () => 'default',
      toolsets: jest.fn(() => [{ id: 'read', title: 'Read', default: true }]),
    } as never,
    entities: {
      exists: jest.fn(async () => true),
      read: jest.fn(async (ref: string) =>
        opts.readableEntities === undefined || opts.readableEntities.has(ref)
          ? { kind: 'Component', namespace: 'default', name: ref }
          : undefined,
      ),
    } as never,
    audit: {
      begin: jest.fn(async event => {
        const record: AuditEvent & { outcome?: string; reason?: string } = {
          ...event,
        };
        auditEvents.push(record);
        return {
          success: async () => {
            record.outcome = 'success';
          },
          fail: async (reason: string) => {
            record.outcome = 'fail';
            record.reason = reason;
          },
        };
      }),
    },
    clock: {
      now: () => new Date('2026-11-26T00:01:00.000Z'),
    },
    ids: {
      next: () => 's-fork-pre',
    },
  });

  return {
    usecase,
    auditEvents,
    deleteSession,
    seedItems,
    copyAttachments,
    createdSessions,
  };
}

describe('ForkSession', () => {
  describe('the agent of the copy (6-02)', () => {
    const source: Session = { ...sourceSession, agentId: 'reviewer' };

    it('keeps the agent of the source while the catalog has it', async () => {
      const { usecase, createdSessions } = makeHarness({ source });
      await usecase.execute({ principal: bob, sessionId: source.id });
      expect(createdSessions[0].agentId).toBe('reviewer');
    });

    it('does not hide another failure of the catalog behind the default agent', async () => {
      const { usecase, createdSessions } = makeHarness({
        source,
        agentError: new Error('catalog unreachable'),
      });
      await expect(
        usecase.execute({ principal: bob, sessionId: source.id }),
      ).rejects.toThrow('catalog unreachable');
      expect(createdSessions).toEqual([]);
    });
  });

  it('deletes the created session, fails the audit span with the same id, and rethrows when seedItems fails', async () => {
    const boom = new Error(
      `insert into items values ('{"kind":"user_message","text":"my private question"}') - disk full`,
    );
    const t = '2026-11-26T00:00:00.000Z';
    const { usecase, auditEvents, deleteSession } = makeHarness({
      sourceItems: [
        {
          sessionId: 's-src',
          seq: 1,
          createdAt: t,
          kind: 'user_message',
          text: 'hi',
        },
        {
          sessionId: 's-src',
          seq: 2,
          createdAt: t,
          kind: 'agent_message',
          text: 'hello',
        },
      ],
      seedItems: jest.fn(async () => {
        throw boom;
      }),
    });

    await expect(
      usecase.execute({ principal: bob, sessionId: sourceSession.id }),
    ).rejects.toThrow('disk full');

    expect(deleteSession).toHaveBeenCalledWith('s-fork-pre');
    expect(auditEvents).toEqual([
      expect.objectContaining({
        eventId: 'session-fork',
        sessionId: 's-fork-pre',
        sourceSessionId: 's-src',
        outcome: 'fail',
        reason: 'Error',
      }),
    ]);
    expect(JSON.stringify(auditEvents)).not.toContain('private question');
    expect(JSON.stringify(auditEvents)).not.toContain('insert into');
  });

  it('notes cleanup failure in the audit fail reason when deleting the orphan session also fails', async () => {
    const t = '2026-11-26T00:00:00.000Z';
    const { usecase, auditEvents } = makeHarness({
      sourceItems: [
        {
          sessionId: 's-src',
          seq: 1,
          createdAt: t,
          kind: 'user_message',
          text: 'hi',
        },
      ],
      seedItems: jest.fn(async () => {
        throw new Error('insert failed: my private question');
      }),
      deleteSession: jest.fn(async () => {
        throw new TypeError('db unreachable at 10.0.0.5');
      }),
    });

    await expect(
      usecase.execute({ principal: bob, sessionId: sourceSession.id }),
    ).rejects.toThrow('insert failed');

    expect(auditEvents[0]).toMatchObject({
      eventId: 'session-fork',
      sessionId: 's-fork-pre',
      outcome: 'fail',
    });
    expect(auditEvents[0].reason).toBe('Error; cleanup failed: TypeError');
  });

  it('keeps an unread inserted message unread after remapping readUpToSeq', async () => {
    const t = '2026-11-26T00:00:00.000Z';
    let seeded: ItemBody[] = [];
    const { usecase } = makeHarness({
      sourceItems: [
        {
          sessionId: 's-src',
          seq: 1,
          createdAt: t,
          runId: 'r-1',
          kind: 'user_message',
          text: 'start',
        },
        {
          sessionId: 's-src',
          seq: 2,
          createdAt: t,
          runId: 'r-1',
          kind: 'tool_call',
          callId: 'c1',
          toolId: 'demo:read',
          input: {},
          schemaHash: 'h',
          policy: 'allow',
          readOnly: true,
          step: 0,
          position: 0,
        },
        {
          sessionId: 's-src',
          seq: 3,
          createdAt: t,
          runId: 'r-1',
          kind: 'tool_result',
          callId: 'c1',
          status: 'ok',
          output: {},
        },
        {
          sessionId: 's-src',
          seq: 4,
          createdAt: t,
          runId: 'r-1',
          kind: 'agent_message',
          text: 'done',
          readUpToSeq: 1,
        },
        {
          sessionId: 's-src',
          seq: 5,
          createdAt: t,
          runId: 'r-1',
          kind: 'user_message',
          delivery: 'inserted',
          text: 'too late',
        },
      ],
      seedItems: jest.fn(async (_id: string, bodies: ItemBody[]) => {
        seeded = bodies;
        return [];
      }),
    });

    await usecase.execute({ principal: bob, sessionId: sourceSession.id });

    const forkedItems: Item[] = seeded.map((body, i) => ({
      ...body,
      sessionId: 's-fork-pre',
      seq: i + 1,
      createdAt: t,
    }));
    const states = insertStatesOf(forkedItems);
    const insertedItem = forkedItems.find(
      item => item.kind === 'user_message' && item.delivery === 'inserted',
    );
    expect(insertedItem).toBeDefined();
    expect(states.get(insertedItem!.seq)).toBe('unread');
  });

  describe('upToSeq truncation', () => {
    const t1 = '2026-11-26T00:00:01.000Z';
    const t2 = '2026-11-26T00:00:02.000Z';
    const t3 = '2026-11-26T00:00:03.000Z';
    const t4 = '2026-11-26T00:00:04.000Z';

    const items: Item[] = [
      {
        sessionId: 's-src',
        seq: 1,
        createdAt: t1,
        runId: 'r-1',
        kind: 'user_message',
        text: 'turn 1',
        attachments: [
          { id: 'att-1', mediaType: 'image/png', name: 'a.png', size: 10 },
        ],
      },
      {
        sessionId: 's-src',
        seq: 2,
        createdAt: t2,
        runId: 'r-1',
        kind: 'agent_message',
        text: 'reply 1',
      },
      {
        sessionId: 's-src',
        seq: 3,
        createdAt: t3,
        runId: 'r-2',
        kind: 'user_message',
        text: 'turn 2',
        attachments: [
          { id: 'att-2', mediaType: 'image/png', name: 'b.png', size: 20 },
        ],
      },
      {
        sessionId: 's-src',
        seq: 4,
        createdAt: t4,
        runId: 'r-2',
        kind: 'agent_message',
        text: 'reply 2',
      },
    ];

    it('truncates items to seq <= upToSeq and copies only attachments in scope', async () => {
      let seeded: ItemBody[] = [];
      const { usecase, copyAttachments, auditEvents } = makeHarness({
        sourceItems: items,
        seedItems: jest.fn(async (_id: string, bodies: ItemBody[]) => {
          seeded = bodies;
          return [];
        }),
      });

      await usecase.execute({
        principal: bob,
        sessionId: sourceSession.id,
        upToSeq: 2,
      });

      expect(seeded).toEqual([
        expect.objectContaining({
          kind: 'user_message',
          text: 'turn 1',
          attachments: [expect.objectContaining({ id: 'copied-att-1' })],
        }),
        expect.objectContaining({
          kind: 'agent_message',
          text: 'reply 1',
        }),
      ]);
      expect(copyAttachments).toHaveBeenCalledWith(
        expect.objectContaining({ ids: ['att-1'] }),
      );
      expect(auditEvents[0]).toMatchObject({
        eventId: 'session-fork',
        copiedItems: 2,
        copiedAttachments: 1,
        outcome: 'success',
      });
    });

    it('enforces sharee snapshot scope even when upToSeq is larger than the share boundary', async () => {
      const carol: Principal = {
        userRef: 'user:default/carol',
        ownershipRefs: ['user:default/carol'],
        credentials: {} as Principal['credentials'],
      };
      let seeded: ItemBody[] = [];
      const { usecase, copyAttachments } = makeHarness({
        sourceItems: items,
        shares: [
          {
            id: 'sh-1',
            sessionId: sourceSession.id,
            subjectRef: carol.userRef,
            upToSeq: 2,
            createdBy: bob.userRef,
            createdAt: t2,
          },
        ],
        seedItems: jest.fn(async (_id: string, bodies: ItemBody[]) => {
          seeded = bodies;
          return [];
        }),
      });

      await usecase.execute({
        principal: carol,
        sessionId: sourceSession.id,
        upToSeq: 4,
      });

      expect(seeded.map(b => (b as { text?: string }).text)).toEqual([
        'turn 1',
        'reply 1',
      ]);
      expect(copyAttachments).toHaveBeenCalledWith(
        expect.objectContaining({ ids: ['att-1'] }),
      );
    });
  });

  describe('non-owner fork Catalog permission re-check', () => {
    const carol: Principal = {
      userRef: 'user:default/carol',
      ownershipRefs: ['user:default/carol'],
      credentials: {} as Principal['credentials'],
    };
    const t = '2026-11-26T00:00:01.000Z';

    it('downgrades unreadable entity references and strips unreadable entity pages on non-owner forks while preserving readable ones', async () => {
      let seeded: ItemBody[] = [];
      const { usecase } = makeHarness({
        readableEntities: new Set(['component:default/public-svc']),
        shares: [
          {
            id: 'sh-1',
            sessionId: sourceSession.id,
            subjectRef: carol.userRef,
            upToSeq: 3,
            createdBy: bob.userRef,
            createdAt: t,
          },
        ],
        sourceItems: [
          {
            sessionId: 's-src',
            seq: 1,
            createdAt: t,
            kind: 'user_message',
            text: 'Check both services',
            page: {
              path: '/catalog/default/component/secret-svc',
              entityRef: 'component:default/secret-svc',
              snapshot: 'Secret service page snapshot',
              data: { secret: true },
            },
            references: [
              {
                kind: 'entity',
                entityRef: 'component:default/public-svc',
                readable: true,
                entity: {
                  kind: 'Component',
                  namespace: 'default',
                  name: 'public-svc',
                  description: 'Public service details',
                },
              },
              {
                kind: 'entity',
                entityRef: 'component:default/secret-svc',
                readable: true,
                entity: {
                  kind: 'Component',
                  namespace: 'default',
                  name: 'secret-svc',
                  description: 'Secret service details',
                },
              },
            ],
          },
          {
            sessionId: 's-src',
            seq: 2,
            createdAt: t,
            kind: 'user_message',
            text: 'Check public page',
            page: {
              path: '/catalog/default/component/public-svc',
              entityRef: 'component:default/public-svc',
              snapshot: 'Public service page snapshot',
            },
          },
        ],
        seedItems: jest.fn(async (_id: string, bodies: ItemBody[]) => {
          seeded = bodies;
          return [];
        }),
      });

      await usecase.execute({
        principal: carol,
        sessionId: sourceSession.id,
      });

      expect(seeded).toHaveLength(2);
      const first = seeded[0] as Extract<ItemBody, { kind: 'user_message' }>;
      expect(first.page).toBeUndefined();
      expect(first.references).toEqual([
        {
          kind: 'entity',
          entityRef: 'component:default/public-svc',
          readable: true,
          entity: {
            kind: 'Component',
            namespace: 'default',
            name: 'public-svc',
            description: 'Public service details',
          },
        },
        {
          kind: 'entity',
          entityRef: 'component:default/secret-svc',
          readable: false,
        },
      ]);
      expect(JSON.stringify(first)).not.toContain('Secret service details');
      expect(JSON.stringify(first)).not.toContain(
        'Secret service page snapshot',
      );

      const second = seeded[1] as Extract<ItemBody, { kind: 'user_message' }>;
      expect(second.page).toEqual({
        path: '/catalog/default/component/public-svc',
        entityRef: 'component:default/public-svc',
        snapshot: 'Public service page snapshot',
      });
    });

    it('strips owner DOM capture fields from pages without entityRef on non-owner fork, while preserving them on owner self-fork', async () => {
      const nonCatalogPage = {
        path: '/admin/secrets',
        label: 'Admin Console',
        title: 'Internal Admin Console',
        snapshot: '## API Keys\nprod-secret-token-123',
        alerts: ['Root key rotation overdue'],
        dialogs: ['Confirm secret export'],
        data: { internalFlag: true },
        actions: ['admin:rotate-key'],
        params: { tab: 'keys' },
      };
      const sourceItems = [
        {
          sessionId: 's-src',
          seq: 1,
          createdAt: t,
          kind: 'user_message' as const,
          text: 'Help with this settings screen',
          page: nonCatalogPage,
        },
        {
          sessionId: 's-src',
          seq: 2,
          createdAt: t,
          kind: 'user_message' as const,
          text: 'Also check settings without label',
          page: {
            path: '/settings',
            snapshot: 'Private settings snapshot',
          },
        },
      ];
      const shareList = [
        {
          id: 'sh-1',
          sessionId: sourceSession.id,
          subjectRef: carol.userRef,
          upToSeq: 2,
          createdBy: bob.userRef,
          createdAt: t,
        },
      ];

      let nonOwnerSeeded: ItemBody[] = [];
      const nonOwnerHarness = makeHarness({
        shares: shareList,
        sourceItems,
        seedItems: jest.fn(async (_id: string, bodies: ItemBody[]) => {
          nonOwnerSeeded = bodies;
          return [];
        }),
      });
      await nonOwnerHarness.usecase.execute({
        principal: carol,
        sessionId: sourceSession.id,
      });

      expect(nonOwnerSeeded).toHaveLength(2);
      const nonOwnerFirst = nonOwnerSeeded[0] as Extract<
        ItemBody,
        { kind: 'user_message' }
      >;
      expect(nonOwnerFirst.page).toEqual({
        path: '/admin/secrets',
        label: 'Admin Console',
      });
      expect(JSON.stringify(nonOwnerFirst)).not.toContain('prod-secret-token');
      expect(JSON.stringify(nonOwnerFirst)).not.toContain('Root key rotation');
      expect(JSON.stringify(nonOwnerFirst)).not.toContain('Confirm secret');
      expect(JSON.stringify(nonOwnerFirst)).not.toContain('internalFlag');

      const nonOwnerSecond = nonOwnerSeeded[1] as Extract<
        ItemBody,
        { kind: 'user_message' }
      >;
      expect(nonOwnerSecond.page).toEqual({ path: '/settings' });
      expect(JSON.stringify(nonOwnerSecond)).not.toContain(
        'Private settings snapshot',
      );

      // Owner self-fork keeps all page fields intact.
      let ownerSeeded: ItemBody[] = [];
      const ownerHarness = makeHarness({
        shares: shareList,
        sourceItems,
        seedItems: jest.fn(async (_id: string, bodies: ItemBody[]) => {
          ownerSeeded = bodies;
          return [];
        }),
      });
      await ownerHarness.usecase.execute({
        principal: bob,
        sessionId: sourceSession.id,
      });

      expect(ownerSeeded).toHaveLength(2);
      const ownerFirst = ownerSeeded[0] as Extract<
        ItemBody,
        { kind: 'user_message' }
      >;
      expect(ownerFirst.page).toEqual(nonCatalogPage);
      const ownerSecond = ownerSeeded[1] as Extract<
        ItemBody,
        { kind: 'user_message' }
      >;
      expect(ownerSecond.page).toEqual({
        path: '/settings',
        snapshot: 'Private settings snapshot',
      });
    });
  });
});
