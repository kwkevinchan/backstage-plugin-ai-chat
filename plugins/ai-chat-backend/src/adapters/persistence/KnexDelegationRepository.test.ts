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
import { DelegationAlreadyActive } from '../../domain';
import { KnexAttachmentStore } from './KnexAttachmentStore';
import { KnexDelegationRepository } from './KnexDelegationRepository';
import { KnexSessionRepository } from './KnexSessionRepository';
import { rollbackPast } from './migrationTestUtils';

describe('KnexDelegationRepository and delegations migration', () => {
  const migrationConfig = {
    directory: resolvePackagePath(
      '@kwkevinchan/backstage-plugin-ai-chat-backend',
      'migrations',
    ),
  };
  const NOW = new Date('2026-06-01T00:00:00.000Z');
  const clock = { now: () => NOW };

  it('migrates up/down, locks and re-reads rotated ciphertexts, counts active siblings, and clears credentials on revoke', async () => {
    const db = await createDb();
    try {
      await db.migrate.latest(migrationConfig);
      expect(await db.schema.hasTable('delegation_chains')).toBe(true);
      expect(await db.schema.hasTable('delegations')).toBe(true);
      expect(await db.schema.hasTable('delegation_pending_actions')).toBe(true);

      let seq = 0;
      const ids = { next: () => `id-${++seq}` };
      const logger = {
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      };
      const sessions = new KnexSessionRepository(
        db,
        clock,
        ids,
        logger,
        new KnexAttachmentStore(db, clock, ids),
      );
      const repo = new KnexDelegationRepository(db);

      const session = await sessions.create({
        ownerRef: 'user:default/alice',
        agentId: 'default',
        title: 'Delegated work',
      });

      const t0 = '2026-06-01T00:00:00.000Z';
      const tDue = '2026-06-01T00:15:00.000Z';
      const tExp = '2026-06-01T02:00:00.000Z';

      await repo.createChainWithRootDelegation({
        chain: {
          id: 'chain-1',
          rootSessionId: session.id,
          ownerRef: session.ownerRef,
          status: 'active',
          useCase: 'subagent',
          approvalMode: 'manual',
          maxTotalTokens: 100_000,
          maxToolCalls: 40,
          maxSteps: 10,
          maxWallClockSeconds: 7200,
          circuitBreakerLimit: 3,
          expiresAt: tExp,
          startedAt: t0,
          createdAt: t0,
        },
        delegation: {
          id: 'del-root-1',
          chainId: 'chain-1',
          rootSessionId: session.id,
          ownerRef: session.ownerRef,
          depth: 0,
          status: 'active',
          planJson: '{"steps":[]}',
          planHash: 'hash-1',
          exchangeClientId: 'ai-chat-delegation',
          keycloakSid: 'sid-1',
          encryptedRefreshToken: 'jwe-v1',
          lastRenewedAt: t0,
          nextRenewAt: tDue,
          expiresAt: tExp,
          createdAt: t0,
        },
      });

      await repo.createChildDelegation({
        id: 'del-child-1',
        chainId: 'chain-1',
        parentDelegationId: 'del-root-1',
        rootSessionId: session.id,
        ownerRef: session.ownerRef,
        depth: 1,
        status: 'active',
        planJson: '{"steps":[]}',
        planHash: 'hash-2',
        exchangeClientId: 'ai-chat-delegation',
        keycloakSid: 'sid-1',
        encryptedRefreshToken: 'jwe-child-v1',
        lastRenewedAt: t0,
        nextRenewAt: tDue,
        expiresAt: tExp,
        createdAt: t0,
      });

      // Second independent chain sharing the same SSO sid + exchange client.
      await repo.createChainWithRootDelegation({
        chain: {
          id: 'chain-2',
          rootSessionId: session.id,
          ownerRef: session.ownerRef,
          status: 'queued',
          useCase: 'subagent',
          approvalMode: 'manual',
          maxTotalTokens: 100_000,
          maxToolCalls: 40,
          maxSteps: 10,
          maxWallClockSeconds: 7200,
          circuitBreakerLimit: 3,
          expiresAt: tExp,
          createdAt: t0,
        },
        delegation: {
          id: 'del-root-2',
          chainId: 'chain-2',
          rootSessionId: session.id,
          ownerRef: session.ownerRef,
          depth: 0,
          status: 'queued',
          planJson: '{"steps":[]}',
          planHash: 'hash-3',
          exchangeClientId: 'ai-chat-delegation',
          keycloakSid: 'sid-1',
          encryptedRefreshToken: 'cipher-2',
          lastRenewedAt: t0,
          nextRenewAt: tDue,
          expiresAt: tExp,
          createdAt: t0,
        },
      });

      // listDueForRenewal returns queued/active delegations due at tDue.
      const due = await repo.listDueForRenewal({ now: tDue, limit: 10 });
      expect(due.map(d => d.id).sort()).toEqual([
        'del-child-1',
        'del-root-1',
        'del-root-2',
      ]);

      // withLockedDelegation updates encrypted token and subsequent lock sees latest ciphertext.
      const tNext = '2026-06-01T00:30:00.000Z';
      await repo.withLockedDelegation('del-root-1', async handle => {
        expect(handle.delegation.encryptedRefreshToken).toBe('jwe-v1');
        await handle.updateRenewed({
          encryptedRefreshToken: 'jwe-v2-rotated',
          lastRenewedAt: tDue,
          nextRenewAt: tNext,
          updatedAt: tDue,
        });
      });
      await repo.withLockedDelegation('del-root-1', async handle => {
        expect(handle.delegation.encryptedRefreshToken).toBe('jwe-v2-rotated');
        expect(handle.delegation.nextRenewAt).toBe(tNext);
      });

      // Pending action on chain-1 is cancelled when chain-1 is invalidated.
      await db('delegation_pending_actions').insert({
        id: 'act-1',
        chain_id: 'chain-1',
        delegation_id: 'del-child-1',
        root_session_id: session.id,
        source_session_id: session.id,
        source_run_id: 'run-1',
        call_id: 'call-1',
        owner_ref: session.ownerRef,
        tool_id: 'demo:write',
        input_json: '{}',
        schema_hash: 'sh-1',
        reason: 'out_of_plan',
        status: 'pending',
        expires_at: tExp,
        created_at: t0,
        updated_at: t0,
      });

      // Invalidating chain-1 clears ciphertexts of both root and child, cancels pending action,
      // and countOtherActiveForClient still sees chain-2 as active.
      const invalidated = await repo.invalidateChain({
        chainId: 'chain-1',
        status: 'cancelled',
        endReason: 'user_stopped',
        endedAt: tDue,
      });
      expect(invalidated.delegationIds.sort()).toEqual([
        'del-child-1',
        'del-root-1',
      ]);
      expect(invalidated.clearedCredentials).toHaveLength(2);
      expect(
        (await repo.getDelegation('del-root-1'))?.encryptedRefreshToken,
      ).toBeUndefined();
      expect(
        (await repo.getDelegation('del-child-1'))?.encryptedRefreshToken,
      ).toBeUndefined();
      const pendingRow = await db('delegation_pending_actions')
        .where('id', 'act-1')
        .first();
      expect(pendingRow.status).toBe('cancelled');

      const otherActiveAfterChain1 = await repo.countOtherActiveForClient({
        ownerRef: session.ownerRef,
        keycloakSid: 'sid-1',
        exchangeClientId: 'ai-chat-delegation',
        excludeDelegationIds: invalidated.delegationIds,
      });
      expect(otherActiveAfterChain1).toBe(1);

      // Revoking chain-2 leaves zero active delegations for that (owner, sid, client).
      const revoked2 = await repo.revokeDelegationTree({
        delegationId: 'del-root-2',
        status: 'cancelled',
        endReason: 'user_stopped',
        endedAt: tDue,
      });
      expect(revoked2.revokedIds).toEqual(['del-root-2']);
      const otherActiveAfterChain2 = await repo.countOtherActiveForClient({
        ownerRef: session.ownerRef,
        keycloakSid: 'sid-1',
        exchangeClientId: 'ai-chat-delegation',
        excludeDelegationIds: revoked2.revokedIds,
      });
      expect(otherActiveAfterChain2).toBe(0);

      // Rollback drops all three tables cleanly.
      await rollbackPast(db, migrationConfig, '20260121000000_delegations.js');
      expect(await db.schema.hasTable('delegation_pending_actions')).toBe(
        false,
      );
      expect(await db.schema.hasTable('delegations')).toBe(false);
      expect(await db.schema.hasTable('delegation_chains')).toBe(false);
    } finally {
      await db.destroy();
    }
  });

  it('cascades delegation drafts, chains, grants, and pending actions on session delete and expired session purge', async () => {
    const db = await createDb();
    try {
      const clientName = String(db.client?.config?.client ?? '');
      if (clientName.includes('sqlite')) {
        await db.raw('PRAGMA foreign_keys = ON');
      }
      await db.migrate.latest(migrationConfig);

      let seq = 0;
      const ids = { next: () => `cascade-${++seq}` };
      const logger = {
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      };
      const sessions = new KnexSessionRepository(
        db,
        clock,
        ids,
        logger,
        new KnexAttachmentStore(db, clock, ids),
      );
      const repo = new KnexDelegationRepository(db);

      const populateSession = async (tag: string, createdAt: string) => {
        const session = await sessions.create({
          ownerRef: 'user:default/alice',
          agentId: 'default',
          title: `Cascade ${tag}`,
        });
        const tExp = '2026-06-01T02:00:00.000Z';
        await repo.createDraft({
          id: `draft-${tag}`,
          rootSessionId: session.id,
          ownerRef: session.ownerRef,
          origin: 'isolated_user_turn_draft',
          planJson: '{"goal":"test"}',
          planHash: `dh-${tag}`,
          expiresAt: tExp,
          createdAt,
        });
        await repo.createChainWithRootDelegation({
          chain: {
            id: `chain-${tag}`,
            rootSessionId: session.id,
            ownerRef: session.ownerRef,
            status: 'active',
            useCase: 'subagent',
            approvalMode: 'manual',
            maxTotalTokens: 10000,
            maxToolCalls: 10,
            maxSteps: 3,
            maxWallClockSeconds: 3600,
            circuitBreakerLimit: 3,
            expiresAt: tExp,
            startedAt: createdAt,
            createdAt,
          },
          delegation: {
            id: `del-root-${tag}`,
            chainId: `chain-${tag}`,
            rootSessionId: session.id,
            ownerRef: session.ownerRef,
            depth: 0,
            status: 'active',
            planJson: '{"goal":"test"}',
            planHash: `ph-${tag}`,
            exchangeClientId: 'ai-chat-delegation',
            encryptedRefreshToken: 'jwe-tok',
            lastRenewedAt: createdAt,
            nextRenewAt: '2026-06-01T00:10:00.000Z',
            expiresAt: tExp,
            createdAt,
          },
        });
        await repo.createChildDelegation({
          id: `del-child-${tag}`,
          chainId: `chain-${tag}`,
          parentDelegationId: `del-root-${tag}`,
          rootSessionId: session.id,
          ownerRef: session.ownerRef,
          depth: 1,
          status: 'active',
          planJson: '{"goal":"sub"}',
          planHash: `ph-sub-${tag}`,
          exchangeClientId: 'ai-chat-delegation',
          encryptedRefreshToken: 'jwe-sub',
          lastRenewedAt: createdAt,
          nextRenewAt: '2026-06-01T00:10:00.000Z',
          expiresAt: tExp,
          createdAt,
        });
        await repo.createPendingAction({
          id: `act-${tag}`,
          chainId: `chain-${tag}`,
          delegationId: `del-child-${tag}`,
          rootSessionId: session.id,
          sourceSessionId: session.id,
          sourceRunId: `run-${tag}`,
          callId: `call-${tag}`,
          ownerRef: session.ownerRef,
          toolId: 'demo:write',
          inputJson: '{}',
          schemaHash: 'sh-1',
          reason: 'out_of_plan',
          expiresAt: tExp,
          createdAt,
        });
        return session;
      };

      // 1. Manual session delete is refused while a delegation is active, then cascades once ended.
      const manual = await populateSession(
        'manual',
        '2026-06-01T00:00:00.000Z',
      );
      await expect(sessions.delete(manual.id)).rejects.toThrow(
        DelegationAlreadyActive,
      );
      expect(await repo.getChain('chain-manual')).toBeDefined();
      expect(await repo.getDelegation('del-root-manual')).toBeDefined();

      await repo.invalidateChain({
        chainId: 'chain-manual',
        status: 'cancelled',
        endReason: 'user_stopped',
        endedAt: '2026-06-01T00:05:00.000Z',
      });
      await sessions.delete(manual.id);
      expect(await repo.getDraft('draft-manual')).toBeUndefined();
      expect(await repo.getChain('chain-manual')).toBeUndefined();
      expect(await repo.getDelegation('del-root-manual')).toBeUndefined();
      expect(await repo.getDelegation('del-child-manual')).toBeUndefined();
      expect(await repo.getPendingAction('act-manual')).toBeUndefined();

      // 2. Expired session purge skips sessions with active delegations, then exports and cascades once ended.
      const expired = await populateSession(
        'expired',
        '2026-06-01T00:00:00.000Z',
      );
      const exportedIds: string[] = [];
      const skippedCount = await sessions.purgeExpired(
        new Date('2026-06-02T00:00:00.000Z'),
        async payload => {
          exportedIds.push(payload.session.id);
          return `expired/${payload.session.id}.json`;
        },
      );
      expect(skippedCount).toBe(0);
      expect(exportedIds).toEqual([]);
      expect(await repo.getChain('chain-expired')).toBeDefined();

      await repo.invalidateChain({
        chainId: 'chain-expired',
        status: 'expired',
        endReason: 'grant_expired',
        endedAt: '2026-06-01T02:00:00.000Z',
      });
      const purged = await sessions.purgeExpired(
        new Date('2026-06-02T00:00:00.000Z'),
        async payload => {
          exportedIds.push(payload.session.id);
          return `expired/${payload.session.id}.json`;
        },
      );
      expect(purged).toBe(1);
      expect(exportedIds).toEqual([expired.id]);
      expect(await repo.getDraft('draft-expired')).toBeUndefined();
      expect(await repo.getChain('chain-expired')).toBeUndefined();
      expect(await repo.getDelegation('del-root-expired')).toBeUndefined();
      expect(await repo.getDelegation('del-child-expired')).toBeUndefined();
      expect(await repo.getPendingAction('act-expired')).toBeUndefined();
    } finally {
      await db.destroy();
    }
  });

  it('preserves existing delegation rows when upgrading through 20260123000000_delegation_fk_cascades.js', async () => {
    const db = await createDb();
    try {
      const clientName = String(db.client?.config?.client ?? '');
      if (clientName.includes('sqlite')) {
        await db.raw('PRAGMA foreign_keys = ON');
      }
      // Migrate up to 20260122000000_delegation_plans.js (just before the FK cascade rebuild).
      await db.migrate.latest(migrationConfig);
      await rollbackPast(
        db,
        migrationConfig,
        '20260123000000_delegation_fk_cascades.js',
      );

      let seq = 0;
      const ids = { next: () => `upgrade-${++seq}` };
      const logger = {
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      };
      const sessions = new KnexSessionRepository(
        db,
        clock,
        ids,
        logger,
        new KnexAttachmentStore(db, clock, ids),
      );
      const repo = new KnexDelegationRepository(db);
      const t0 = '2026-06-01T00:00:00.000Z';
      const session = {
        id: 'upgrade-1',
        ownerRef: 'user:default/alice',
      };
      await db('sessions').insert({
        id: session.id,
        owner_ref: session.ownerRef,
        agent_id: 'default',
        title: 'Pre-upgrade session',
        enabled_toolsets: '[]',
        pinned: false,
        auto_approve_tasks: false,
        auto_approve_delegation: false,
        created_at: t0,
        updated_at: t0,
      });
      const tExp = '2026-06-01T02:00:00.000Z';
      await repo.createChainWithRootDelegation({
        chain: {
          id: 'chain-pre',
          rootSessionId: session.id,
          ownerRef: session.ownerRef,
          status: 'completed',
          useCase: 'subagent',
          approvalMode: 'manual',
          maxTotalTokens: 10000,
          maxToolCalls: 10,
          maxSteps: 3,
          maxWallClockSeconds: 3600,
          circuitBreakerLimit: 3,
          expiresAt: tExp,
          startedAt: t0,
          createdAt: t0,
        },
        delegation: {
          id: 'del-pre-root',
          chainId: 'chain-pre',
          rootSessionId: session.id,
          ownerRef: session.ownerRef,
          depth: 0,
          status: 'completed',
          planJson: '{"goal":"pre"}',
          planHash: 'hash-pre',
          exchangeClientId: 'ai-chat-delegation',
          encryptedRefreshToken: 'jwe-pre',
          lastRenewedAt: t0,
          nextRenewAt: t0,
          expiresAt: tExp,
          createdAt: t0,
        },
      });
      await repo.createPendingAction({
        id: 'act-pre',
        chainId: 'chain-pre',
        delegationId: 'del-pre-root',
        rootSessionId: session.id,
        sourceSessionId: session.id,
        sourceRunId: 'run-pre',
        callId: 'call-pre',
        ownerRef: session.ownerRef,
        toolId: 'demo:write',
        inputJson: '{"k":"v"}',
        schemaHash: 'sh-pre',
        reason: 'out_of_plan',
        expiresAt: tExp,
        createdAt: t0,
      });

      // Now upgrade through 20260123000000_delegation_fk_cascades.js with existing rows in place.
      await db.migrate.latest(migrationConfig);

      expect((await repo.getChain('chain-pre'))?.status).toBe('completed');
      expect((await repo.getDelegation('del-pre-root'))?.planHash).toBe(
        'hash-pre',
      );
      expect((await repo.getPendingAction('act-pre'))?.toolId).toBe(
        'demo:write',
      );

      // Deleting the session cascades all preserved rows cleanly with FKs enabled.
      await sessions.delete(session.id);
      expect(await repo.getChain('chain-pre')).toBeUndefined();
      expect(await repo.getDelegation('del-pre-root')).toBeUndefined();
      expect(await repo.getPendingAction('act-pre')).toBeUndefined();
    } finally {
      await db.destroy();
    }
  });
});
