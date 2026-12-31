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

import { formatDelegationReport } from './delegationReport';

describe('formatDelegationReport', () => {
  const base = {
    goal: 'Goal',
    status: 'completed',
    summary: 'Done.',
    usedTokens: 900,
    toolCalls: 2,
  };

  it.each([
    [
      { inputTokens: 800, cachedInputTokens: 600, cacheWriteTokens: 50 },
      'Usage: tokens: 900, tool calls: 2, cache hit: 75%, cache write tokens: 50',
    ],
    [
      { inputTokens: 100, cachedInputTokens: 120 },
      'Usage: tokens: 900, tool calls: 2, cache hit: 100%',
    ],
    [
      { cachedInputTokens: 600, cacheWriteTokens: 50 },
      'Usage: tokens: 900, tool calls: 2, cache write tokens: 50',
    ],
    [
      { inputTokens: 800, cachedInputTokens: 0, cacheWriteTokens: 0 },
      'Usage: tokens: 900, tool calls: 2',
    ],
    [{}, 'Usage: tokens: 900, tool calls: 2'],
  ])('reports the cache counts %j', (counts, usage) => {
    expect(
      formatDelegationReport({ ...base, ...counts })
        .split('\n')
        .at(-1),
    ).toBe(usage);
  });
});
