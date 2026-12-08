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

import type { Principal } from '../../domain';
import type {
  AccessControl,
  ExpiredSessionCursor,
  ExpiredSessionEntry,
  ExpiredSessionRepository,
  ExpiredSessionStore,
} from '../ports';
import { collectPage, DEFAULT_LIST_LIMIT } from '../collectPage';
import { readableOwnRows } from '../sessionRead';

/** The expired sessions, and whether the backend keeps them at all. */
export type ExpiredSessionList = {
  /** `aiChat.retention.expired.store` is not `none`. */
  enabled: boolean;
  items: ExpiredSessionEntry[];
  /** The cursor of the next page; absent on the last one. */
  next?: ExpiredSessionCursor;
};

/**
 * The expired sessions of the signed-in user, the most recently removed
 * first (SE-07). Only the owner's own are listed; a share does not carry
 * over to an expired session. Empty when the backend keeps none. A session
 * that the policy does not let the caller read (`ai-chat.session.read`) is
 * left out. One page at a time: `DEFAULT_LIST_LIMIT` rows unless `limit` says
 * less, and `after` is the cursor of the page before. The cursor is the key
 * of the last row read, so a page can hold fewer rows than `limit`, even
 * none, and still have a `next`.
 */
export class ListExpiredSessions {
  constructor(
    private readonly deps: {
      access: AccessControl;
      expired?: {
        sessions: ExpiredSessionRepository;
        store: ExpiredSessionStore;
      };
    },
  ) {}

  async execute(input: {
    principal: Principal;
    limit?: number;
    after?: ExpiredSessionCursor;
  }): Promise<ExpiredSessionList> {
    const { expired } = this.deps;
    if (!expired) return { enabled: false, items: [] };
    const page = await collectPage<ExpiredSessionEntry, ExpiredSessionCursor>({
      limit: input.limit ?? DEFAULT_LIST_LIMIT,
      ...(input.after !== undefined && { after: input.after }),
      read: (after, count) =>
        expired.sessions.listByOwner(input.principal.userRef, {
          limit: count,
          ...(after !== undefined && { after }),
        }),
      keep: rows =>
        readableOwnRows(this.deps.access, input.principal, rows, entry => ({
          id: entry.sessionId,
          ownerRef: entry.ownerRef,
        })),
      cursorOf: entry => ({
        expiredAt: entry.expiredAt,
        sessionId: entry.sessionId,
      }),
    });
    return {
      enabled: true,
      items: page.items,
      ...(page.next !== undefined && { next: page.next }),
    };
  }
}
