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

import { resolvePackagePath } from '@backstage/backend-plugin-api';
import { createDb } from '../../__testUtils__';
import { ForkSession } from '../../application/share/ForkSession';
import { KnexAttachmentStore } from './KnexAttachmentStore';
import { KnexExternalThreadRepository } from './KnexExternalThreadRepository';
import { KnexItemLog } from './KnexItemLog';
import { KnexSessionRepository } from './KnexSessionRepository';
import { KnexShareRepository } from './KnexShareRepository';
import { rollbackPast } from './__testUtils__/migrationTestUtils';

describe('KnexExternalThreadRepository and external_threads migration', () => {
  const migrationConfig = {
    directory: resolvePackagePath(
      '@kwkevinchan/backstage-plugin-ai-chat-backend',
      'migrations',
    ),
  };
  const NOW = new Date('2026-01-01T00:00:00.000Z');
  const clock = { now: () => NOW };

  it('migrates up and down cleanly, persists/updates pointers, cascades on session delete, and is not copied by ForkSession', async () => {
    const db = await createDb();
    try {
      await db.migrate.latest(migrationConfig);
      expect(await db.schema.hasTable('ai_chat_external_threads')).toBe(true);

      let idSeq = 0;
      const ids = { next: () => `id-${++idSeq}` };
      const logger = {
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      };
      const attachments = new KnexAttachmentStore(db, clock, ids);
      const sessions = new KnexSessionRepository(
        db,
        clock,
        ids,
        logger,
        attachments,
      );
      const items = new KnexItemLog(db, clock);
      const shares = new KnexShareRepository(db, clock, ids);
      const externalThreads = new KnexExternalThreadRepository(db);

      const session = await sessions.create({
        ownerRef: 'user:default/jane',
        agentId: 'ext',
      });

      expect(await externalThreads.get(session.id)).toBeUndefined();

      await externalThreads.upsert({
        sessionId: session.id,
        runtimeId: 'a2a',
        externalConversationId: 'conv-1',
        externalTaskId: 'task-1',
        awaitingInput: true,
        state: { turn: 1 },
        updatedAt: NOW.toISOString(),
      });
      expect(await externalThreads.get(session.id)).toEqual({
        sessionId: session.id,
        runtimeId: 'a2a',
        externalConversationId: 'conv-1',
        externalTaskId: 'task-1',
        awaitingInput: true,
        state: { turn: 1 },
        updatedAt: NOW.toISOString(),
      });

      // Update existing row via upsert.
      await externalThreads.upsert({
        sessionId: session.id,
        runtimeId: 'a2a',
        externalConversationId: 'conv-1',
        externalTaskId: 'task-2',
        awaitingInput: false,
        state: { turn: 2 },
        updatedAt: '2026-01-01T00:01:00.000Z',
      });
      expect(await externalThreads.get(session.id)).toMatchObject({
        externalTaskId: 'task-2',
        awaitingInput: false,
        state: { turn: 2 },
      });

      // ForkSession must NOT copy ai_chat_external_threads.
      const fork = new ForkSession({
        sessions,
        items,
        attachments,
        shares,
        access: {
          canReadSession: async () => true,
          usableToolsets: async () => [],
        } as never,
        agents: {
          defaultAgentId: () => 'default',
          agent: async id => ({ id, systemPrompt: '' }),
          toolsets: async () => [],
          policy: async () => ({}),
        },
        entities: { read: async () => undefined },
        audit: {
          begin: async () => ({
            success: async () => {},
            fail: async () => {},
          }),
        } as never,
        clock,
        ids,
      });
      const forked = await fork.execute({
        principal: {
          userRef: 'user:default/jane',
          ownershipRefs: ['user:default/jane'],
          credentials: {} as never,
        },
        sessionId: session.id,
      });
      expect(await externalThreads.get(forked.id)).toBeUndefined();
      expect(await externalThreads.get(session.id)).toBeDefined();

      // Deleting the source session cascades deletion of the external thread row.
      await db('sessions').where({ id: session.id }).delete();
      expect(await externalThreads.get(session.id)).toBeUndefined();

      // Migration down drops the table cleanly.
      await rollbackPast(
        db,
        migrationConfig,
        '20260114000000_external_threads.js',
      );
      expect(await db.schema.hasTable('ai_chat_external_threads')).toBe(false);
    } finally {
      await db.destroy();
    }
  });
});
