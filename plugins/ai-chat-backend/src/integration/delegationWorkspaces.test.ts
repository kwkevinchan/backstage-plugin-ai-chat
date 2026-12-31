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

import type {
  CallContext,
  ToolCallItem,
  ToolGateway,
} from '@kwkevinchan/ai-chat-harness';
import {
  LIST_DELEGATION_WORKSPACES_TOOL_ID,
  ProposeDelegationToolGateway,
} from '../application/delegation/ProposeDelegationToolGateway';
import type { DelegationWorkflowRecord } from '../application/ports/DelegationStore';
import { createHarness, owner } from './__testUtils__/delegation';

type Harness = Awaited<ReturnType<typeof createHarness>>;

const ws = (digit: string) => `ws-${digit.repeat(32)}`;
const day = (n: number) => `2026-05-0${n}T00:00:00.000Z`;

function record(
  id: string,
  over: Partial<DelegationWorkflowRecord> = {},
): DelegationWorkflowRecord {
  return {
    id,
    sessionId: 'sess-1',
    ownerRef: owner.userRef,
    workflowId: `wf-${id}`,
    goal: `Goal ${id}`,
    approvalMode: 'manual',
    planJson: JSON.stringify({ steps: [] }),
    status: 'completed',
    usedTokens: 0,
    maxTotalTokens: 1000,
    toolCalls: 0,
    maxToolCalls: 10,
    executionMs: 0,
    circuitBreakerTripped: false,
    createdAt: day(1),
    updatedAt: day(1),
    ...over,
  };
}

async function seed(h: Harness) {
  await h.sessions.create({
    id: 'sess-2',
    ownerRef: owner.userRef,
    agentId: 'default',
  });
  const records = [
    record('old', {
      workspaceId: ws('1'),
      updatedAt: day(1),
      planJson: JSON.stringify({ steps: [{ repo: 'acme/old' }] }),
    }),
    record('new', {
      workspaceId: ws('1'),
      updatedAt: day(2),
      planJson: JSON.stringify({
        steps: [{}, { repo: 'acme/web', baseBranch: 'main' }],
      }),
    }),
    record('elsewhere', {
      sessionId: 'sess-2',
      workspaceId: ws('2'),
      updatedAt: day(4),
    }),
    record('made-up', { workspaceId: 'default', updatedAt: day(5) }),
    record('not-hex', { workspaceId: ws('z'), updatedAt: day(5) }),
    record('none', { updatedAt: day(5) }),
    record('bob', {
      ownerRef: 'user:default/bob',
      workspaceId: ws('b'),
      updatedAt: day(6),
    }),
  ];
  for (const entry of records) await h.store.createRecord(entry);
}

const planWith = (workspaceId: string) => ({
  goal: 'Go on',
  workspaceId,
  steps: [{ title: 'Work', dod: 'Done', kind: 'agent', role: 'researcher' }],
});

async function propose(h: Harness) {
  const proposed = await h.service.proposePlan({
    sessionId: h.session.id,
    principal: owner,
  });
  if (proposed.mode !== 'awaiting_confirm' || !proposed.draft) {
    throw new Error('expected draft');
  }
  return { plan: proposed.plan, draftId: proposed.draft.id };
}

describe('reusable workspaces', () => {
  it('lists those of the owner once each, the session first', async () => {
    const h = await createHarness();
    try {
      await seed(h);
      const listed = await h.store.listReusableWorkspaces(owner.userRef, {
        sessionId: h.session.id,
      });
      expect(listed).toEqual([
        {
          workspaceId: ws('1'),
          goal: 'Goal new',
          repo: 'acme/web',
          baseBranch: 'main',
          status: 'completed',
          inCurrentSession: true,
          updatedAt: day(2),
        },
        {
          workspaceId: ws('2'),
          goal: 'Goal elsewhere',
          status: 'completed',
          inCurrentSession: false,
          updatedAt: day(4),
        },
      ]);
      const limited = await h.store.listReusableWorkspaces(owner.userRef, {
        limit: 1,
      });
      expect(limited.map(w => w.workspaceId)).toEqual([ws('2')]);
    } finally {
      await h.db.destroy();
    }
  });

  it('lists at most 20', async () => {
    const h = await createHarness();
    try {
      for (let i = 0; i < 25; i++) {
        await h.store.createRecord(
          record(`r${i}`, {
            workspaceId: `ws-${i.toString(16).padStart(32, '0')}`,
          }),
        );
      }
      const count = async (limit?: number) =>
        (await h.store.listReusableWorkspaces(owner.userRef, { limit })).length;
      expect(await count()).toBe(10);
      expect(await count(50)).toBe(20);
    } finally {
      await h.db.destroy();
    }
  });

  it('starts a delegation in a listed workspace of the owner', async () => {
    const h = await createHarness({ planObj: planWith(ws('2')) });
    try {
      await seed(h);
      const { plan, draftId } = await propose(h);
      expect(plan.workspaceId).toBe(ws('2'));
      const { availableWorkspaces } = JSON.parse(
        String(h.modelInputs[0].messages[0].content),
      );
      expect(availableWorkspaces.map((w: any) => w.workspaceId)).toEqual([
        ws('1'),
        ws('2'),
      ]);
      // Without the conversation, no text of an earlier run reaches the model.
      expect(JSON.stringify(availableWorkspaces)).not.toContain('Goal ');
      const auth = await h.service.beginOfflineAuth({
        sessionId: h.session.id,
        draftId,
        principal: owner,
      });
      await h.service.completeOfflineAuthCallback({
        state: auth.state,
        code: 'code',
      });
      expect(h.wf.started[0].input.workspace).toEqual({
        workspaceId: ws('2'),
      });
    } finally {
      await h.db.destroy();
    }
  });

  it.each([
    ['of another user', ws('b')],
    ['that does not exist', ws('9')],
    ['with a made up name', 'default'],
  ])('drops a workspaceId %s', async (_label, workspaceId) => {
    const h = await createHarness({ planObj: planWith(workspaceId) });
    try {
      await seed(h);
      expect((await propose(h)).plan).not.toHaveProperty('workspaceId');
    } finally {
      await h.db.destroy();
    }
  });
});

