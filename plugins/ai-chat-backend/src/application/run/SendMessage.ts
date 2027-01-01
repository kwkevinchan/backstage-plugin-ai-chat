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

import type { ModelCatalog } from '../models/ModelCatalog';
import {
  CONTEXT_PROVIDER_TIMEOUT_MS,
  type Clock,
  type ItemLog,
  type PageContext,
  type ReasoningEffort,
  type ToolGateway,
} from '@kwkevinchan/ai-chat-harness';
import type { AgentRuntime } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  type PageSnapshotSettings,
  type Principal,
  type RunPolicy,
  type Session,
} from '../../domain';
import {
  buildRunRequest,
  minimalRunPage,
  resolveRunModel,
  type RunSettings,
} from './buildRunRequest';
import { readableEntityRef } from '../page/entityContext';
import {
  resolvePageContextForMessage,
  type PageContextSettings,
} from '../page/pageContext';
import {
  resolveReferences,
  type ReferenceInput,
  type ReferenceSettings,
} from '../page/references';
import { assertOwnerCanRead } from '../session/sessionRead';
import { withTimeout } from '../abort';
import type { ActivityNotifier } from './notifyActivity';
import { launchRun } from './launchRun';
import type { RunSlot } from './runSlots';
import type { RunHandle, RunSupervisor } from './RunSupervisor';
import {
  bindAttachments,
  toAttachmentRef,
  type ImageSettings,
} from '../attachments/attachments';
import type {
  AccessControl,
  AgentCatalog,
  AttachmentStore,
  AuditLog,
  EntityReader,
  Logger,
  RunRepository,
  SessionRepository,
} from '../ports';
import { assertNotDelegated } from '../delegation/checks';

/**
 * The message of the user starts a run, and the loop works on it in the
 * background (H-01, D-16).
 */
export class SendMessage {
  constructor(
    private readonly deps: {
      sessions: SessionRepository;
      access: Pick<AccessControl, 'canReadSession'>;
      runs: RunRepository;
      items: ItemLog;
      supervisor: RunSupervisor;
      agents: AgentCatalog;
      models: ModelCatalog;
      clock: Clock;
      settings: RunSettings;
      attachments: AttachmentStore;
      images: ImageSettings;
      entities: EntityReader;
      references: ReferenceSettings;
      pageSnapshot?: PageSnapshotSettings;
      pageContext?: PageContextSettings;
      tools?: Pick<ToolGateway, 'list'>;
      audit: AuditLog;
      runtimes?: ReadonlyMap<string, AgentRuntime>;
      notify?: ActivityNotifier;
      logger?: Logger;
    },
  ) {}

  /**
   * Throws `NotSessionOwner`, `RunAlreadyActive` (H-03), `ShuttingDown`,
   * `BackendBusy` (this backend runs as many runs as it may), or,
   * for the images, `ImagesNotSupported`, `TooManyAttachments` or
   * `UnknownAttachment`, or `TooManyReferences`, or `ModelNotAllowed` /
   * `ReasoningNotSupported` / `ModelSelectionNotSupported` (nothing is written
   * then, and no run starts). The entities of the references are read before
   * the run starts.
   * The run comes first: the message of the user is written only once the
   * session has the run, so a message that the session cannot take (another
   * run is active) is not left in the log.
   *
   * The first message of a session that is bound to no entity binds it to
   * the entity of its page (SE-02: a session opened on the page of an
   * entity), when the user can read that entity. Otherwise the message is
   * sent as it is, unbound.
   */
  async execute(input: {
    principal: Principal;
    sessionId: string;
    text: string;
    attachmentIds?: string[];
    page?: PageContext;
    references?: ReferenceInput[];
    modelId?: string;
    reasoningEffort?: ReasoningEffort;
    portal?: unknown;
    /** The language of the app that the message was sent from. */
    language?: string;
  }): Promise<RunHandle> {
    assertNotDelegated(input.principal);
    return this.send(input);
  }

