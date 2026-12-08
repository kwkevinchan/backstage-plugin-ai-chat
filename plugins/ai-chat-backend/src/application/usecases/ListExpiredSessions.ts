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
  ExpiredSessionEntry,
  ExpiredSessionRepository,
  ExpiredSessionStore,
} from '../ports';
import { readableOwnRows } from '../sessionRead';

/** The expired sessions, and whether the backend keeps them at all. */
export type ExpiredSessionList = {
  /** `aiChat.retention.expired.store` is not `none`. */
  enabled: boolean;
  items: ExpiredSessionEntry[];
};

/**
 * The expired sessions of the signed-in user, the most recently removed
 * first (SE-07). Only the owner's own are listed; a share does not carry
 * over to an expired session. Empty when the backend keeps none. A session
 * that the policy does not let the caller read (`ai-chat.session.read`) is
 * left out.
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
  }): Promise<ExpiredSessionList> {
    const { expired } = this.deps;
    if (!expired) return { enabled: false, items: [] };
    const entries = await expired.sessions.listByOwner(
      input.principal.userRef,
      { ...(input.limit !== undefined && { limit: input.limit }) },
    );
    return {
      enabled: true,
      items: await readableOwnRows(
        this.deps.access,
        input.principal,
        entries,
        entry => ({ id: entry.sessionId, ownerRef: entry.ownerRef }),
      ),
    };
  }
}
