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

import type { Item } from '@kwkevinchan/ai-chat-harness';
import type { QueuedMessage, Run, Session } from '../../domain';

/**
 * What is kept of a session that the retention removes (SE-07, D-39): the
 * session, its runs, its items and its queued messages, as they were in the
 * transaction that deleted them. The shares and the bytes of the images are
 * not kept.
 */
export type ExpiredSession = {
  session: Session;
  runs: Run[];
  items: Item[];
  queue: QueuedMessage[];
  /** Descendant delegated sub-sessions archived alongside the root session. */
  childSessions?: Array<{
    session: Session;
    runs: Run[];
    items: Item[];
  }>;

  /** ISO 8601; when the retention removed the session. */
  expiredAt: string;
};

/** One expired session in the list of its owner; the content is in the store. */

export type ExpiredSessionEntry = {
  sessionId: string;
  ownerRef: string;
  agentId: string;
  title?: string;
  entityRef?: string;
  createdAt: string;
  updatedAt: string;
  expiredAt: string;

  /** Where `ExpiredSessionStore` keeps it. */
  objectKey: string;
};

/** The object store that holds the content of the expired sessions. */

export interface ExpiredSessionStore {
  /**
   * Writes one expired session and returns its key. Throws when it was not
   * written. `signal` aborts a write that is under way (the caller stopped
   * waiting for it), so it does not go on after the session was kept.
   */
  write(
    expired: ExpiredSession,
    options?: {
      signal?: AbortSignal;
    },
  ): Promise<string>;

  /** Undefined when there is no object at `key`. */
  read(key: string): Promise<ExpiredSession | undefined>;
}

/**
 * Where a page of `ExpiredSessionRepository.listByOwner` starts: the key of
 * the last row the caller has. The list is ordered by `expiredAt` (newest
 * first), then `sessionId`.
 */
export type ExpiredSessionCursor = {
  expiredAt: string;
  sessionId: string;
};

/** The list of the expired sessions; `SessionRepository.purgeExpired` adds to it. */

export interface ExpiredSessionRepository {
  /**
   * The expired sessions of an owner, the most recently removed first, then
   * by `sessionId`. `after` leaves out the rows up to that key.
   */
  listByOwner(
    ownerRef: string,
    opts?: {
      limit?: number;
      after?: ExpiredSessionCursor;
    },
  ): Promise<ExpiredSessionEntry[]>;
  get(sessionId: string): Promise<ExpiredSessionEntry | undefined>;
}