describe('list_delegation_workspaces', () => {
  const gatewayFor = (h: Harness) =>
    new ProposeDelegationToolGateway({
      inner: { list: async () => [] } as unknown as ToolGateway,
      delegations: () => h.service,
      dispatchAuth: {} as never,
    });
  const ctxOf = (h: Harness, principal: unknown = owner) =>
    ({ sessionId: h.session.id, runId: 'r1', principal } as CallContext);
  const signal = new AbortController().signal;

  async function call(h: Harness, input: Record<string, unknown>) {
    const gateway = gatewayFor(h);
    const checked = await gateway.validate(
      LIST_DELEGATION_WORKSPACES_TOOL_ID,
      input as never,
      ctxOf(h),
    );
    if (!checked.valid) throw new Error(checked.message);
    const result = await gateway.execute(
      {
        toolId: LIST_DELEGATION_WORKSPACES_TOOL_ID,
        input: checked.input,
      } as unknown as ToolCallItem,
      ctxOf(h),
      { signal },
    );
    if (result.status !== 'ok') throw new Error(result.message);
    return (result.output as { workspaces: Array<{ workspaceId: string }> })
      .workspaces;
  }

  it('lists only the workspaces of the user of the call', async () => {
    const h = await createHarness();
    try {
      await seed(h);
      const ids = async (input: Record<string, unknown>) =>
        (await call(h, input)).map(w => w.workspaceId);
      expect(await ids({ ownerRef: 'user:default/bob' })).toEqual([
        ws('1'),
        ws('2'),
      ]);
      expect(await ids({ sessionOnly: true })).toEqual([ws('1')]);
      expect(await ids({ limit: 1 })).toEqual([ws('1')]);
    } finally {
      await h.db.destroy();
    }
  });

  it('accepts only a positive integer limit and a boolean sessionOnly', async () => {
    const h = await createHarness();
    try {
      const validate = (input: Record<string, unknown>) =>
        gatewayFor(h).validate(
          LIST_DELEGATION_WORKSPACES_TOOL_ID,
          input as never,
          ctxOf(h),
        );
      expect(await validate({ limit: 99 })).toEqual({
        valid: true,
        input: { limit: 20 },
      });
      for (const input of [
        { limit: 0 },
        { limit: 1.5 },
        { limit: '3' },
        { sessionOnly: 'yes' },
      ]) {
        expect(await validate(input)).toMatchObject({ valid: false });
      }
    } finally {
      await h.db.destroy();
    }
  });

  it('is offered to a user, not to a delegated principal', async () => {
    const h = await createHarness();
    try {
      const gateway = gatewayFor(h);
      const offered = async (principal: unknown) =>
        (await gateway.list(ctxOf(h, principal))).map(t => [t.id, t.readOnly]);
      expect(await offered(owner)).toContainEqual([
        LIST_DELEGATION_WORKSPACES_TOOL_ID,
        true,
      ]);
      const delegated = { ...owner, delegated: { delegationId: 'd1' } };
      expect(await offered(delegated)).toEqual([]);
      await expect(
        gateway.execute(
          {
            toolId: LIST_DELEGATION_WORKSPACES_TOOL_ID,
            input: {},
          } as unknown as ToolCallItem,
          ctxOf(h, delegated),
          { signal },
        ),
      ).resolves.toMatchObject({ status: 'error' });
    } finally {
      await h.db.destroy();
    }
  });
});
