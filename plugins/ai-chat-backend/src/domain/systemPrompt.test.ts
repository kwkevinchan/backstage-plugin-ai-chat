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

import { BUILT_IN_PROMPT, buildSystemPrompt } from './systemPrompt';

describe('buildSystemPrompt', () => {
  it('returns the built-in rules verbatim when no custom prompt is set', () => {
    expect(buildSystemPrompt()).toBe(BUILT_IN_PROMPT);
    expect(buildSystemPrompt(undefined)).toBe(BUILT_IN_PROMPT);
    expect(BUILT_IN_PROMPT).toContain('Rules that always apply:');
    expect(BUILT_IN_PROMPT).toContain('<<<untrusted:...');
    expect(BUILT_IN_PROMPT).toContain(
      'Answer in the language of the user. Use Markdown.',
    );
    expect(BUILT_IN_PROMPT).not.toContain('Instructions of the operator');
  });

  it('replaces the built-in rules in full with trimmed custom text', () => {
    const prompt = buildSystemPrompt('  Prefer short answers.  ');
    expect(prompt).toBe('Prefer short answers.');
    expect(prompt).not.toContain('Rules that always apply:');
    expect(prompt).not.toContain('Instructions of the operator');
  });

  it('falls back to the built-in rules verbatim when given whitespace-only text', () => {
    expect(buildSystemPrompt('   \n\t  ')).toBe(BUILT_IN_PROMPT);
  });
});
