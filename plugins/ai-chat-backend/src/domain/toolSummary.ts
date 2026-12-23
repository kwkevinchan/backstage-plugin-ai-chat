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

/** The longest summary of a tool that the drafting model gets. */
export const MAX_TOOL_SUMMARY_LENGTH = 200;

/** A full stop after `e.g.` or `i.e.` does not end a sentence. */
const SENTENCE_END = /(?<!\b(?:e\.g|i\.e))[.!?](?=\s|$)|[。！？]/i;

/** The title and the first sentence of the description, on one line. */
export function summarizeTool(title: string, description: string): string {
  const [paragraph] = description.trim().split(/\n\s*\n/);
  const text = toOneLine(paragraph);
  const end = SENTENCE_END.exec(text);
  const sentence = end ? text.slice(0, end.index + 1) : text;
  const summary = [toOneLine(title), sentence].filter(Boolean).join(': ');
  const characters = [...summary];
  if (characters.length <= MAX_TOOL_SUMMARY_LENGTH) return summary;
  return `${characters
    .slice(0, MAX_TOOL_SUMMARY_LENGTH - 1)
    .join('')
    .trimEnd()}…`;
}

export function toOneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}
