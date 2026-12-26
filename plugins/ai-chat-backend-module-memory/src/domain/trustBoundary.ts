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

import { type Item } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { MAX_MEMORY_CONTENT_CHARS, type MemorySource } from './memory';
import { tokenizeForMemory } from './searchTokens';

/**
 * Candidate personal memory produced by a {@link MemoryExtractor}.
 *
 * @public
 */
export interface ExtractedMemoryCandidate {
  content: string;
  source: MemorySource;
  /**
   * Verbatim quote from the user's own typed message supporting a `stated`
   * memory. Required for `source: 'stated'` to survive trust-boundary checks.
   */
  quote?: string;
}

/**
 * Input passed to {@link MemoryExtractor.extract}, with trusted user-typed
 * text separated from untrusted content (tool outputs, pasted references,
 * page snapshots, and agent replies).
 *
 * @public
 */
export interface MemoryExtractionInput {
  userTexts: readonly string[];
  untrustedTexts: readonly string[];
}

/**
 * Partitions Session Items into trusted user-typed messages (`user_message.text`)
 * and untrusted content (`references`, `page`, `agent_message`, `tool_result`).
 *
 * Only `user_message.text` may ever produce `source: 'stated'`; everything else
 * is untrusted and can at most produce `source: 'inferred'`.
 *
 * @public
 */
export function partitionRunItemsForExtraction(
  items: readonly Item[],
): MemoryExtractionInput {
  const userTexts: string[] = [];
  const untrustedTexts: string[] = [];

  for (const item of items) {
    if (item.kind === 'user_message') {
      if (typeof item.text === 'string' && item.text.trim()) {
        userTexts.push(item.text.trim());
      }
      if (Array.isArray(item.references)) {
        for (const ref of item.references) {
          if (ref && typeof ref === 'object') {
            untrustedTexts.push(JSON.stringify(ref));
          }
        }
      }
      if (item.page && typeof item.page === 'object') {
        if (
          typeof item.page.snapshot === 'string' &&
          item.page.snapshot.trim()
        ) {
          untrustedTexts.push(item.page.snapshot.trim());
        }
      }
      continue;
    }

    if (item.kind === 'agent_message') {
      if (typeof item.text === 'string' && item.text.trim()) {
        untrustedTexts.push(item.text.trim());
      }
      continue;
    }

    if (item.kind === 'tool_result') {
      const record = item as unknown as Record<string, unknown>;
      if (typeof record.output === 'string' && record.output.trim()) {
        untrustedTexts.push(record.output.trim());
      } else if (record.output !== undefined && record.output !== null) {
        untrustedTexts.push(JSON.stringify(record.output));
      }
    }
  }

  return { userTexts, untrustedTexts };
}

function normalizeWhitespace(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Enforces the trust boundary on extracted candidates: a candidate may keep
 * `source: 'stated'` ONLY when:
 * 1. `quote` is a non-empty verbatim substring of one of the user's own typed
 *    `userTexts` (after whitespace/case normalization), AND
 * 2. Every searchable token in `candidate.content` appears in `quote`.
 *
 * Otherwise `source` is downgraded to `'inferred'`. This prevents prompt
 * injection from tool outputs, references, or agent replies from creating
 * auto-promoted long-term memories even when tokens overlap the user's question.
 *
 * @public
 */
export function enforceSourceTrustBoundary(
  candidates: readonly ExtractedMemoryCandidate[],
  userTexts: readonly string[],
): ExtractedMemoryCandidate[] {
  const normalizedUserTexts = userTexts
    .map(normalizeWhitespace)
    .filter(Boolean);

  const out: ExtractedMemoryCandidate[] = [];
  for (const candidate of candidates) {
    const content = candidate.content.trim();
    if (!content) continue;

    if (candidate.source !== 'stated') {
      out.push({ content, source: 'inferred' });
      continue;
    }

    const quote =
      typeof candidate.quote === 'string'
        ? normalizeWhitespace(candidate.quote)
        : '';
    if (
      !quote ||
      !normalizedUserTexts.some(userText => userText.includes(quote))
    ) {
      out.push({ content, source: 'inferred' });
      continue;
    }

    const quoteTokenSet = new Set(tokenizeForMemory(quote));
    const candTokens = Array.from(new Set(tokenizeForMemory(content)));
    const allInQuote =
      candTokens.length > 0 && candTokens.every(t => quoteTokenSet.has(t));

    if (allInQuote) {
      const verbatimQuote = candidate
        .quote!.trim()
        .slice(0, MAX_MEMORY_CONTENT_CHARS);
      out.push({
        content: verbatimQuote,
        source: 'stated',
        quote: verbatimQuote,
      });
    } else {
      out.push({ content, source: 'inferred' });
    }
  }
  return out;
}