  /**
   * The message of `AiChatConversations`: a delegated principal may send it,
   * and the run it starts keeps `policy`. No route calls this.
   */
  async executeBridged(input: {
    principal: Principal;
    sessionId: string;
    text: string;
    attachmentIds?: string[];
    policy: RunPolicy;
  }): Promise<RunHandle> {
    return this.send(input);
  }

  private async send(
    input: Parameters<SendMessage['execute']>[0] & { policy?: RunPolicy },
  ): Promise<RunHandle> {
    const { sessions, supervisor } = this.deps;
    const session = await sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, input.principal);
    const slot = supervisor.reserve();
    try {
      return await this.start(session, input, slot);
    } finally {
      // Nothing once the loop took the place over.
      slot.release();
    }
  }

  private async start(
    session: Session,
    input: Parameters<SendMessage['execute']>[0] & { policy?: RunPolicy },
    slot: RunSlot,
  ): Promise<RunHandle> {
    const { runs, items, agents, models, clock, settings } = this.deps;
    const agent = await agents.agent(session.agentId);
    const { resolved, runModel } = resolveRunModel(
      models,
      agent,
      session,
      input,
    );
    const attachments = await bindAttachments(
      this.deps,
      session,
      input.attachmentIds,
      { agent, resolved },
    );
    const references = await resolveReferences(
      this.deps,
      input.principal,
      input.references,
    );
    const page = await resolvePageContextForMessage(this.deps, {
      session,
      principal: input.principal,
      page: input.page,
    });

    const run = await runs.start(
      session.id,
      input.policy === undefined
        ? runModel
        : { ...runModel, policy: input.policy },
    );
    return launchRun(this.deps, run, slot, async recordStart => {
      await recordStart({
        eventId: 'run-start',
        actorRef: input.principal.userRef,
        sessionId: session.id,
        runId: run.id,
      });
      if (input.language !== undefined && input.language !== session.language) {
        await this.deps.sessions.update(session.id, {
          language: input.language,
        });
      }
      const bound = await this.bindToPage(session, {
        principal: input.principal,
        page,
      });
      const runPage = minimalRunPage(page);
      const request = await buildRunRequest(
        { agents, models, clock, settings },
        {
          session:
            bound === undefined ? session : { ...session, entityRef: bound },
          run,
          principal: input.principal,
          ...(runPage !== undefined && { page: runPage }),
          portal: input.portal,
        },
      );
      await items.append(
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
          },
        ],
        run.fence,
      );
      return request;
    });
  }

  /**
   * The entity the session is bound to after this call: the page binds a
   * session that is bound to none and has nothing in its log yet. A failure
   * of the catalog leaves the session unbound and the message goes on. The
   * run holds its lease meanwhile, so a catalog that does not answer in
   * `CONTEXT_PROVIDER_TIMEOUT_MS` counts as a failure.
   */
  private async bindToPage(
    session: Session,
    input: { principal: Principal; page?: { entityRef?: string } },
  ): Promise<string | undefined> {
    const wanted = input.page?.entityRef;
    if (session.entityRef !== undefined || wanted === undefined) {
      return undefined;
    }
    const { items, sessions, entities, logger } = this.deps;
    try {
      const log = await items.read(session.id, { fromLatestSummary: true });
      if (log.length > 0) return undefined;
      const ref = await withTimeout(
        readableEntityRef(entities, wanted, input.principal),
        CONTEXT_PROVIDER_TIMEOUT_MS,
      );
      if (ref === undefined) return undefined;
      if (await sessions.bindEntityIfUnbound(session.id, ref)) return ref;
      return (await sessions.get(session.id)).entityRef;
    } catch (error) {
      logger?.warn(
        'AI chat could not bind the session to the entity of the page',
        {
          sessionId: session.id,
          error: error instanceof Error ? error.message : String(error),
        },
      );
      return undefined;
    }
  }
}
