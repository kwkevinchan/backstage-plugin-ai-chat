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
          encryptedRefreshToken: 'jwe-chain2-v1',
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
});
