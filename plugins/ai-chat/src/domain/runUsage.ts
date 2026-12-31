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
  messageIdOfRun,
  type ChatRun,
  type ChatRunUsage,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';

/**
 * The usage of each run that has ended, by the id of the assistant message
 * of the run. A run that goes on is left out: its numbers still change.
 */
export function runUsageByMessage(
  runs: readonly ChatRun[] | undefined,
): Record<string, ChatRunUsage> {
  const usage: Record<string, ChatRunUsage> = {};
  for (const run of runs ?? []) {
    if (run.status === 'running' || run.status === 'waiting_approval') continue;
    if (run.usage) usage[messageIdOfRun(run.id)] = run.usage;
  }
  return usage;
}

const count = (value: number, one: string, many: string) =>
  `${value.toLocaleString('en-US')} ${value === 1 ? one : many}`;

/** The working time: tenths under ten seconds, whole seconds above. */
function seconds(value: number): string {
  return value < 10 ? `${value.toFixed(1)} s` : `${Math.round(value)} s`;
}

/** The share of the input tokens that came from the prompt cache, if any. */
function cached({ inputTokens, cachedInputTokens }: ChatRunUsage): string {
  if (
    !(
      inputTokens &&
      inputTokens > 0 &&
      cachedInputTokens &&
      cachedInputTokens > 0
    )
  ) {
    return '';
  }
  const percent = Math.round((cachedInputTokens / inputTokens) * 100);
  return ` (${Math.min(percent, 100)}% cached)`;
}

/**
 * The parts of the usage line, in order. The tokens are left out when the
 * model server did not report them.
 */
export function runUsageParts(usage: ChatRunUsage): string[] {
  return [
    count(usage.steps, 'step', 'steps'),
    count(usage.toolCalls, 'tool call', 'tool calls'),
    seconds(usage.elapsedSeconds),
    ...(usage.inputTokens !== undefined
      ? [
          `${count(usage.inputTokens, 'input token', 'input tokens')}${cached(
            usage,
          )}`,
        ]
      : []),
    ...(usage.outputTokens !== undefined
      ? [count(usage.outputTokens, 'output token', 'output tokens')]
      : []),
  ];
}
