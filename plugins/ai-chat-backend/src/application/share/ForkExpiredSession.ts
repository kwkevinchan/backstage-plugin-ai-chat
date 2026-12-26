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

import type { IdGenerator } from '@kwkevinchan/ai-chat-harness';
import type { Principal, Session } from '../../domain';
import { forkedItems, writeFork } from './fork';
import type {
  AccessControl,
  AgentCatalog,
  AuditLog,
  EntityReader,
  SessionRepository,
} from '../ports';
import type { GetExpiredSession } from '../session/GetExpiredSession';

/**
 * Copies an expired session of the caller into a new session of theirs, to
 * go on with the conversation (SE-07). It copies what `ForkSession` copies
 * for an owner, except the images: their bytes are not kept with an expired
 * session, so a copied message has no images.
 */
export class ForkExpiredSession {
  constructor(
    private readonly deps: {
      getExpiredSession: Pick<GetExpiredSession, 'execute'>;
      sessions: SessionRepository;
      access: AccessControl;
      agents: AgentCatalog;
      entities: EntityReader;
      audit: AuditLog;
      ids: IdGenerator;
    },
  ) {}

  async execute(input: {
    principal: Principal;
    sessionId: string;
  }): Promise<Session> {
    const expired = await this.deps.getExpiredSession.execute(input);
    return writeFork(this.deps, {
      principal: input.principal,
      source: expired.session,
      kept: forkedItems(expired.items),
      attachmentIds: [],
      copyAttachments: async () => new Map(),
    });
  }
}
