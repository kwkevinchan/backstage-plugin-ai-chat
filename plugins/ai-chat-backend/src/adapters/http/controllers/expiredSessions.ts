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

import type {
  ChatExpiredSession,
  ChatExpiredSessionList,
  ChatSession,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type {
  ForkExpiredSession,
  GetExpiredSession,
  ListExpiredSessions,
} from '../../../application';
import type { Principal } from '../../../domain';
import { encodeExpiredSessionCursor } from '../listCursor';
import {
  toChatExpiredSession,
  toChatExpiredSessionSummary,
  toChatSession,
} from '../presenters/session';
import { expiredListQuery } from '../schemas/expiredSessions';
import { parse } from '../schemas/parse';

export type ExpiredSessionUseCases = {
  listExpiredSessions: Pick<ListExpiredSessions, 'execute'>;
  getExpiredSession: Pick<GetExpiredSession, 'execute'>;
  forkExpiredSession: Pick<ForkExpiredSession, 'execute'>;
};

/** The expired sessions; each one only for its owner (SE-07). */
export class ExpiredSessionsController {
  constructor(private readonly useCases: ExpiredSessionUseCases) {}

  /** `GET /expired-sessions` */
  async list(
    principal: Principal,
    query: unknown,
  ): Promise<ChatExpiredSessionList> {
    const { limit, cursor } = parse(expiredListQuery, query);
    const list = await this.useCases.listExpiredSessions.execute({
      principal,
      ...(limit !== undefined && { limit }),
      ...(cursor !== undefined && { after: cursor }),
    });
    return {
      enabled: list.enabled,
      items: list.items.map(toChatExpiredSessionSummary),
      ...(list.next !== undefined && {
        nextCursor: encodeExpiredSessionCursor(list.next),
      }),
    };
  }

  /** `GET /expired-sessions/:id` */
  async get(
    principal: Principal,
    sessionId: string,
  ): Promise<ChatExpiredSession> {
    return toChatExpiredSession(
      await this.useCases.getExpiredSession.execute({ principal, sessionId }),
    );
  }

  /** `POST /expired-sessions/:id/fork` */
  async fork(principal: Principal, sessionId: string): Promise<ChatSession> {
    return toChatSession(
      await this.useCases.forkExpiredSession.execute({ principal, sessionId }),
    );
  }
}
