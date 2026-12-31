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

import type { ActionsRegistryService } from '@backstage/backend-plugin-api/alpha';
import { mockCredentials, mockServices } from '@backstage/backend-test-utils';
import {
  AuthenticationError,
  ConflictError,
  NotAllowedError,
} from '@backstage/errors';
import { callTool, say } from '@kwkevinchan/ai-chat-harness/testing';
import { registerDeliverDelegationResultAction } from '../adapters/backstage/deliverDelegationResultAction';
import { DelegatedApprovalForbidden, type Principal } from '../domain';
import { createWorld, drain, jane, until } from './__testUtils__';
import { createHarness, NOW_ISO, owner } from './__testUtils__/delegation';

describe('Temporal delegation service & action', () => {
  it('marks not-found and closed-without-result workflows terminal so hasActiveDelegation unblocks', async () => {
    const h = await createHarness({
      offlineAuthEnabled: true,
      canAutoApprove: true,
      sessionAutoApprove: true,
    });
    try {
      const first = await h.service.proposePlan({
        sessionId: h.session.id,
        principal: owner,
      });
      const state = new URL(first.authorizationUrl!).searchParams.get('state')!;
      const started = await h.service.completeOfflineAuthCallback({
        state,
        code: 'code-gone',
      });
      const { delegationId, workflowId } = started;
      expect(await h.service.hasActiveDelegation(h.session.id)).toBe(true);

      // Workflow vanished in Temporal.
      h.wf.statuses.delete(workflowId!);
      expect(await h.service.hasActiveDelegation(h.session.id)).toBe(false);
      const goneRec = await h.store.getRecord(delegationId!);
      expect(goneRec?.status).toBe('failed');
      expect(goneRec?.endReason).toBe('workflow_not_found');

      // Workflow closed as completed without finalizing result -> failed.
      await h.db('delegation_records').where({ id: delegationId }).update({
        status: 'running',
        end_reason: null,
      });
      h.wf.statuses.set(workflowId!, {
        delegationId: delegationId!,
        owner: owner.userRef,
        status: 'completed',
        queuedForQuota: false,
        currentStepIndex: 0,
        totalSteps: 1,
        completedSteps: 0,
        failedSteps: 0,
        consecutiveFailures: 0,
        circuitBreakerTripped: false,
        usedTokens: 0,
        toolCalls: 0,
        executionMs: 0,
        planExpiresAt: Date.now() + 600_000,
        appendedMessages: [],
        resultFinalized: false,
      });
      const listed = await h.service.listDelegations({
        sessionId: h.session.id,
        principal: owner,
      });
      expect(listed[0].status).toBe('failed');
      expect(listed[0].endReason).toBe('workflow_closed_without_result');
    } finally {
      await h.db.destroy();
    }
  });

  it('enforces deliver-delegation-result security checks, handles unwrapped & { input } bodies, and delivers idempotently', async () => {
    const h = await createHarness({
      offlineAuthEnabled: true,
      canAutoApprove: true,
      sessionAutoApprove: true,
    });
    try {
      const proposed = await h.service.proposePlan({
        sessionId: h.session.id,
        principal: owner,
      });
      if (proposed.mode !== 'auto_approved' || !proposed.authorizationUrl) {
        throw new Error('expected auto_approved with authorizationUrl');
      }
      const started = await h.service.completeOfflineAuthCallback({
        state: new URL(proposed.authorizationUrl).searchParams.get('state')!,
        code: 'code-deliver-1',
      });
      const delegationId = started.delegationId!;
      const wfId = started.workflowId!;

      let registeredAction:
        | { name: string; action: (ctx: any) => Promise<any> }
        | undefined;
      registerDeliverDelegationResultAction({
        actionsRegistry: {
          register: opts => {
            registeredAction = opts as any;
          },
        } as ActionsRegistryService,
        auth: mockServices.auth(),
        userInfo: mockServices.userInfo(),
        getService: () => h.service,
      });
      expect(registeredAction?.name).toBe('deliver-delegation-result');

      const payload = {
        delegationId,
        owner: owner.userRef,
        conversationId: h.session.id,
        status: 'completed' as const,
        summary: 'Service is healthy with zero errors.',
        usedTokens: 420,
        toolCalls: 3,
      };

      // 1. Non-user principal rejected.
      await expect(
        registeredAction!.action({
          input: payload,
          secrets: undefined,
          credentials: mockCredentials.service(),
          logger: mockServices.logger.mock(),
        }),
      ).rejects.toThrow(AuthenticationError);

      // 2. Mismatched owner rejected.
      await expect(
        registeredAction!.action({
          input: payload,
          secrets: undefined,
          credentials: mockCredentials.user('user:default/bob'),
          logger: mockServices.logger.mock(),
        }),
      ).rejects.toThrow(NotAllowedError);

      // 3. Workflow not finalized yet -> 409 ConflictError.
      await expect(
        registeredAction!.action({
          input: payload,
          secrets: undefined,
          credentials: mockCredentials.user(owner.userRef),
          logger: mockServices.logger.mock(),
        }),
      ).rejects.toThrow(ConflictError);

      // Finalize in Temporal.
      h.wf.statuses.set(wfId, {
        ...h.wf.statuses.get(wfId)!,
        status: 'completed',
        resultFinalized: true,
        usedTokens: 420,
        toolCalls: 3,
        finalResult: {
          delegationId,
          owner: owner.userRef,
          status: 'completed',
          summary: 'Service is healthy with zero errors.',
          usedTokens: 420,
          inputTokens: 400,
          cachedInputTokens: 300,
          toolCalls: 3,
          executionMs: 1200,
          circuitBreakerTripped: false,
          steps: [
            {
              stepId: 'step-1',
              title: 'Inspect catalog',
              kind: 'agent',
              status: 'completed',
              summary: 'OK',
              usedTokens: 420,
              toolCalls: 3,
              durationMs: 1200,
            },
          ],
        },
      });

      // 4. Wrapped `{ input: payload }` succeeds and appends assistant item.
      const firstDeliver = (await registeredAction!.action({
        input: { input: payload },
        secrets: undefined,
        credentials: mockCredentials.user(owner.userRef),
        logger: mockServices.logger.mock(),
      })) as {
        output: {
          delivered: boolean;
          alreadyDelivered: boolean;
          itemSeq?: number;
        };
      };
      expect(firstDeliver.output.delivered).toBe(true);
      expect(firstDeliver.output.alreadyDelivered).toBe(false);
      expect(firstDeliver.output.itemSeq).toBeGreaterThan(1);

      // 5. Re-invoking with unwrapped payload is idempotent (no duplicate item).
      const secondDeliver = (await registeredAction!.action({
        input: payload,
        secrets: undefined,
        credentials: mockCredentials.user(owner.userRef),
        logger: mockServices.logger.mock(),
      })) as {
        output: {
          delivered: boolean;
          alreadyDelivered: boolean;
          itemSeq?: number;
        };
      };
      expect(secondDeliver.output.delivered).toBe(false);
      expect(secondDeliver.output.alreadyDelivered).toBe(true);
      expect(secondDeliver.output.itemSeq).toBe(firstDeliver.output.itemSeq);

      const sessionItems = await h.items.read(h.session.id);
      const reportItems = sessionItems.filter(i => i.kind === 'agent_message');
      expect(reportItems).toHaveLength(1);
      expect(reportItems[0].text).toContain(
        'Service is healthy with zero errors.',
      );
      expect(reportItems[0].text).toContain('cache hit: 75%');
    } finally {
      await h.db.destroy();
    }
  });

  it('reconciles missed finalized reports only on fallback read (not listDelegations) and forwards workflow updates', async () => {
    const h = await createHarness({
      offlineAuthEnabled: true,
      canAutoApprove: true,
      sessionAutoApprove: true,
    });
    try {
      const proposed = await h.service.proposePlan({
        sessionId: h.session.id,
        principal: owner,
      });
      if (proposed.mode !== 'auto_approved' || !proposed.authorizationUrl) {
        throw new Error('expected auto_approved with authorizationUrl');
      }
      const started = await h.service.completeOfflineAuthCallback({
        state: new URL(proposed.authorizationUrl).searchParams.get('state')!,
        code: 'code-reconcile-1',
      });
      const delegationId = started.delegationId!;
      const workflowId = started.workflowId!;

      // Delegated principals cannot approve steps, append messages, or stop delegations.
      const delegated: Principal = { ...owner, delegated: true };
      await expect(
        h.service.approveStep({
          sessionId: h.session.id,
          delegationId,
          stepId: 'step-1',
          decision: 'approve',
          principal: delegated,
        }),
      ).rejects.toThrow(DelegatedApprovalForbidden);
      await expect(
        h.service.appendMessage({
          sessionId: h.session.id,
          delegationId,
          message: 'focus on payments',
          principal: delegated,
        }),
      ).rejects.toThrow(DelegatedApprovalForbidden);
      await expect(
        h.service.stopDelegation({
          sessionId: h.session.id,
          delegationId,
          principal: delegated,
        }),
      ).rejects.toThrow(DelegatedApprovalForbidden);

      // Owner updates forward cleanly.
      const approved = await h.service.approveStep({
        sessionId: h.session.id,
        delegationId,
        stepId: 'step-1',
        decision: 'approve',
        reason: 'looks good',
        principal: owner,
      });
      expect(approved).toEqual({
        accepted: true,
        stepId: 'step-1',
        decision: 'approve',
      });

      const appended = await h.service.appendMessage({
        sessionId: h.session.id,
        delegationId,
        message: 'Also check latency',
        principal: owner,
      });
      expect(appended).toEqual({ accepted: true, totalMessages: 1 });

      // Simulate workflow finalizing while callback was missed.
      h.wf.statuses.set(workflowId, {
        ...h.wf.statuses.get(workflowId)!,
        status: 'completed',
        resultFinalized: true,
        finalResult: {
          delegationId,
          owner: owner.userRef,
          status: 'completed',
          summary: 'Fallback reconciled summary.',
          usedTokens: 120,
          cacheWriteTokens: 40,
          toolCalls: 1,
          executionMs: 500,
          circuitBreakerTripped: false,
          steps: [],
        },
      });

      // listDelegations updates snapshot status without appending the report.
      const listed = await h.service.listDelegations({
        sessionId: h.session.id,
        principal: owner,
      });
      expect(listed[0].status).toBe('completed');
      expect(listed[0].reportDeliveredAt).toBeUndefined();
      expect(
        (await h.items.read(h.session.id)).filter(
          i => i.kind === 'agent_message',
        ),
      ).toHaveLength(0);

      // reconcileFallbackReports (called on GET /sessions/:id) delivers idempotently.
      await h.service.reconcileFallbackReports({
        sessionId: h.session.id,
        ownerRef: owner.userRef,
      });
      await h.service.reconcileFallbackReports({
        sessionId: h.session.id,
        ownerRef: owner.userRef,
      });

      const sessionItems = await h.items.read(h.session.id);
      const reportItems = sessionItems.filter(i => i.kind === 'agent_message');
      expect(reportItems).toHaveLength(1);
      expect(reportItems[0].text).toContain('Fallback reconciled summary.');
      expect(reportItems[0].text).toContain('cache write tokens: 40');
    } finally {
      await h.db.destroy();
    }
  });

  it('preserves circuit breaker state and usage counters on describe-fallback snapshots and leaves records untouched when getStatus throws', async () => {
    const h = await createHarness({
      offlineAuthEnabled: true,
      canAutoApprove: true,
      sessionAutoApprove: true,
    });
    try {
      const proposed = await h.service.proposePlan({
        sessionId: h.session.id,
        principal: owner,
      });
      const state = new URL(proposed.authorizationUrl!).searchParams.get(
        'state',
      )!;
      const started = await h.service.completeOfflineAuthCallback({
        state,
        code: 'code-cb-preserve',
      });
      const delegationId = started.delegationId!;
      const workflowId = started.workflowId!;
      const trippedAtMs = Date.parse(NOW_ISO);

      // Step 1: record live progress with circuitBreakerTripped + non-zero usage.
      h.wf.statuses.set(workflowId, {
        ...h.wf.statuses.get(workflowId)!,
        status: 'running',
        circuitBreakerTripped: true,
        circuitBreakerTrippedAt: trippedAtMs,
        usedTokens: 4200,
        toolCalls: 6,
        executionMs: 12_345,
      });
      const initialList = await h.service.listDelegations({
        sessionId: h.session.id,
        principal: owner,
      });
      expect(initialList[0].circuitBreakerTripped).toBe(true);
      expect(initialList[0].usedTokens).toBe(4200);
      expect(initialList[0].toolCalls).toBe(6);
      expect(initialList[0].executionMs).toBe(12_345);

      // Step 2: both query() and describe() fail (getStatus throws) -> record remains unchanged.
      const originalGetStatus = h.wf.client.getStatus;
      h.wf.client.getStatus = async () => {
        throw new Error('Temporal frontend unavailable');
      };
      const duringOutage = await h.service.listDelegations({
        sessionId: h.session.id,
        principal: owner,
      });
      expect(duringOutage[0].status).toBe('running');
      expect(duringOutage[0].circuitBreakerTripped).toBe(true);
      expect(duringOutage[0].circuitBreakerTrippedAt).toBe(NOW_ISO);
      expect(duringOutage[0].usedTokens).toBe(4200);
      expect(duringOutage[0].toolCalls).toBe(6);
      expect(duringOutage[0].executionMs).toBe(12_345);

      const recAfterOutage = await h.store.getRecord(delegationId);
      expect(recAfterOutage?.status).toBe('running');
      expect(recAfterOutage?.circuitBreakerTripped).toBe(true);
      expect(recAfterOutage?.circuitBreakerTrippedAt).toBe(NOW_ISO);
      expect(recAfterOutage?.usedTokens).toBe(4200);
      expect(recAfterOutage?.toolCalls).toBe(6);
      expect(recAfterOutage?.executionMs).toBe(12_345);

      // Step 3: query() fails while describe() reports closed (synthetic zeroed fallback snapshot).
      h.wf.client.getStatus = originalGetStatus;
      h.wf.statuses.set(workflowId, {
        delegationId,
        owner: owner.userRef,
        status: 'failed',
        queuedForQuota: false,
        currentStepIndex: 0,
        totalSteps: 0,
        completedSteps: 0,
        failedSteps: 0,
        consecutiveFailures: 0,
        circuitBreakerTripped: false,
        usedTokens: 0,
        toolCalls: 0,
        executionMs: 0,
        planExpiresAt: 0,
        appendedMessages: [],
        resultFinalized: false,
      });

      const reconciled = await h.service.listDelegations({
        sessionId: h.session.id,
        principal: owner,
      });
      expect(reconciled[0].status).toBe('failed');
      expect(reconciled[0].circuitBreakerTripped).toBe(true);
      expect(reconciled[0].circuitBreakerTrippedAt).toBe(NOW_ISO);
      expect(reconciled[0].usedTokens).toBe(4200);
      expect(reconciled[0].toolCalls).toBe(6);
      expect(reconciled[0].executionMs).toBe(12_345);

      const recAfterFallback = await h.store.getRecord(delegationId);
      expect(recAfterFallback?.status).toBe('failed');
      expect(recAfterFallback?.circuitBreakerTripped).toBe(true);
      expect(recAfterFallback?.circuitBreakerTrippedAt).toBe(NOW_ISO);
      expect(recAfterFallback?.usedTokens).toBe(4200);
      expect(recAfterFallback?.toolCalls).toBe(6);
      expect(recAfterFallback?.executionMs).toBe(12_345);

      // Condition 5 cooldown must still block auto-approval for this owner.
      const nextProposal = await h.service.proposePlan({
        sessionId: h.session.id,
        principal: owner,
      });
      expect(nextProposal.mode).toBe('awaiting_confirm');
    } finally {
      await h.db.destroy();
    }
  });
});

