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

import type {
  ExtractedMemoryCandidate,
  MemoryExtractionInput,
} from '../../domain/trustBoundary';
import type { MemoryTextGenerator } from '../ports';
import { parseExtractionJson } from './parseModelJson';
import {
  EXTRACTION_SYSTEM_PROMPT,
  buildExtractionUserPrompt,
  type ExtractionPrompts,
} from './prompt';

/** Asks a model for memory candidates. Runs without any text are skipped. */
export async function extractWithModel(
  textGenerator: MemoryTextGenerator,
  prompts: ExtractionPrompts,
  input: MemoryExtractionInput,
  options?: { signal?: AbortSignal },
): Promise<ExtractedMemoryCandidate[]> {
  if (input.userTexts.length === 0 && input.untrustedTexts.length === 0) {
    return [];
  }

  const text = await textGenerator.generateText({
    system: prompts.extractionPrompt ?? EXTRACTION_SYSTEM_PROMPT,
    prompt: buildExtractionUserPrompt(
      input,
      prompts.extractionInstructions,
      prompts.extractionPrompt,
    ),
    ...(options?.signal ? { signal: options.signal } : {}),
  });
  return parseExtractionJson(text, input.userTexts);
}
