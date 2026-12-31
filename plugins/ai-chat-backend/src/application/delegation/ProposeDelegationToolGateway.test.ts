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
  DelegationDraftEmptySteps,
  DelegationDraftFormatInvalid,
  DelegationDraftInformationMissing,
  DelegationDraftInputInvalid,
  DelegationDraftTimeout,
} from '../../domain';
import type { Logger } from '../ports';
import {
  PROPOSE_DELEGATION_TOOL_ID,
  ProposeDelegationToolGateway,
} from './ProposeDelegationToolGateway';

const ctx = {
  sessionId: 's1',
  runId: 'r1',
  principal: { userRef: 'user:default/alice', credentials: {} },
} as unknown as CallContext;

function mockLogger(): jest.Mocked<Logger> {
  return {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };
}

function gateway(proposePlan: jest.Mock, logger?: Logger) {
  return new ProposeDelegationToolGateway({
    inner: { list: async () => [] } as unknown as ToolGateway,
    delegations: () => ({ proposePlan, listReusableWorkspaces: jest.fn() }),
    dispatchAuth: {} as never,
    ...(logger ? { logger } : {}),
  });
}

function run(proposePlan: jest.Mock, input: JsonObject = {}, logger?: Logger) {
  return gateway(proposePlan, logger).execute(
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

  it('tells the model what is missing and that no confirmation card was created', async () => {
    const logger = mockLogger();
    const result = await run(
      jest
        .fn()
        .mockRejectedValue(
          new DelegationDraftInformationMissing(['The base branch']),
        ),
      {},
      logger,
    );
    expect(result).toMatchObject({
      status: 'ok',
      output: {
        mode: 'information_missing',
        missing: ['The base branch'],
        message: expect.stringMatching(/no.*confirmation card/i),
      },
    });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('tells the model which fields are wrong and warns without conversation text', async () => {
    const logger = mockLogger();
    const result = await run(
      jest
        .fn()
        .mockRejectedValue(
          new DelegationDraftInputInvalid("must have required property 'repo'"),
        ),
      { includeConversation: true },
      logger,
    );
    expect(result).toMatchObject({
      status: 'error',
      message: expect.stringContaining("'repo'"),
    });
    expect((result as { message: string }).message).toMatch(
      /No confirmation card was created/i,
    );
    expect(logger.warn).toHaveBeenCalledWith(
      'Delegation plan drafting failed',
      {
        sessionId: 's1',
        runId: 'r1',
        errorName: 'DelegationDraftInputInvalid',
        errorMessage: expect.stringContaining("'repo'"),
      },
    );
  });

  it.each([
    [
      'timeout',
      new DelegationDraftTimeout(),
      'DelegationDraftTimeout',
      /timed out/i,
    ],
    [
      'invalid format',
      new DelegationDraftFormatInvalid('Draft model output is not valid JSON'),
      'DelegationDraftFormatInvalid',
      /invalid plan format/i,
    ],
    [
      'no valid steps',
      new DelegationDraftEmptySteps(),
      'DelegationDraftEmptySteps',
      /no valid steps/i,
    ],
  ])(
    'returns a dedicated message and logs a warn without conversation text on %s',
    async (_label, error, errorName, messageRe) => {
      const logger = mockLogger();
      const result = await run(
        jest.fn().mockRejectedValue(error),
        { includeConversation: true },
        logger,
      );
      expect(result).toEqual({
        status: 'error',
        message: expect.stringMatching(messageRe),
      });
      expect((result as { message: string }).message).toMatch(
        /No confirmation card was created.*Do not tell the user to review a confirmation card/i,
      );
      expect(logger.warn).toHaveBeenCalledTimes(1);
      const [warnText, warnMeta] = logger.warn.mock.calls[0];
      expect(warnText).toBe('Delegation plan drafting failed');
      expect(warnMeta).toEqual({
        sessionId: 's1',
        runId: 'r1',
        errorName,
        errorMessage: error.message,
      });
      expect(Object.keys(warnMeta as Record<string, unknown>).sort()).toEqual([
        'errorMessage',
        'errorName',
        'runId',
        'sessionId',
      ]);
    },
  );

  it('gives only the name of any other error', async () => {
    const logger = mockLogger();
    const result = await run(
      jest.fn().mockRejectedValue(new Error('secret')),
      {},
      logger,
    );
    expect(result).toEqual({
      status: 'error',
      message:
        'Could not propose a delegation: Error. No confirmation card was created and nothing runs. Do not tell the user to review a confirmation card.',
    });
    expect((result as { message: string }).message).not.toContain('secret');
    expect(logger.warn).toHaveBeenCalledWith(
      'Delegation plan drafting failed',
      {
        sessionId: 's1',
        runId: 'r1',
        errorName: 'Error',
        errorMessage: 'secret',
      },
    );
  });
});
