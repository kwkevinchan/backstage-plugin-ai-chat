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

import { ConfigReader } from '@backstage/config';
import { mockServices } from '@backstage/backend-test-utils';
import type {
  DelegationWorkflowStartInput,
  DelegationWorkflowStatusSnapshot,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  readTemporalDelegationConfig,
  TemporalDelegationClient,
  type TemporalClientLike,
} from './TemporalDelegationClient';

describe('TemporalDelegationClient', () => {
  it('reads defaults and explicit aiChat.delegation.temporal config', () => {
    expect(readTemporalDelegationConfig(new ConfigReader({}))).toEqual({
      address: 'localhost:7233',
      namespace: 'default',
      taskQueue: 'code-agent',
      workflowType: 'delegationWorkflow',
      tls: false,
    });

    expect(
      readTemporalDelegationConfig(
        new ConfigReader({
          aiChat: {
            delegation: {
              temporal: {
                address: 'temporal:7233',
                namespace: 'prod',
                taskQueue: 'delegations',
                workflowType: 'customDelegation',
                tls: true,
                apiKey: 'secret-token',
              },
            },
          },
        }),
      ),
    ).toEqual({
      address: 'temporal:7233',
      namespace: 'prod',
      taskQueue: 'delegations',
      workflowType: 'customDelegation',
      tls: true,
      apiKey: 'secret-token',
    });
  });

  it('starts workflows, queries status (returning undefined on not found), sends Updates, and closes once', async () => {
    const started: Array<{
      workflowType: string;
      taskQueue: string;
      workflowId: string;
      args: unknown[];
    }> = [];
    const updates: Array<{
      workflowId: string;
      updateName: string;
      args: unknown[];
    }> = [];
    let closed = 0;

    const statusSnapshot: DelegationWorkflowStatusSnapshot = {
      delegationId: 'del-1',
      owner: 'user:default/alice',
      status: 'running',
      queuedForQuota: false,
      currentStepIndex: 0,
      totalSteps: 1,
      completedSteps: 0,
      failedSteps: 0,
      consecutiveFailures: 0,
      circuitBreakerTripped: false,
      usedTokens: 0,
      toolCalls: 0,
      executionMs: 100,
      planExpiresAt: Date.now() + 3600_000,
      appendedMessages: [],
      resultFinalized: false,
    };

    const fakeClient: TemporalClientLike = {
      workflow: {
        async start(workflowType, options) {
          started.push({ workflowType, ...options });
          return {
            workflowId: options.workflowId,
            firstExecutionRunId: 'run-abc',
          };
        },
        getHandle(workflowId) {
          return {
            async query<T>(queryName: string): Promise<T> {
              expect(queryName).toBe('delegationStatus');
              if (workflowId === 'missing-wf') {
                const err = new Error('Workflow not found');
                err.name = 'WorkflowNotFoundError';
                throw err;
              }
              if (workflowId === 'terminated-query-fail') {
                throw new Error('Workflow execution already completed');
              }
              return statusSnapshot as unknown as T;
            },
            async describe() {
              if (workflowId === 'terminated-query-fail') {
                return { status: { name: 'TERMINATED' } };
              }
              if (workflowId === 'closed-active-snapshot') {
                return { status: { name: 'CANCELED' } };
              }
              return { status: { name: 'RUNNING' } };
            },
            async executeUpdate<T>(
              updateName: string,
              options: { args: unknown[] },
            ): Promise<T> {
              updates.push({ workflowId, updateName, args: options.args });
              if (updateName === 'approveStep') {
                return {
                  accepted: true,
                  stepId: 's1',
                  decision: 'approve',
                } as unknown as T;
              }
              if (updateName === 'appendMessage') {
                return { accepted: true, totalMessages: 1 } as unknown as T;
              }
              return { accepted: true } as unknown as T;
            },
          };
        },
      },
    };

    const client = new TemporalDelegationClient({
      config: {
        address: 'temporal:7233',
        namespace: 'default',
        taskQueue: 'code-agent',
        workflowType: 'delegationWorkflow',
        tls: false,
      },
      logger: mockServices.logger.mock(),
      connect: async () => ({
        client: fakeClient,
        close: async () => {
          closed += 1;
        },
      }),
    });

    const input: DelegationWorkflowStartInput = {
      delegationId: 'del-1',
      owner: 'user:default/alice',
      workspaceKey: 'alice',
      brief: { instructions: 'run checks' },
      steps: [
        {
          kind: 'agent',
          id: 's1',
          title: 'Step 1',
          instructions: 'check status',
        },
      ],
      limits: {
        maxSteps: 10,
        maxToolCalls: 40,
        maxTokens: 100_000,
        maxExecutionMs: 7_200_000,
        approvalTimeoutMs: 86_400_000,
        circuitBreakerThreshold: 3,
        denyEntities: [],
      },
      planExpiresAt: Date.now() + 3600_000,
      createdAt: Date.now(),
    };

    const startRes = await client.startDelegation({
      workflowId: 'delegation-del-1',
      input,
    });
    expect(startRes).toEqual({
      workflowId: 'delegation-del-1',
      runId: 'run-abc',
      taskQueue: 'code-agent',
      namespace: 'default',
    });
    expect(started).toHaveLength(1);
    expect(started[0].workflowType).toBe('delegationWorkflow');

    expect(await client.getStatus({ workflowId: 'delegation-del-1' })).toEqual(
      statusSnapshot,
    );
    expect(
      await client.getStatus({ workflowId: 'missing-wf' }),
    ).toBeUndefined();
    expect(
      await client.getStatus({ workflowId: 'terminated-query-fail' }),
    ).toMatchObject({ status: 'failed', resultFinalized: false });
    expect(
      await client.getStatus({ workflowId: 'closed-active-snapshot' }),
    ).toMatchObject({ status: 'cancelled', resultFinalized: false });

    expect(
      await client.approveStep({
        workflowId: 'delegation-del-1',
        stepId: 's1',
        decision: 'approve',
        decidedBy: 'user:default/alice',
        inputHash: 'hash-1',
      }),
    ).toEqual({ accepted: true, stepId: 's1', decision: 'approve' });
    expect(updates.at(-1)?.args[0]).toMatchObject({ inputHash: 'hash-1' });

    expect(
      await client.appendMessage({
        workflowId: 'delegation-del-1',
        message: 'please check staging too',
        from: 'user:default/alice',
      }),
    ).toEqual({ accepted: true, totalMessages: 1 });

    expect(
      await client.stopDelegation({
        workflowId: 'delegation-del-1',
        reason: 'cancelled by user',
        stoppedBy: 'user:default/alice',
      }),
    ).toEqual({ accepted: true });

    expect(updates.map(u => u.updateName)).toEqual([
      'approveStep',
      'appendMessage',
      'stopDelegation',
    ]);

    await client.close();
    await client.close();
    expect(closed).toBe(1);
  });

  describe('a child workflow that waits for approval', () => {
    const running: DelegationWorkflowStatusSnapshot = {
      delegationId: 'del-1',
      owner: 'user:default/alice',
      status: 'running',
      queuedForQuota: false,
      currentStepIndex: 0,
      totalSteps: 1,
      completedSteps: 0,
      failedSteps: 0,
      consecutiveFailures: 0,
      circuitBreakerTripped: false,
      usedTokens: 0,
      toolCalls: 0,
      executionMs: 100,
      planExpiresAt: 0,
      appendedMessages: [],
      resultFinalized: false,
    };

    type Description = Awaited<
      ReturnType<
        NonNullable<
          ReturnType<TemporalClientLike['workflow']['getHandle']>['describe']
        >
      >
    >;

    function setup(
      children: Record<string, Description | Error>,
      snapshot: DelegationWorkflowStatusSnapshot = running,
    ) {
      const described: string[] = [];
      const fakeClient: TemporalClientLike = {
        workflow: {
          async start() {
            throw new Error('not used');
          },
          getHandle(workflowId) {
            return {
              async query<T>(): Promise<T> {
                return snapshot as unknown as T;
              },
              async describe() {
                if (workflowId === 'parent') {
                  return {
                    status: { name: 'RUNNING' },
                    raw: {
                      pendingChildren: Object.keys(children).map(id => ({
                        workflowId: id,
                        runId: `${id}-run`,
                        workflowTypeName: 'codeAgentWorkflow',
                      })),
                    },
                  };
                }
                described.push(workflowId);
                const child = children[workflowId];
                if (child instanceof Error) throw child;
                return child;
              },
              async executeUpdate<T>(): Promise<T> {
                throw new Error('not used');
              },
            };
          },
        },
      };
      const client = new TemporalDelegationClient({
        config: readTemporalDelegationConfig(new ConfigReader({})),
        logger: mockServices.logger.mock(),
        connect: async () => ({ client: fakeClient, close: async () => {} }),
      });
      return {
        described,
        getStatus: () => client.getStatus({ workflowId: 'parent' }),
      };
    }

    it.each<[string, Description]>([
      ['[true]', { searchAttributes: { ApprovalPending: [true] } }],
      ['true', { searchAttributes: { ApprovalPending: true } }],
      [
        'typedSearchAttributes',
        {
          typedSearchAttributes: {
            getAll: () => [{ key: { name: 'ApprovalPending' }, value: true }],
          },
        },
      ],
    ])('reports waiting_approval for ApprovalPending %s', async (_, child) => {
      await expect(setup({ child }).getStatus()).resolves.toEqual({
        ...running,
        status: 'waiting_approval',
        waitingForChildApproval: {
          workflowId: 'child',
          runId: 'child-run',
          workflowType: 'codeAgentWorkflow',
          namespace: 'default',
        },
      });
    });

    it('stays running without a child that waits', async () => {
      await expect(
        setup({
          child: { searchAttributes: { ApprovalPending: [false] } },
        }).getStatus(),
      ).resolves.toEqual(running);
      await expect(setup({}).getStatus()).resolves.toEqual(running);
    });

    it('stays running when the child cannot be described', async () => {
      await expect(
        setup({ child: new Error('Workflow not found') }).getStatus(),
      ).resolves.toEqual(running);
    });

    it('keeps the approval of the parent step', async () => {
      const snapshot: DelegationWorkflowStatusSnapshot = {
        ...running,
        status: 'waiting_approval',
        waitingForApproval: {
          stepId: 's1',
          title: 'Deploy',
          requestedAt: 0,
          expiresAt: 0,
        },
      };
      const { getStatus, described } = setup(
        { child: { searchAttributes: { ApprovalPending: true } } },
        snapshot,
      );
      await expect(getStatus()).resolves.toEqual(snapshot);
      expect(described).toEqual([]);
    });

    it('describes at most five pending children', async () => {
      const { getStatus, described } = setup(
        Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map(n => [`child-${n}`, {}])),
      );
      await getStatus();
      expect(described).toHaveLength(5);
    });
  });
});
