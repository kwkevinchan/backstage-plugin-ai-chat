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

import { ExpiredSessionNotFound, type Principal } from '../../domain';
import type {
  ExpiredSession,
  ExpiredSessionRepository,
  ExpiredSessionStore,
} from '../ports';

/**
 * One expired session of the signed-in user, read from the store (SE-07). It
 * is read-only: nothing can be sent to it. `ExpiredSessionNotFound` when it
 * does not exist, is not the caller's, its object is gone, or the backend
 * keeps none; a sharee of the session before it expired gets the same.
 */
export class GetExpiredSession {
  constructor(
    private readonly deps: {
      expired?: {
        sessions: ExpiredSessionRepository;
        store: ExpiredSessionStore;
      };
    },
  ) {}

  async execute(input: {
    principal: Principal;
    sessionId: string;
  }): Promise<ExpiredSession> {
    const { expired } = this.deps;
    if (!expired) throw new ExpiredSessionNotFound(input.sessionId);
    const entry = await expired.sessions.get(input.sessionId);
    if (!entry || entry.ownerRef !== input.principal.userRef) {
      throw new ExpiredSessionNotFound(input.sessionId);
    }
    const content = await expired.store.read(entry.objectKey);
    if (!content || content.session.ownerRef !== input.principal.userRef) {
      throw new ExpiredSessionNotFound(input.sessionId);
    }
    return content;
  }
}
