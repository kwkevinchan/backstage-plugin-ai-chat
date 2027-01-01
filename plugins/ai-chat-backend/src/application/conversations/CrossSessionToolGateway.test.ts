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

import type { CallContext } from '@kwkevinchan/ai-chat-harness';
import type { AiChatRunSnapshot } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { CrossSessionToolGateway } from './CrossSessionToolGateway';

const ctx = {
  sessionId: 'here',
  runId: 'run-here',
  principal: { userRef: 'user:default/jane', credentials: {} },
} as unknown as CallContext;

const snapshot = (
  status: AiChatRunSnapshot['status'],
  more: Partial<AiChatRunSnapshot> = {},
): AiChatRunSnapshot => ({
  sessionId: 'there',
  runId: 'run-there',
  status,
  pendingApprovals: [],
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...more,
});

/** A stream that gives `first` and stays open until it is told to stop. */
async function* held(first: AiChatRunSnapshot, signal: AbortSignal) {
  yield first;
  await new Promise<void>(resolve => {
    if (signal.aborted) resolve();
    signal.addEventListener('abort', () => resolve());
  });
}

describe('CrossSessionToolGateway waits', () => {
  const conversations = {
    listSessions: jest.fn(),
    getSession: jest.fn(),
    start: jest.fn(),
    get: jest.fn(),
    follow: jest.fn(),
    followQueued: jest.fn(),
    cancel: jest.fn(),
  };
  const gateway = new CrossSessionToolGateway({
    inner: {
      list: async () => [],
      validate: async (_id, input) => ({ valid: true, input }),
      execute: async () => ({ status: 'ok', output: null }),
    },
    conversations: () => conversations,
    settings: {
      maxDepth: 2,
      defaultWaitSeconds: 20,
      maxWaitSeconds: 50,
      chatPath: '/ai-chat',
      appBaseUrl: 'http://localhost:3000/',
    },
  });

  const call = (toolId: string, input: Record<string, string | number>) =>
    gateway.execute(
      { callId: 'c1', toolId, input } as unknown as Parameters<
        typeof gateway.execute
      >[0],
      ctx,
      { signal: new AbortController().signal },
    );
  const getRun = (input: Record<string, number> = {}) =>
    call('get_session_run', {
      sessionId: 'there',
      runId: 'run-there',
      ...input,
    });

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers();
    conversations.get.mockResolvedValue(snapshot('running'));
    conversations.follow.mockImplementation((_input, signal) =>
      held(snapshot('running'), signal),
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it.each([
    ['the default', {}, 20_000],
    ['the one asked for', { waitSeconds: 5 }, 5_000],
    ['capped at the longest', { waitSeconds: 600 }, 50_000],
  ])('waits %s', async (_name, input, milliseconds) => {
    let done = false;
    const result = getRun(input).then(output => {
      done = true;
      return output;
    });
    await jest.advanceTimersByTimeAsync(milliseconds - 1);
    expect(done).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(await result).toMatchObject({
      status: 'ok',
      output: { status: 'running' },
    });
  });

  it('does not wait with 0', async () => {
    expect(await getRun({ waitSeconds: 0 })).toMatchObject({
      output: { status: 'running' },
    });
    expect(conversations.follow).not.toHaveBeenCalled();
  });

  it('returns as soon as the status changes', async () => {
    conversations.follow.mockImplementation(async function* follow() {
      yield snapshot('running');
      yield snapshot('completed', { finalText: 'Done' });
    });
    expect(await getRun()).toMatchObject({
      output: { status: 'completed', finalText: 'Done' },
    });
  });

  it('follows a queued message until it is sent', async () => {
    conversations.start.mockResolvedValue({
      kind: 'queued',
      sessionId: 'there',
      queuedId: 'queued-1',
      activeRunId: 'run-busy',
    });
    conversations.followQueued.mockImplementation(async function* follow() {
      yield snapshot('completed', { finalText: 'Sent and done' });
    });
    expect(
      await call('ask_session', { sessionId: 'there', message: 'Hi' }),
    ).toMatchObject({
      output: { status: 'completed', finalText: 'Sent and done' },
    });

    // Still in the queue when the wait ends.
    conversations.followQueued.mockImplementation(async function* follow() {});
    expect(
      await call('ask_session', { sessionId: 'there', message: 'Hi' }),
    ).toEqual({
      status: 'ok',
      output: {
        status: 'queued',
        sessionId: 'there',
        queuedId: 'queued-1',
        activeRunId: 'run-busy',
      },
    });
  });
});
