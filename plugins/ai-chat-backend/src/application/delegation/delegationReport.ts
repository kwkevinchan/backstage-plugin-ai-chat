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

/** What the prompt cache did, when the workflow reports it. */
function cacheMetrics({
  inputTokens,
  cachedInputTokens,
  cacheWriteTokens,
}: {
  inputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteTokens?: number;
}): string[] {
  const metrics: string[] = [];
  if (inputTokens && inputTokens > 0 && cachedInputTokens! > 0) {
    const percent = Math.round((cachedInputTokens! / inputTokens) * 100);
    metrics.push(`cache hit: ${Math.min(percent, 100)}%`);
  }
  if (cacheWriteTokens! > 0) {
    metrics.push(`cache write tokens: ${cacheWriteTokens}`);
  }
  return metrics;
}

/** The text of the report, as a message of the assistant in Markdown. */
export function formatDelegationReport(input: {
  goal: string;
  status: string;
  summary: string;
  reason?: string;
  workspaceId?: string;
  usedTokens?: number;
  inputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteTokens?: number;
  toolCalls?: number;
  lostWorktreeStepId?: string;
  steps?: Array<{
    stepId: string;
    title: string;
    kind?: string;
    entityRef?: string;
    status: string;
    summary?: string;
    error?: string;
  }>;
}): string {
  const lines: string[] = [
    `### Delegation ${input.status}: ${input.goal}`,
    '',
    input.summary.trim() ||
      `Delegation finished with status \`${input.status}\`.`,
  ];
  if (input.reason) {
    lines.push('', `Reason: ${input.reason}`);
  }
  if (input.workspaceId) {
    lines.push('', `Workspace: \`${input.workspaceId}\``);
  }
  if (input.lostWorktreeStepId) {
    lines.push(
      '',
      `Note: workspace worktree was unavailable at step \`${input.lostWorktreeStepId}\`.`,
    );
  }
  if (input.steps && input.steps.length > 0) {
    lines.push('', '#### Steps');
    for (const step of input.steps) {
      let detail = '';
      if (step.error) {
        detail = ` — ${step.error}`;
      } else if (step.summary) {
        detail = ` — ${step.summary}`;
      }
      lines.push(`- **${step.title}** (\`${step.status}\`)${detail}`);
    }
  }
  const metrics: string[] = [];
  if (typeof input.usedTokens === 'number') {
    metrics.push(`tokens: ${input.usedTokens}`);
  }
  if (typeof input.toolCalls === 'number') {
    metrics.push(`tool calls: ${input.toolCalls}`);
  }
  metrics.push(...cacheMetrics(input));
  if (metrics.length > 0) {
    lines.push('', `Usage: ${metrics.join(', ')}`);
  }
  return lines.join('\n');
}
