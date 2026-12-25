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

// This test reads the reference documentation in Node, never at runtime.
// eslint-disable-next-line no-restricted-imports
import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
  PAGE_SNAPSHOT_NOTICE,
  REFERENCES_NOTICE,
  SUMMARY_LABEL,
  SUMMARY_NOTICE,
  TOOL_DIRECTORY_NOTICE,
  TOOL_DIRECTORY_USAGE,
} from '../domain/modelInput/notices';
import {
  SUMMARY_PROMPT,
  UNTRUSTED_OUTPUT_NOTICE,
} from '../domain/modelInput/types';
import { CONTEXT_NOTICE } from './steps/contextProviders';
import { SKILL_TRUST_NOTICE } from './steps/skills';

const REPO_ROOT = resolve(__dirname, '../../../..');

const DOC_FILES = [
  'docs/reference/built-in-prompts.md',
  'docs/zh-TW/reference/built-in-prompts.md',
] as const;

const EXPECTED_HARNESS_PROMPTS: Record<string, string> = {
  toolResultNotice: UNTRUSTED_OUTPUT_NOTICE,
  skillToolNotice: SKILL_TRUST_NOTICE,
  contextProvidersNotice: CONTEXT_NOTICE,
  pageNotice: PAGE_SNAPSHOT_NOTICE,
  referencesNotice: REFERENCES_NOTICE,
  summaryNotice: SUMMARY_NOTICE,
  summaryLabel: SUMMARY_LABEL,
  toolDirectoryNotice: TOOL_DIRECTORY_NOTICE,
  toolDirectoryUsage: TOOL_DIRECTORY_USAGE,
  summary: SUMMARY_PROMPT,
};

function extractTaggedPrompt(markdown: string, key: string): string {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `<!--\\s*prompt:${escaped}\\s*-->\\s*\\n+` +
      '(`{3,4})text\\n([\\s\\S]*?)\\n\\1',
  );
  const match = markdown.match(pattern);
  if (!match) {
    throw new Error(`Missing <!-- prompt:${key} --> text block`);
  }
  return match[2];
}

describe('built-in-prompts.md matches harness prompt constants', () => {
  for (const relPath of DOC_FILES) {
    const markdown = readFileSync(resolve(REPO_ROOT, relPath), 'utf8');

    it.each(Object.entries(EXPECTED_HARNESS_PROMPTS))(
      `${relPath}: %s matches code verbatim`,
      (key, expected) => {
        expect(extractTaggedPrompt(markdown, key)).toBe(expected);
      },
    );
  }
});
