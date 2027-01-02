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

import type { AgentRuntime } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  resolveSessionImagesEnabled,
  type ImageSettings,
} from '../attachments/attachments';
import type { ModelCatalog } from '../models/ModelCatalog';
import {
  ImagesNotSupported,
  QueuedMessageNotFound,
  type Principal,
  type QueuedMessage,
  type Session,
} from '../../domain';
import {
  buildRunRequest,
  minimalRunPage,
  resolveRunModel,
  type RunSettings,
} from './buildRunRequest';
import type { ActivityNotifier } from './notifyActivity';
import { launchRun } from './launchRun';
import type { RunSlot } from './runSlots';
import type { RunHandle, RunSupervisor } from './RunSupervisor';
import { assertOwnerCanRead } from '../session/sessionRead';
import type {
  AccessControl,
  AgentCatalog,
  AuditLog,
  Logger,
  QueuedMessageRepository,
  RunRepository,
  SessionRepository,
} from '../ports';
import type { Clock } from '@kwkevinchan/ai-chat-harness';

/**
 * Starts a run with a message of the queue (IN-14): the first one, when a run
 * ended well or the user presses "continue", or the one the user sends now.
 */
export class StartNextQueued {
  constructor(
    private readonly deps: {
      sessions: SessionRepository;
      access: Pick<AccessControl, 'canReadSession'>;
      runs: RunRepository;
      queue: QueuedMessageRepository;
      supervisor: RunSupervisor;
      agents: AgentCatalog;
      models: ModelCatalog;
      images?: Pick<ImageSettings, 'enabled'>;
      runtimes?: ReadonlyMap<string, AgentRuntime>;
      audit: AuditLog;
      clock: Clock;
      settings: RunSettings;
      notify?: ActivityNotifier;
      logger?: Logger;
    },
  ) {}

  /**
   * Throws `ImagesNotSupported` when the message has images and the current
   * model or external runtime of the session does not take them. Returns the
   * model the run of the message uses.
   */
  async assertCanSend(session: Session, message: QueuedMessage) {
    const { agents, models } = this.deps;
    const agent = await agents.agent(session.agentId);
    const { resolved, runModel } = resolveRunModel(models, agent, session);
    if (message.attachments.length > 0) {
      const imagesEnabled = await resolveSessionImagesEnabled(
        {
          images: this.deps.images ?? { enabled: true },
          agents,
          models,
          runtimes: this.deps.runtimes,
        },
        session,
        { agent, resolved },
      );
      if (!imagesEnabled) {
        throw new ImagesNotSupported();
      }
    }
    return runModel;
  }

  /**
   * The run runs with the credentials of `principal`. Returns `undefined`
   * when there is nothing to start: the queue is empty, or the session has a
   * run that has not ended (another start, or a message the user sent).
   * With `queuedId`, that message is sent instead of the first, and
   * `QueuedMessageNotFound` is thrown when it is not in the queue.
   * Throws `NotSessionOwner`, `ImagesNotSupported` when the queued
   * message has images and the session's current model or external runtime no
   * longer supports images, `ShuttingDown` when this backend takes no new
   * loop, or `BackendBusy` when it runs as many runs as it may; the queue is
   * not changed then.
   *
   * The message leaves the queue and enters the log in one transaction
   * (`QueuedMessageRepository.startNext`), so it is sent once. When the loop
   * cannot be started after that, the run is ended as `not_started`; the
   * message is in the log, and the screen offers to send it again.
   */
  async execute(input: {
    principal: Principal;
    sessionId: string;
    queuedId?: string;
  }): Promise<{ run: RunHandle; message: QueuedMessage } | undefined> {
    const { sessions, supervisor } = this.deps;
    const session = await sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, input.principal);
    const slot = supervisor.reserve();
    try {
      return await this.start(session, input.principal, slot, input.queuedId);
    } finally {
      // Nothing once the loop took the place over.
      slot.release();
    }
  }

  private async start(
    session: Session,
    principal: Principal,
    slot: RunSlot,
    queuedId: string | undefined,
  ): Promise<{ run: RunHandle; message: QueuedMessage } | undefined> {
    const { queue, agents, models, clock, settings } = this.deps;
    const queued = await queue.list(session.id);
    const next =
      queuedId === undefined
        ? queued[0]
        : queued.find(message => message.id === queuedId);
    if (!next) {
      if (queuedId === undefined) return undefined;
      throw new QueuedMessageNotFound(queuedId);
    }
    const runModel = await this.assertCanSend(session, next);
    const started = await queue.startNext(session.id, {
      ...runModel,
      ...(queuedId !== undefined && { queuedId }),
    });
    if (!started) return undefined;
    const { run, message } = started;
    const handle = await launchRun(
      this.deps,
      run,
      slot,
      async recordStart => {
        const page = minimalRunPage(message.page);
        const request = await buildRunRequest(
          { agents, models, clock, settings },
          {
            session,
            run,
            principal,
            ...(page !== undefined && { page }),
          },
        );
        // No request of the user starts this run, so the event says whose
        // message it is.
        await recordStart({
          eventId: 'queued-message-send',
          actorRef: principal.userRef,
          sessionId: session.id,
          runId: run.id,
          queuedMessageId: message.id,
        });
        return request;
      },
      // The message has left the queue already: its run must not stay open.
      { endWithoutAudit: true },
    );
    return { run: handle, message };
  }
}
