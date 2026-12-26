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

import { MAX_MEMORY_CONTENT_CHARS } from '../../domain/memory';
import {
  enforceSourceTrustBoundary,
  type ExtractedMemoryCandidate,
  type MemoryExtractionInput,
} from '../../domain/trustBoundary';
import type { MemoryExtractor } from '../ports';

const STATED_PATTERNS = [
  /^(?:please\s+)?remember\s+that\b/i,
  /\b(?:i prefer|my preference is)\b/i,
  /(?:^請記住|^記住我|我偏好|我習慣)/,
];

/**
 * Local deterministic fallback extractor used when `aiChat.memory.extractionModel`
 * is not configured. Extracts explicit user preference statements from
 * `userTexts` as `stated` and never promotes `untrustedTexts` to `stated`.
 *
 * @public
 */
export class HeuristicMemoryExtractor implements MemoryExtractor {
  async extract(
    input: MemoryExtractionInput,
  ): Promise<ExtractedMemoryCandidate[]> {
    const candidates: ExtractedMemoryCandidate[] = [];
    for (const text of input.userTexts) {
      const trimmed = text.trim();
      if (!trimmed) continue;
      if (STATED_PATTERNS.some(re => re.test(trimmed))) {
        const content = trimmed.slice(0, MAX_MEMORY_CONTENT_CHARS);
        candidates.push({
          content,
          source: 'stated',
          quote: content,
        });
      }
    }
    return enforceSourceTrustBoundary(candidates, input.userTexts);
  }
}
