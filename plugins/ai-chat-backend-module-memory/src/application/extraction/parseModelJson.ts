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
  MAX_MEMORY_CONTENT_CHARS,
  type MemorySource,
} from '../../domain/memory';
import {
  enforceSourceTrustBoundary,
  type ExtractedMemoryCandidate,
} from '../../domain/trustBoundary';

/**
 * Non-retryable error thrown when a memory extraction model returned valid JSON
 * that does not include a `memories` array. Carries only a fixed reason string
 * (never the model's raw response text).
 *
 * @internal
 */
export class ExtractionFormatError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(reason);
    this.name = 'ExtractionFormatError';
    this.reason = reason;
  }
}

/** Removes the `<think>` blocks that some models put around the answer. */
export function stripThinkBlocks(raw: string): string {
  return raw.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '').trim();
}

function tryParseJsonObject(text: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fall through to caller fallback strategies.
  }
  return undefined;
}

function extractBalancedJsonObject(
  text: string,
): Record<string, unknown> | undefined {
  let firstValid: Record<string, unknown> | undefined;

  for (let start = 0; start < text.length; start += 1) {
    if (text[start] !== '{') continue;

    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          const parsed = tryParseJsonObject(text.slice(start, i + 1));
          if (parsed) {
            if ('memories' in parsed) {
              return parsed;
            }
            if (!firstValid) {
              firstValid = parsed;
            }
          }
          start = i;
          break;
        }
      }
    }
  }

  return firstValid;
}

type ParsedExtractionPayload =
  | { empty: true }
  | {
      empty: false;
      payload: {
        memories?: unknown;
      };
    };

function parseExtractionPayload(raw: string): ParsedExtractionPayload {
  const trimmed = stripThinkBlocks(raw);
  if (!trimmed) return { empty: true };

  const unwrapped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  let directError: unknown;
  try {
    const direct: unknown = JSON.parse(unwrapped);
    if (direct && typeof direct === 'object') {
      if (Array.isArray(direct)) {
        return { empty: false, payload: {} };
      }
      return {
        empty: false,
        payload: direct as { memories?: unknown },
      };
    }
  } catch (err) {
    directError = err;
  }

  const fenceMatch = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(trimmed);
  if (fenceMatch?.[1]) {
    try {
      const fenced: unknown = JSON.parse(fenceMatch[1].trim());
      if (fenced && typeof fenced === 'object') {
        if (Array.isArray(fenced)) {
          return { empty: false, payload: {} };
        }
        return {
          empty: false,
          payload: fenced as { memories?: unknown },
        };
      }
    } catch {
      // Fall through to balanced JSON object scan.
    }
  }

  const extracted = extractBalancedJsonObject(trimmed);
  if (extracted) {
    return {
      empty: false,
      payload: extracted as { memories?: unknown },
    };
  }

  if (directError instanceof Error) {
    throw directError;
  }
  throw new SyntaxError(
    'Memory extraction response did not contain valid JSON',
  );
}

const MISSING_MEMORIES_ARRAY_REASON =
  'response JSON is missing a "memories" array';

export function parseExtractionJson(
  raw: string,
  userTexts: readonly string[],
): ExtractedMemoryCandidate[] {
  const result = parseExtractionPayload(raw);
  if (result.empty) return [];

  if (!Array.isArray(result.payload.memories)) {
    throw new ExtractionFormatError(MISSING_MEMORIES_ARRAY_REASON);
  }

  const candidates: ExtractedMemoryCandidate[] = [];
  for (const rawItem of result.payload.memories.slice(0, 10)) {
    const item = rawItem as
      | { content?: unknown; source?: unknown; quote?: unknown }
      | undefined;
    if (typeof item?.content !== 'string' || !item.content.trim()) continue;
    const source: MemorySource =
      item.source === 'stated' ? 'stated' : 'inferred';
    const quote =
      typeof item.quote === 'string' ? item.quote.trim() : undefined;
    candidates.push({
      content: item.content.trim().slice(0, MAX_MEMORY_CONTENT_CHARS),
      source,
      ...(quote ? { quote } : {}),
    });
  }

  return enforceSourceTrustBoundary(candidates, userTexts);
}
