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
  ExpiredSessionCursor,
  ExpiredSessionEntry,
  ExpiredSessionRepository,
} from '../../application/ports';

type ExpiredSessionRow = {
  session_id: string;
  owner_ref: string;
  agent_id: string;
  title: string | null;
  entity_ref: string | null;
  created_at: string;
  updated_at: string;
  expired_at: string;
  object_key: string;
};

/**
 * The list of the expired sessions in `expired_sessions` (SE-07). The rows
 * are written by `KnexSessionRepository.purgeExpired`, in the transaction
 * that deletes the session.
 */
export class KnexExpiredSessionRepository implements ExpiredSessionRepository {
  constructor(private readonly knex: Knex) {}

  async listByOwner(
    ownerRef: string,
    opts: { limit?: number; after?: ExpiredSessionCursor } = {},
  ): Promise<ExpiredSessionEntry[]> {
    const query = this.knex<ExpiredSessionRow>('expired_sessions').where({
      owner_ref: ownerRef,
    });
    if (opts.after) {
      const { expiredAt, sessionId } = opts.after;
      query.where(rest =>
        rest
          .where('expired_at', '<', expiredAt)
          .orWhere(tie =>
            tie
              .where('expired_at', expiredAt)
              .andWhere('session_id', '>', sessionId),
          ),
      );
    }
    query.orderBy([
      { column: 'expired_at', order: 'desc' },
      { column: 'session_id', order: 'asc' },
    ]);
    if (opts.limit !== undefined) query.limit(opts.limit);
    return (await query).map(toEntry);
  }

  async get(sessionId: string): Promise<ExpiredSessionEntry | undefined> {
    const row = await this.knex<ExpiredSessionRow>('expired_sessions')
      .where({ session_id: sessionId })
      .first();
    return row && toEntry(row);
  }
}

function toEntry(row: ExpiredSessionRow): ExpiredSessionEntry {
  return {
    sessionId: row.session_id,
    ownerRef: row.owner_ref,
    agentId: row.agent_id,
    ...(row.title !== null && { title: row.title }),
    ...(row.entity_ref !== null && { entityRef: row.entity_ref }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    expiredAt: row.expired_at,
    objectKey: row.object_key,
  };
}
