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

/**
 * The text of a message to copy: its text parts, or those at `indices`.
 */
export function rawTextOfParts(
  parts: ReadonlyArray<{ type: string; text?: string }>,
  indices?: readonly number[],
): string {
  const selected = indices ? indices.map(i => parts[i]) : parts;
  return selected
    .filter(
      (part): part is { type: 'text'; text: string } =>
        part?.type === 'text' &&
        typeof part.text === 'string' &&
        part.text.length > 0,
    )
    .map(part => part.text)
    .join('\n\n');
}