describe('Delegation report interleaved with foreground run and inserted messages', () => {
  it('does not prematurely complete foreground run or mark pending inserted messages read when background delegation report arrives', async () => {
    const world = await createWorld();
    const supervisors: Array<{ shutdown(ms?: number): Promise<void> }> = [];
    try {
      let releaseTool!: () => void;
      let toolEnteredResolve!: () => void;
      const toolEntered = new Promise<void>(resolve => {
        toolEnteredResolve = resolve;
      });
      const toolGate = new Promise<void>(resolve => {
        releaseTool = resolve;
      });
      const originalInvoke = world.actions.invoke;
      world.actions.invoke = async options => {
        if (options.id === 'demo:read') {
          toolEnteredResolve();
          await toolGate;
          return { output: { things: ['from-foreground-tool'] } };
        }
        return originalInvoke(options);
      };

      const b = world.backend([
        [callTool('c1', 'demo:read', { name: 'orders' })],
        [say('Foreground final answer after reading both.')],
      ]);
      supervisors.push(b.supervisor);

      const session = await world.newSession();
      const handle = await b.useCases.sendMessage.execute({
        principal: jane,
        sessionId: session.id,
        text: 'Inspect orders in foreground',
      });
      const donePromise = drain(handle);

      // Wait until the foreground run is executing its tool call.
      await toolEntered;

      // User inserts a follow-up message while the foreground run is still running.
      const insertedItem = await b.useCases.insertMessage.execute({
        principal: jane,
        sessionId: session.id,
        runId: handle.runId,
        text: 'Also include the error rate',
      });

      // Background delegation finishes and writes an unowned agent_message (runId: undefined).
      await world.sessions.seedItems(session.id, [
        {
          kind: 'agent_message',
          text: 'Background delegation completed: 3 stale PRs found.',
        },
      ]);

      // Before the tool finishes, the inserted message must still be pending (not marked read by the delegation report).
      const midView = await b.useCases.getSession.execute({
        principal: jane,
        sessionId: session.id,
      });
      expect(midView.insertStates.get(insertedItem.seq)).toBe('pending');

      // Release the tool -> foreground run must continue to call the model (NOT complete early).
      releaseTool();
      const events = await donePromise;
      expect(events[events.length - 1]).toMatchObject({
        type: 'run.ended',
        outcome: { status: 'completed' },
      });

      // Second model call must have received BOTH the delegation report and the inserted message.
      expect(b.model.inputs).toHaveLength(2);
      const secondInputJson = JSON.stringify(b.model.inputs[1].messages);
      expect(secondInputJson).toContain(
        'Background delegation completed: 3 stale PRs found.',
      );
      expect(secondInputJson).toContain('Also include the error rate');

      // After foreground completion, the inserted message's insertState transitions to read.
      const finalView = await b.useCases.getSession.execute({
        principal: jane,
        sessionId: session.id,
      });
      expect(finalView.insertStates.get(insertedItem.seq)).toBe('read');
      expect(
        finalView.items.some(
          item =>
            item.kind === 'agent_message' &&
            item.text === 'Foreground final answer after reading both.',
        ),
      ).toBe(true);
    } finally {
      for (const s of supervisors) await s.shutdown(0);
      await world.cleanup();
    }
  });

  it('resumes and calls model after approval decision even when a background delegation report arrived while waiting', async () => {
    const world = await createWorld();
    const supervisors: Array<{ shutdown(ms?: number): Promise<void> }> = [];
    try {
      const b = world.backend([
        [callTool('w1', 'demo:write', { name: 'orders' })],
        [say('Foreground write confirmed and summarized.')],
      ]);
      supervisors.push(b.supervisor);

      const session = await world.newSession();
      const handle = await b.useCases.sendMessage.execute({
        principal: jane,
        sessionId: session.id,
        text: 'Update orders config',
      });
      const waitEvents = await drain(handle);
      expect(waitEvents[waitEvents.length - 1]).toMatchObject({
        type: 'run.ended',
        outcome: { status: 'waiting_approval' },
      });
      const pendingCall = (await world.items.read(session.id)).find(
        item => item.kind === 'tool_call',
      );
      expect(pendingCall).toBeDefined();
      const callId = (pendingCall as { callId: string }).callId;

      // Background delegation writes an unowned agent_message while foreground waits for approval.
      await world.sessions.seedItems(session.id, [
        {
          kind: 'agent_message',
          text: 'Background delegation report during approval wait.',
        },
      ]);

      // Approving the call executes the tool and MUST call the model again rather than completing early.
      const decided = await b.useCases.decideApproval.execute({
        principal: jane,
        sessionId: session.id,
        callId,
        decision: 'allow',
      });
      expect(decided.run).toBeDefined();
      const resumedEvents = await drain(decided.run!);
      expect(resumedEvents[resumedEvents.length - 1]).toMatchObject({
        type: 'run.ended',
        outcome: { status: 'completed' },
      });

      await until(async () => b.model.inputs.length >= 2);
      expect(b.model.inputs).toHaveLength(2);
      expect(JSON.stringify(b.model.inputs[1].messages)).toContain(
        'Background delegation report during approval wait.',
      );
    } finally {
      for (const s of supervisors) await s.shutdown(0);
      await world.cleanup();
    }
  });
});
