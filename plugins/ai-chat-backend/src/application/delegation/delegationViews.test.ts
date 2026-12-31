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

import type { ExecutionPlan } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { DelegationWorkflowStatusSnapshot } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { DelegationWorkflowRecord } from '../ports/DelegationStore';
import { toPublicSummary } from './delegationViews';

const NOW = '2026-06-15T10:00:00.000Z';

const plan: ExecutionPlan = {
  goal: 'Upgrade',
  steps: [
    { id: 'step-1', title: 'Read', dod: 'Read' },
    {
      id: 'step-2',
      title: 'Deploy',
      dod: 'Deployed',
      entityRef: 'component:default/api',
    },
    { id: 'step-3', title: 'Report', dod: 'Reported' },
  ],
  allowedTools: [],
  directWriteTools: [],
  budget: {
    maxTotalTokens: 1000,
    maxToolCalls: 10,
    maxSteps: 5,
    maxWallClockSeconds: 600,
  },
  ttlSeconds: 600,
};

const record: DelegationWorkflowRecord = {
  id: 'd-1',
  sessionId: 's-1',
  ownerRef: 'user:default/alice',
  workflowId: 'delegation-d-1',
  goal: 'Upgrade',
  approvalMode: 'manual',
  planJson: JSON.stringify(plan),
  status: 'running',
  usedTokens: 0,
  maxTotalTokens: 1000,
  toolCalls: 0,
  maxToolCalls: 10,
  executionMs: 0,
  circuitBreakerTripped: false,
  createdAt: NOW,
  updatedAt: NOW,
};

function live(
  overrides: Partial<DelegationWorkflowStatusSnapshot>,
): DelegationWorkflowStatusSnapshot {
  return {
    delegationId: 'd-1',
    owner: 'user:default/alice',
    status: 'running',
    queuedForQuota: false,
    currentStepIndex: 1,
    totalSteps: 3,
    completedSteps: 1,
    failedSteps: 0,
    consecutiveFailures: 0,
    circuitBreakerTripped: false,
    usedTokens: 0,
    toolCalls: 0,
    executionMs: 0,
    planExpiresAt: Date.parse(NOW),
    appendedMessages: [],
    resultFinalized: false,
    ...overrides,
  };
}

const states = (snapshot: DelegationWorkflowStatusSnapshot) =>
  toPublicSummary(record, snapshot, plan).steps?.map(step => step.status);

describe('toPublicSummary step progress', () => {
  it('reports a plan with a publishPr step like one with workflow steps', () => {
    const publishing: ExecutionPlan = {
      ...plan,
      steps: [
        { ...plan.steps[0], repo: 'acme/app', baseBranch: 'main' },
        { ...plan.steps[2], publishPr: true },
      ],
    };
    expect(
      toPublicSummary(record, undefined, publishing).hasWorkflowSteps,
    ).toBe(true);
    expect(
      toPublicSummary(record, undefined, plan).hasWorkflowSteps,
    ).toBeUndefined();
  });

  it('marks the completed and the running step and names the current one', () => {
    const summary = toPublicSummary(record, live({}), plan);
    expect(summary.steps?.map(step => step.status)).toEqual([
      'completed',
      'running',
      'pending',
    ]);
    expect(summary.currentStep).toEqual({
      id: 'step-2',
      title: 'Deploy',
      entityRef: 'component:default/api',
    });
  });

  it('marks the step that waits for approval', () => {
    const snapshot = live({
      status: 'waiting_approval',
      waitingForApproval: {
        stepId: 'step-2',
        title: 'Deploy',
        input: { env: 'prod' },
        inputHash: 'hash-1',
        selfAdded: true,
        repo: 'acme/app',
        baseBranch: 'main',
        publishPr: true,
        prTitle: 'fix: config',
        requestedAt: Date.parse(NOW),
        expiresAt: Date.parse(NOW),
      },
    });
    expect(
      toPublicSummary(record, snapshot, plan).waitingForApproval,
    ).toMatchObject({
      input: { env: 'prod' },
      inputHash: 'hash-1',
      selfAdded: true,
      repo: 'acme/app',
      baseBranch: 'main',
      publishPr: true,
      prTitle: 'fix: config',
    });
    expect(states(snapshot)).toEqual([
      'completed',
      'waiting_approval',
      'pending',
    ]);
    expect(toPublicSummary(record, snapshot, plan).currentStep?.id).toBe(
      'step-2',
    );
  });

  it('passes on the child approval and marks the current step as waiting', () => {
    const waitingForChildApproval = {
      workflowId: 'child-1',
      runId: 'child-run-1',
      workflowType: 'codeAgentWorkflow',
      namespace: 'default',
    };
    const summary = toPublicSummary(
      record,
      live({ status: 'waiting_approval', waitingForChildApproval }),
      plan,
    );
    expect(summary.waitingForChildApproval).toEqual(waitingForChildApproval);
    expect(summary.waitingForApproval).toBeUndefined();
    expect(summary.steps?.map(step => step.status)).toEqual([
      'completed',
      'waiting_approval',
      'pending',
    ]);
  });

  it.each(['failed', 'timed_out', 'expired'] as const)(
    'marks the current step failed when the delegation is %s',
    status => {
      const snapshot = live({ status });
      expect(states(snapshot)).toEqual(['completed', 'failed', 'pending']);
      expect(toPublicSummary(record, snapshot, plan).currentStep).toBe(
        undefined,
      );
    },
  );

  const stored: DelegationWorkflowRecord = {
    ...record,
    currentStepIndex: 2,
    completedSteps: 2,
  };

  it('uses the stored progress of a failed delegation without a live status', () => {
    const summary = toPublicSummary(
      { ...stored, status: 'failed' },
      undefined,
      plan,
    );
    expect(summary.steps?.map(step => step.status)).toEqual([
      'completed',
      'completed',
      'failed',
    ]);
    expect(summary.completedSteps).toBe(2);
  });

  it('keeps the last known step of a running delegation without a live status', () => {
    const summary = toPublicSummary(stored, undefined, plan);
    expect(summary.currentStep).toEqual({ id: 'step-3', title: 'Report' });
    expect(summary.currentStepIndex).toBe(2);
  });

  it('gives no steps when the progress was never read', () => {
    const summary = toPublicSummary(
      { ...record, status: 'failed' },
      undefined,
      plan,
    );
    expect(summary.steps).toBeUndefined();
    expect(summary.currentStep).toBeUndefined();
  });

  it('gives no steps when the plan cannot be read', () => {
    const summary = toPublicSummary(record, live({}), undefined);
    expect(summary.steps).toBeUndefined();
    expect(summary.currentStep).toBeUndefined();
  });
});
