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

import type { Knex } from 'knex';
import type {
  MemoryKind,
  MemoryRecord,
  MemorySource,
} from '../../domain/memory';
import { buildMemorySearchTokens } from '../../domain/searchTokens';

export const TABLE = 'ai_chat_user_memories';

export interface MemoryRow {
  id: string;
  user_ref: string;
  content: string;
  source: MemorySource;
  kind: MemoryKind;
  pinned: boolean;
  created_at: Date | string;
  last_used_at: Date | string;
  expires_at: Date | string | null;
  use_count: number;
  source_session_id: string | null;
  source_run_id: string | null;
  merged_from_ids: string;
}

export function parseMergedIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string')
      : [];
  } catch {
    return [];
  }
}

export function rowToRecord(row: MemoryRow): MemoryRecord {
  return {
    id: row.id,
    userRef: row.user_ref,
    content: row.content,
    source: row.source,
    kind: row.kind,
    pinned: Boolean(row.pinned),
    createdAt: new Date(row.created_at),
    lastUsedAt: new Date(row.last_used_at),
    ...(row.expires_at ? { expiresAt: new Date(row.expires_at) } : {}),
    useCount: Number(row.use_count ?? 0),
    ...(row.source_session_id
      ? { sourceSessionId: row.source_session_id }
      : {}),
    ...(row.source_run_id ? { sourceRunId: row.source_run_id } : {}),
    mergedFromIds: parseMergedIds(row.merged_from_ids),
  };
}

/** Formats a numeric embedding vector as a PostgreSQL `vector` literal. */
export function formatVectorLiteral(vector: readonly number[]): string {
  return `[${vector.join(',')}]`;
}

/**
 * The columns that depend on the content of a memory. `vectorSchema` is the
 * quoted schema of the `pgvector` extension, needed to write an embedding.
 */
export function contentColumns(
  db: Knex,
  content: string,
  embedding?: readonly number[] | null,
  vectorSchema?: string,
) {
  const searchTokens = buildMemorySearchTokens(content);
  return {
    content,
    search_tokens: searchTokens,
    search_tsv: db.raw("to_tsvector('simple', ?)", [searchTokens]),
    ...(embedding !== undefined
      ? {
          embedding:
            embedding === null
              ? null
              : db.raw(
                  vectorSchema ? `?::${vectorSchema}.vector` : '?::vector',
                  [formatVectorLiteral(embedding)],
                ),
        }
      : {}),
  };
}
