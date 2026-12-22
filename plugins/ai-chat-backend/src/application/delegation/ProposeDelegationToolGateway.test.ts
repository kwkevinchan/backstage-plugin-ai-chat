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
  JsonObject,
  ToolCallItem,
  ToolGateway,
} from '@kwkevinchan/ai-chat-harness';
import {
  DelegationDraftInformationMissing,
  DelegationDraftInputInvalid,
} from '../../domain';
import {
  PROPOSE_DELEGATION_TOOL_ID,
  ProposeDelegationToolGateway,
} from './ProposeDelegationToolGateway';

const ctx = {
  sessionId: 's1',
  runId: 'r1',
  principal: { userRef: 'user:default/alice', credentials: {} },
} as unknown as CallContext;

function gateway(proposePlan: jest.Mock) {
  return new ProposeDelegationToolGateway({
    inner: { list: async () => [] } as unknown as ToolGateway,
    delegations: () => ({ proposePlan }),
    dispatchAuth: {} as never,
  });
}

function run(proposePlan: jest.Mock, input: JsonObject = {}) {
  return gateway(proposePlan).execute(
    { toolId: PROPOSE_DELEGATION_TOOL_ID, input } as unknown as ToolCallItem,
    ctx,
    { signal: new AbortController().signal },
  );
}

describe('ProposeDelegationToolGateway', () => {
  it('passes on whether the draft may use the conversation, false by default', async () => {
    const proposePlan = jest
      .fn()
      .mockResolvedValue({ mode: 'awaiting_confirm', plan: { goal: 'g' } });
    await run(proposePlan);
    await run(proposePlan, { includeConversation: true });
    expect(
      proposePlan.mock.calls.map(([args]) => args.includeConversation),
    ).toEqual([false, true]);
  });

  it('accepts only a boolean, and drops everything else the model writes', async () => {
    const validate = (input: JsonObject) =>
      gateway(jest.fn()).validate(PROPOSE_DELEGATION_TOOL_ID, input, ctx);
    expect(await validate({ includeConversation: true, plan: 'x' })).toEqual({
      valid: true,
      input: { includeConversation: true },
    });
    expect(await validate({})).toEqual({ valid: true, input: {} });
    expect(await validate({ includeConversation: 'yes' })).toMatchObject({
      valid: false,
    });
  });

  it('tells the model what is missing', async () => {
    const result = await run(
      jest
        .fn()
        .mockRejectedValue(
          new DelegationDraftInformationMissing(['The base branch']),
        ),
    );
    expect(result).toMatchObject({
      status: 'ok',
      output: { mode: 'information_missing', missing: ['The base branch'] },
    });
  });

  it('tells the model which fields are wrong', async () => {
    const result = await run(
      jest
        .fn()
        .mockRejectedValue(
          new DelegationDraftInputInvalid("must have required property 'repo'"),
        ),
    );
    expect(result).toMatchObject({
      status: 'error',
      message: expect.stringContaining("'repo'"),
    });
  });

  it('gives only the name of any other error', async () => {
    const result = await run(jest.fn().mockRejectedValue(new Error('secret')));
    expect(result).toEqual({
      status: 'error',
      message: 'Could not propose a delegation: Error',
    });
  });
});
