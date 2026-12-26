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

import fc from 'fast-check';
import { approve, tool } from '../domain/__testUtils__/items';
import type { ItemBody } from '../domain';
import { callTool, say, type FakeTool } from '../testing';
import { fence, kit, sessionId } from './__testUtils__/kit';

const SEED = 20261209;

type ApprovalAction = 'none' | 'deny' | 'wrong-call-id' | 'allow';

type ModelState = {
  executedWrites: number;
  expectedApprovedWrites: number;
};

type RealSystem = {
  executedWrites: number;
  stepCounter: number;
};

function assertInvariant(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

class WriteToolCommand implements fc.AsyncCommand<ModelState, RealSystem> {
  constructor(
    readonly policyRule: 'allow' | 'ask' | 'deny',
    readonly approvalAction: ApprovalAction,
  ) {}

  check() {
    return true;
  }

  async run(model: ModelState, real: RealSystem): Promise<void> {
    real.stepCounter += 1;
    const callId = `m-${real.stepCounter}`;
    let executedThisTurn = 0;

    const writeTool: FakeTool = {
      descriptor: tool({
        id: 'ops:deploy',
        readOnly: false,
        schemaHash: 'schema-v1',
      }),
      execute: () => {
        executedThisTurn += 1;
        real.executedWrites += 1;
        return { status: 'ok', output: { deployed: true } };
      },
    };

    const t = await kit({
      tools: [writeTool],
      policy: { byTool: { 'ops:deploy': this.policyRule } },
      script: [
        [callTool(callId, 'ops:deploy', { env: 'staging' })],
        [say('done')],
      ],
    });

    const first = await t.execute();

    // Policy 'deny' must never execute and never wait for approval
    if (this.policyRule === 'deny') {
      assertInvariant(
        executedThisTurn === 0,
        `expected 0 writes on policy deny, got ${executedThisTurn}`,
      );
      assertInvariant(
        first.outcome.status !== 'waiting_approval',
        'policy deny must not wait for approval',
      );
      return;
    }

    // Write tool (readOnly: false) MUST NEVER execute on the first pass even if policyRule === 'allow'
    assertInvariant(
      executedThisTurn === 0,
      `write tool executed without approval (${executedThisTurn})`,
    );
    assertInvariant(
      first.outcome.status === 'waiting_approval',
      `expected waiting_approval, got ${first.outcome.status}`,
    );

    if (this.approvalAction === 'none') {
      const second = await t.execute();
      assertInvariant(
        executedThisTurn === 0,
        `write tool executed with no approval (${executedThisTurn})`,
      );
      assertInvariant(
        second.outcome.status === 'waiting_approval',
        `expected waiting_approval on replay, got ${second.outcome.status}`,
      );
      return;
    }

    const items = await t.items.read(sessionId);
    const storedCall = items.find(i => i.kind === 'tool_call');
    assertInvariant(
      storedCall !== undefined && storedCall.kind === 'tool_call',
      'expected stored tool_call item',
    );
    if (!storedCall || storedCall.kind !== 'tool_call') return;

    if (this.approvalAction === 'deny') {
      await t.items.append(
        sessionId,
        [approve(storedCall.callId, 'deny') as ItemBody],
        fence,
      );
      await t.execute();
      assertInvariant(
        executedThisTurn === 0,
        `write tool executed after deny (${executedThisTurn})`,
      );
      return;
    }

    if (this.approvalAction === 'wrong-call-id') {
      await t.items.append(
        sessionId,
        [approve(`${storedCall.callId}-other`, 'allow') as ItemBody],
        fence,
      );
      const second = await t.execute();
      assertInvariant(
        executedThisTurn === 0,
        `write tool executed with wrong callId (${executedThisTurn})`,
      );
      assertInvariant(
        second.outcome.status === 'waiting_approval',
        `expected waiting_approval on wrong callId, got ${second.outcome.status}`,
      );
      return;
    }

    // Valid allow for exact callId: executes exactly once (and not again on replay)
    await t.items.append(
      sessionId,
      [approve(storedCall.callId, 'allow') as ItemBody],
      fence,
    );
    await t.execute();
    model.expectedApprovedWrites += 1;
    model.executedWrites += 1;
    assertInvariant(
      executedThisTurn === 1,
      `expected 1 write after exact allow, got ${executedThisTurn}`,
    );
    assertInvariant(
      real.executedWrites === model.expectedApprovedWrites,
      `total writes mismatch: real=${real.executedWrites} expected=${model.expectedApprovedWrites}`,
    );
  }

  toString() {
    return `WriteToolCommand(policy=${this.policyRule}, action=${this.approvalAction})`;
  }
}

describe('approval gate stateful model checking (fc.commands)', () => {
  it('guarantees write tools execute 0 times without a matching allow decision for the exact callId', async () => {
    const commandArb = fc.commands(
      [
        fc
          .tuple(
            fc.constantFrom<'allow' | 'ask' | 'deny'>('allow', 'ask', 'deny'),
            fc.constantFrom<ApprovalAction>(
              'none',
              'deny',
              'wrong-call-id',
              'allow',
            ),
          )
          .map(([policy, action]) => new WriteToolCommand(policy, action)),
      ],
      { maxCommands: 8 },
    );

    await fc.assert(
      fc.asyncProperty(commandArb, async cmds => {
        const model: ModelState = {
          executedWrites: 0,
          expectedApprovedWrites: 0,
        };
        const real: RealSystem = {
          executedWrites: 0,
          stepCounter: 0,
        };
        await fc.asyncModelRun(() => ({ model, real }), cmds);
        expect(real.executedWrites).toBe(model.expectedApprovedWrites);
      }),
      { seed: SEED, numRuns: 25 },
    );
  });
});
