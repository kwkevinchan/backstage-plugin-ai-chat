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

import type { Clock, IdGenerator, ItemLog } from '@kwkevinchan/ai-chat-harness';
import type { Principal, Session } from '../../domain';
import { forkedAttachmentIds, forkedItems, writeFork } from '../fork';
import type {
  AccessControl,
  AgentCatalog,
  AttachmentStore,
  AuditLog,
  EntityReader,
  SessionRepository,
  ShareRepository,
} from '../ports';
import {
  assertNotChildSession,
  authorizeRead,
  shareeView,
} from '../sessionRead';

/**
 * Copies a session the caller may read into a new session owned by the caller
 * (SH-04, SH-06, IN-19).
 *
 * Only `user_message`, `agent_message`, and `plan_update` items within the
 * caller's visible scope are copied. Tool calls, tool outputs, approvals,
 * summaries, reasoning, notes, queued messages, and shares are never copied.
 * Images on copied `user_message` items are duplicated into the new session
 * with new ids owned by the caller.
 */
export class ForkSession {
  constructor(
    private readonly deps: {
      sessions: SessionRepository;
      items: ItemLog;
      attachments: AttachmentStore;
      shares: ShareRepository;
      access: AccessControl;
      agents: AgentCatalog;
      entities: EntityReader;
      audit: AuditLog;
      clock: Clock;
      ids: IdGenerator;
    },
  ) {}

  async execute(input: {
    principal: Principal;
    sessionId: string;
    upToSeq?: number;
  }): Promise<Session> {
    const reader = await authorizeRead(
      this.deps,
      input.sessionId,
      input.principal,
    );
    const source = reader.session;
    assertNotChildSession(source);
    const visible = reader.isOwner
      ? await this.deps.items.read(source.id)
      : (await shareeView(this.deps, source, input.principal, reader.shares))
          .visible;
    const scoped =
      input.upToSeq === undefined
        ? visible
        : visible.filter(item => item.seq <= input.upToSeq!);
    const kept = forkedItems(scoped);
    const attachmentIds = forkedAttachmentIds(kept);
    return writeFork(this.deps, {
      principal: input.principal,
      source,
      kept,
      attachmentIds,
      copyAttachments: forkedId =>
        this.deps.attachments.copy({
          fromSessionId: source.id,
          toSessionId: forkedId,
          ownerRef: input.principal.userRef,
          ids: attachmentIds,
        }),
    });
  }
}
