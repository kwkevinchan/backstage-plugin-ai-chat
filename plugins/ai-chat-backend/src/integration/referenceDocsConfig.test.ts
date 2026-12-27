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

import { mockServices } from '@backstage/backend-test-utils';
import type { JsonObject } from '@backstage/types';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { parse } from 'yaml';
import { ConfigAgentCatalog } from '../adapters/backstage/ConfigAgentCatalog';
import { readAiChatConfig } from '../config';

describe('the configuration in the reference docs', () => {
  // The first YAML block of each configuration reference is the example of the
  // settings. It is what a reader pastes, so the backend has to accept it.
  const docFile = (name: string) =>
    readFileSync(resolve(__dirname, '../../../..', name), 'utf8');
  const mergedExamplesOf = (text: string): JsonObject => {
    const merged: JsonObject = {};
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      if (!/^\s*```yaml\s*$/.test(lines[i])) continue;
      let prev = i - 1;
      while (prev >= 0 && lines[prev].trim() === '') prev -= 1;
      const skipped =
        prev >= 0 && lines[prev].trim() === '<!-- check-docs: skip-config -->';
      const start = i + 1;
      let end = start;
      while (end < lines.length && !/^\s*```\s*$/.test(lines[end])) end += 1;
      i = end;
      if (skipped) continue;
      const rawYaml = lines
        .slice(start, end)
        .join('\n')
        .replace(/\$\{[A-Z0-9_]+\}/g, 'x'.repeat(32));
      const parsed = parse(rawYaml) as {
        aiChat?: JsonObject;
      };
      if (parsed?.aiChat) {
        Object.assign(merged, parsed.aiChat);
      }
    }
    return { aiChat: merged };
  };

  it.each([
    'docs/reference/configuration.md',
    'docs/zh-TW/reference/configuration.md',
  ])('is accepted by the backend: %s', async docPath => {
    const data = mergedExamplesOf(docFile(docPath));
    const root = mockServices.rootConfig({ data });
    const logger = mockServices.logger.mock();

    const config = readAiChatConfig(root);
    expect(config).toMatchObject({
      llm: { model: 'gpt-4o-mini', images: false },
      maxSteps: 10,
      maxToolCallsPerRun: 30,
      runTimeoutSeconds: 300,
      approvalTimeoutSeconds: 86400,
      context: { tokenBudget: 100000, keepRecentSteps: 6 },
      input: {
        insertMaxPerRun: 5,
        queueMaxMessages: 5,
        references: { maxPerMessage: 5 },
        pageSnapshot: { enabled: true, maxChars: 6000 },
        images: {
          maxPerMessage: 4,
          maxBytes: 5242880,
          maxBytesPerInput: 20971520,
          maxPendingPerSession: 12,
          tokensPerImage: 1600,
        },
      },
      maxToolOutputChars: 20000,
      sharing: {
        live: { enabled: true, defaultHours: 24, maxHours: 72 },
        signedInUsers: { enabled: true },
        recipients: [
          { kind: 'User' },
          {
            kind: 'Group',
            filter: { 'spec.type': { $in: ['team', 'department'] } },
          },
          { kind: 'System' },
        ],
      },
      retentionDays: 90,
      quickPrompts: [
        {
          title: 'Find service owner',
          description: 'Look up who owns a Backstage component and its links.',
          prompt: 'Who owns the payments service and where is its runbook?',
          category: 'Catalog',
        },
      ],
    });
    const catalog = new ConfigAgentCatalog(
      root,
      logger,
      [],
      new Set(['code-review']),
      new Set(['default', 'fast']),
      new Set(['a2a']),
    );
    expect((await catalog.toolsets()).map(t => t.id)).toEqual(
      expect.arrayContaining(['catalog', 'kubernetes']),
    );
    expect((await catalog.policy()).byTool).toMatchObject({
      'catalog:get-catalog-entity': 'allow',
      'k8s:delete-pod': 'deny',
    });
    const reviewer = await catalog.agent('reviewer');
    expect(reviewer.title).toBe('Code reviewer');
    expect(reviewer.systemPrompt).not.toContain('Rules that always apply');
    expect(reviewer.toolsets).toEqual(['catalog']);
    expect(reviewer.skills).toEqual(['code-review']);
    expect(reviewer.model).toBe('fast');
    expect(reviewer.planning).toBe('required');
    const supportBot = await catalog.agent('support-bot');
    expect(supportBot.title).toBe('Support bot');
    expect(supportBot.runtime).toBe('a2a');
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
