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

import {
  LeaseLost,
  type Item,
  type ItemLog,
  type PageContext,
} from '@kwkevinchan/ai-chat-harness';
import {
  DEFAULT_AGENT_RUNTIME,
  type AgentRuntime,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  AgentNotFound,
  DelegatedReportInProgress,
  InsertNotSupported,
  RunNotFound,
  RunNotRunning,
  sanitizePageContext,
  type PageSnapshotSettings,
  type Principal,
} from '../../domain';
import {
  bindAttachments,
  toAttachmentRef,
  type ImageSettings,
} from '../attachments';
import {
  resolveReferences,
  type ReferenceInput,
  type ReferenceSettings,
} from '../references';
import { assertNotChildSession, assertOwnerCanRead } from '../sessionRead';
import type {
  AccessControl,
  AgentCatalog,
  AttachmentStore,
  EntityReader,
  Logger,
  RunRepository,
  SessionRepository,
} from '../ports';

/**
 * The user adds a message to the run that is running (IN-10). The message is
 * an item of the log; the loop reads the log at every step (D-18), so it
 * reads the message in its next model call. No run starts and no loop is
 * started: the request only writes, so it works on whichever backend gets it,
 * not only on the one that runs the loop.
 */
export class InsertMessage {
  constructor(
    private readonly deps: {
      sessions: SessionRepository;
      access: Pick<AccessControl, 'canReadSession'>;
      items: ItemLog;
      runs?: Pick<RunRepository, 'get'>;
      attachments: AttachmentStore;
      images: ImageSettings;
      entities: EntityReader;
      references: ReferenceSettings;
      pageSnapshot?: PageSnapshotSettings;
      agents?: Pick<AgentCatalog, 'agent'>;
      runtimes?: ReadonlyMap<string, AgentRuntime>;
      logger?: Logger;
    },
  ) {}

  /**
   * Returns the item that was written. Throws `NotSessionOwner`,
   * `ChildSessionReadOnly`, `DelegatedReportInProgress`, `InsertNotSupported`,
   * `RunNotRunning` (the run waits for an approval, has ended, is another run
   * or has no live lease), `InsertLimitReached`, or, for the images,
   * `ImagesNotSupported`, `TooManyAttachments`, `UnknownAttachment` or
   * `TooManyImageBytes` (the images of the messages of the run, with these,
   * are over the limit; checked in the transaction of the write), or
   * `TooManyReferences`.
   */
  async execute(input: {
    principal: Principal;
    sessionId: string;
    runId: string;
    text: string;
    attachmentIds?: string[];
    page?: PageContext;
    references?: ReferenceInput[];
  }): Promise<Item> {
    const { sessions, items } = this.deps;
    const session = await sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, input.principal);
    assertNotChildSession(session);
    if (this.deps.runs) {
      let targetRun;
      try {
        targetRun = await this.deps.runs.get(input.runId);
      } catch (error) {
        if (!(error instanceof RunNotFound)) throw error;
      }
      if (
        targetRun?.sessionId === session.id &&
        targetRun.runKind === 'delegated_report'
      ) {
        throw new DelegatedReportInProgress(targetRun.id);
      }
    }
    if (this.deps.agents && this.deps.runtimes) {
      let agent;
      try {
        agent = await this.deps.agents.agent(session.agentId);
      } catch (error) {
        if (!(error instanceof AgentNotFound)) throw error;
      }
      if (agent?.runtime && agent.runtime !== DEFAULT_AGENT_RUNTIME) {
        const runtime = this.deps.runtimes.get(agent.runtime);
        if (runtime?.capabilities?.insertMessage !== true) {
          throw new InsertNotSupported();
        }
      }
    }
    const attachments = await bindAttachments(
      this.deps,
      session.id,
      input.attachmentIds,
      session.agentId,
    );
    const references = await resolveReferences(
      this.deps,
      input.principal,
      input.references,
    );
    const page = sanitizePageContext(input.page, this.deps.pageSnapshot);
    try {
      // The owner of the lease is not checked: the host writes for the user,
      // and does not hold the lease of the run.
      const [item] = await items.append(
        session.id,
        [
          {
            kind: 'user_message',
            text: input.text,
            ...(attachments.length > 0 && {
              attachments: attachments.map(toAttachmentRef),
            }),
            ...(page && { page }),
            ...(references.length > 0 && { references }),
            delivery: 'inserted',
          },
        ],
        { runId: input.runId, leaseOwner: '' },
      );
      return item;
    } catch (error) {
      if (error instanceof LeaseLost) throw new RunNotRunning(input.runId);
      throw error;
    }
  }
}
