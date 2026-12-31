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

import type { ChatRun } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { runUsageByMessage, runUsageParts } from './runUsage';

const run = (id: string, status: ChatRun['status'], usage?: object) =>
  ({
    id,
    sessionId: 's-1',
    status,
    cancelRequested: false,
    startedAt: '2026-01-01T10:00:00.000Z',
    ...(usage && { usage }),
  } as ChatRun);

describe('runUsageByMessage', () => {
  it('keys the usage of the runs that ended by their assistant message', () => {
    const usage = { steps: 1, toolCalls: 0, elapsedSeconds: 1 };
    expect(
      runUsageByMessage([
        run('r-1', 'completed', usage),
        run('r-2', 'failed', usage),
        run('r-3', 'running', usage),
        run('r-4', 'waiting_approval', usage),
        run('r-5', 'cancelled'),
      ]),
    ).toEqual({ 'run_r-1': usage, 'run_r-2': usage });
    expect(runUsageByMessage(undefined)).toEqual({});
  });
});

describe('runUsageParts', () => {
  it('says the steps, the tool calls, the time and the tokens', () => {
    expect(
      runUsageParts({
        steps: 3,
        toolCalls: 1,
        elapsedSeconds: 4.26,
        inputTokens: 12345,
        outputTokens: 1,
      }),
    ).toEqual([
      '3 steps',
      '1 tool call',
      '4.3 s',
      '12,345 input tokens',
      '1 output token',
    ]);
  });

  it.each([
    [1520, 1094, '1,520 input tokens (72% cached)'],
    [100, 120, '100 input tokens (100% cached)'],
    [100, 0, '100 input tokens'],
    [0, 5, '0 input tokens'],
    [100, -20, '100 input tokens'],
  ])(
    'says how much of %d input tokens came from the cache (%d)',
    (inputTokens, cachedInputTokens, expected) => {
      expect(
        runUsageParts({
          steps: 1,
          toolCalls: 0,
          elapsedSeconds: 1,
          inputTokens,
          cachedInputTokens,
        }),
      ).toContain(expected);
    },
  );

  it.each([
    [1094, 400, '1,520 input tokens (72% cached, 400 cache write)'],
    [undefined, 400, '1,520 input tokens (400 cache write)'],
    [undefined, 0, '1,520 input tokens'],
    [undefined, -5, '1,520 input tokens'],
    [undefined, Number.NaN, '1,520 input tokens'],
  ])(
    'says how many input tokens went into the cache (%s cached, %s written)',
    (cachedInputTokens, cacheWriteTokens, expected) => {
      expect(
        runUsageParts({
          steps: 1,
          toolCalls: 0,
          elapsedSeconds: 1,
          inputTokens: 1520,
          cachedInputTokens,
          cacheWriteTokens,
        }),
      ).toContain(expected);
    },
  );

  it('leaves the tokens out when the model server reported none, and rounds a long time', () => {
    expect(
      runUsageParts({ steps: 1, toolCalls: 0, elapsedSeconds: 61.6 }),
    ).toEqual(['1 step', '0 tool calls', '62 s']);
  });
});
