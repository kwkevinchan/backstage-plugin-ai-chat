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

import type { Item, ItemLog } from '@kwkevinchan/ai-chat-harness';
import type { SessionRepository } from '../../application/ports';
import type { AsyncTaskSourceConfig } from '../../config/asyncTaskSource';
import { dispatchAuth } from '../tokenExchange/context';
import { AutoApproveItemLog } from './autoApproveItemLog';

const pendingDispatch = {
  kind: 'tool_call',
  callId: 'c1',
  toolId: 'demo:start',
  input: {},
  schemaHash: 'h',
  policy: 'ask',
  readOnly: false,
  step: 1,
  position: 0,
  sessionId: 's1',
  runId: 'r1',
  seq: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
} as unknown as Item;

describe('AutoApproveItemLog', () => {
  const append = jest.fn(async () => []);
  const log = new AutoApproveItemLog({
    inner: {
      read: async () => [pendingDispatch],
      append,
    } as unknown as ItemLog,
    sessions: {
      get: async () => ({ autoApproveTasks: true }),
    } as unknown as SessionRepository,
    sources: [
      { allowAutoApprove: true, dispatchActions: ['demo:start'] },
    ] as unknown as AsyncTaskSourceConfig[],
    policy: async () => ({}),
    logger: { warn: jest.fn() } as never,
  });
  const read = (manualApproval?: boolean) =>
    dispatchAuth.run(
      {
        trigger: 'model',
        runId: 'r1',
        leaseOwner: 'l1',
        sessionId: 's1',
        userRef: 'user:default/jane',
        ...(manualApproval && { manualApproval }),
      },
      () => log.read('s1'),
    );

  beforeEach(() => append.mockClear());

  it('leaves the call to the user when only the user may approve', async () => {
    await read(true);
    expect(append).not.toHaveBeenCalled();
  });

  it('approves it otherwise', async () => {
    await read();
    expect(append).toHaveBeenCalledTimes(1);
  });
});
