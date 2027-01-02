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

import {
  NotSessionOwner,
  QueuedMessageNotFound,
  RunStillStopping,
  type Principal,
} from '../../domain';
import { SendQueuedNow } from './SendQueuedNow';

const jane = {
  userRef: 'user:default/jane',
  ownershipRefs: ['user:default/jane'],
} as unknown as Principal;

function setup() {
  const deps = {
    sessions: {
      get: jest.fn().mockResolvedValue({
        id: 's-1',
        ownerRef: 'user:default/jane',
      }),
    },
    access: { canReadSession: jest.fn().mockResolvedValue(true) },
    queue: { list: jest.fn().mockResolvedValue([{ id: 'q-1' }]) },
    // The run that goes on never ends.
    runs: { findActive: jest.fn().mockResolvedValue({ id: 'r-1' }) },
    supervisor: { waitForEnd: jest.fn().mockResolvedValue(undefined) },
    cancelRun: { execute: jest.fn().mockResolvedValue(true) },
    startNext: {
      assertCanSend: jest.fn().mockResolvedValue({}),
      execute: jest.fn(),
    },
    stopTimeoutMs: 250,
  };
  const useCase = new SendQueuedNow(
    deps as unknown as ConstructorParameters<typeof SendQueuedNow>[0],
  );
  const send = () =>
    useCase.execute({ principal: jane, sessionId: 's-1', queuedId: 'q-1' });
  return { deps, send };
}

describe('SendQueuedNow', () => {
  it('gives up when the run does not stop in time, and the message stays queued', async () => {
    const { deps, send } = setup();
    await expect(send()).rejects.toBeInstanceOf(RunStillStopping);
    expect(deps.cancelRun.execute).toHaveBeenCalledTimes(1);
    expect(deps.startNext.execute).not.toHaveBeenCalled();
  });

  it('does not stop the run that the queue started with the message meanwhile', async () => {
    const { deps, send } = setup();
    // The run before ended by itself, and the queue sent the message.
    deps.queue.list
      .mockResolvedValueOnce([{ id: 'q-1' }])
      .mockResolvedValue([]);
    deps.runs.findActive.mockResolvedValue({ id: 'r-2' });

    await expect(send()).rejects.toBeInstanceOf(QueuedMessageNotFound);
    expect(deps.cancelRun.execute).not.toHaveBeenCalled();
    expect(deps.startNext.execute).not.toHaveBeenCalled();
  });

  it('sends nothing when the user may not stop the run', async () => {
    const { deps, send } = setup();
    deps.cancelRun.execute.mockRejectedValue(new NotSessionOwner('s-1'));
    await expect(send()).rejects.toBeInstanceOf(NotSessionOwner);
    expect(deps.startNext.execute).not.toHaveBeenCalled();
  });
});
