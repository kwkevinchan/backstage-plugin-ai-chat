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

import type { Item, ItemDraft } from '@kwkevinchan/ai-chat-harness';
import type { NewSession, Session, SessionPatch } from '../../domain';
import type { ExpiredSession } from './ExpiredSessions';

/**
 * Where a page of `listByOwner` starts: the key of the last row the caller
 * has. The list is ordered by `pinned` (pinned first), `updatedAt` (newest
 * first), then `id`.
 */
export type SessionListCursor = {
  pinned: boolean;
  updatedAt: string;
  id: string;
};

/** Where the sessions are kept. */

export interface SessionRepository {
  /** Makes a session with a new id and an empty log. */
  create(input: NewSession): Promise<Session>;

  /**
   * Writes initial copied items into a newly forked session (no run fence),
   * assigning consecutive sequence numbers starting at 1 and marking any
   * referenced attachments as used.
   */
  seedItems(sessionId: string, drafts: ItemDraft[]): Promise<Item[]>;

  /** Throws `SessionNotFound` when there is none. */
  get(sessionId: string): Promise<Session>;

  /**
   * The sessions of an owner. Pinned ones come first, then the most recently
   * updated, then `id`. Archived ones are left out unless `includeArchived`
   * is set. `query` keeps the sessions whose title contains it, with both
   * sides of the match passed through SQL `lower()`. A session with no title
   * is left out. `%` and `_` match themselves. `entityRef` keeps the
   * sessions bound to that entity, compared as stored (normalized, see
   * `normalizeEntityRef`). `after` leaves out the rows up to that key, so a
   * list is read in pages with `limit`.
   */
  listByOwner(
    ownerRef: string,
    opts?: {
      includeArchived?: boolean;
      limit?: number;
      after?: SessionListCursor;
      query?: string;
      entityRef?: string;
      agentId?: string;
      /**
       * `updated` lists the most recently updated first, pinned or not, and
       * takes no `after`. `pinned` (the default) puts the pinned ones first.
       */
      order?: 'pinned' | 'updated';
    },
  ): Promise<Session[]>;

  /** The sessions among `ids` that the owner owns, archived ones too. */
  listByIds(ownerRef: string, ids: readonly string[]): Promise<Session[]>;

  /**
   * Binds the session to the entity, only while it is bound to none (SE-02):
   * a binding never changes. Returns whether this call wrote it; of two calls
   * at the same time, one does. A session that does not exist returns false.
   */
  bindEntityIfUnbound(sessionId: string, entityRef: string): Promise<boolean>;

  /** Throws `SessionNotFound` when there is none. */
  update(sessionId: string, patch: SessionPatch): Promise<Session>;

  /**
   * Sets the title only while it is still empty, so a title the user set in
   * the meantime is kept. Returns whether this call wrote it. A session that
   * does not exist returns false.
   */
  setTitleIfAbsent(sessionId: string, title: string): Promise<boolean>;

  /**
   * Deletes the session with its runs and items. Throws `SessionNotFound`
   * when there is none, and `RunAlreadyActive` when it has a run that has not
   * ended.
   */
  delete(sessionId: string): Promise<void>;

  /**
   * Deletes sessions whose last change is strictly before `olderThan`, except
   * a session with a run that has not ended. Returns how many were deleted.
   * On PostgreSQL, a row another transaction holds is skipped, so two calls
   * at the same time do not delete one session twice and do not wait on each
   * other. A session whose delete fails is logged and left in place; the
   * others are still deleted.
   *
   * With `keep`, each session is first read and given to `keep` while its
   * rows are locked, in the transaction that deletes it (SE-07). The session
   * is deleted only after `keep` resolved, and the key it resolved with goes
   * to the list of the expired sessions in the same transaction. When `keep`
   * throws, the session stays for the next purge.
   */
  purgeExpired(
    olderThan: Date,
    keep?: (expired: ExpiredSession) => Promise<string>,
    onResult?: (result: 'ok' | 'failed') => void,
  ): Promise<number>;
}
