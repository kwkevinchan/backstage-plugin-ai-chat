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

import type { Item, PageContext } from '@kwkevinchan/ai-chat-harness';
import {
  DEFAULT_AGENT_RUNTIME,
  type AgentRuntime,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  AgentNotFound,
  DelegatedReportInProgress,
  EmptyMessage,
  InsertNotSupported,
  QueuedMessageNotFound,
  RunNotFound,
  sanitizePageContext,
  type PageSnapshotSettings,
  type Principal,
  type QueuedMessage,
} from '../../domain';
import { bindAttachments, type ImageSettings } from '../attachments';
import type {
  AccessControl,
  AgentCatalog,
  AttachmentStore,
  EntityReader,
  Logger,
  QueuedMessageRepository,
  RunRepository,
  SessionRepository,
  ShareRepository,
} from '../ports';
import {
  resolveReferences,
  type ReferenceInput,
  type ReferenceSettings,
} from '../references';
import type { RunHandle } from '../RunSupervisor';
import {
  assertNotChildSession,
  assertOwnerCanRead,
  authorizeOwnerRead,
} from '../sessionRead';
import type { StartNextQueued } from './StartNextQueued';

/** The queue of a session, and whether it waits for the user. */
export type QueueView = { items: QueuedMessage[]; paused: boolean };

/**
 * The queue is paused when the session has no run that has not ended and the
 * queue is not empty (IN-15). Nothing is stored for it. A queue that the next
 * message is about to start from looks paused for a moment; the stream says
 * when a run follows.
 */
export async function queueViewOf(
  deps: { queue: QueuedMessageRepository; runs: RunRepository },
  sessionId: string,
): Promise<QueueView> {
  const items = await deps.queue.list(sessionId);
  if (items.length === 0) return { items, paused: false };
  return {
    items,
    paused: (await deps.runs.findActive(sessionId)) === undefined,
  };
}

/** The text and images the message would have after the patch. */
function afterPatch(
  current: QueuedMessage,
  patch: { text?: string; attachmentIds?: string[] },
): { text: string; attachmentIds: string[] } {
  return {
    text: patch.text !== undefined ? patch.text : current.text,
    attachmentIds:
      patch.attachmentIds !== undefined
        ? patch.attachmentIds
        : current.attachments.map(attachment => attachment.id),
  };
}

export interface QueueServiceDeps {
  sessions: SessionRepository;
  shares: ShareRepository;
  access: AccessControl;
  queue: QueuedMessageRepository;
  runs: RunRepository;
  /** `aiChat.input.queue.maxMessages`. */
  maxMessages: number;
  maxInsertsPerRun: number;
  maxImageBytesPerInput: number;
  attachments: AttachmentStore;
  images: ImageSettings;
  entities: EntityReader;
  references: ReferenceSettings;
  pageSnapshot?: PageSnapshotSettings;
  agents?: Pick<AgentCatalog, 'agent'>;
  runtimes?: ReadonlyMap<string, AgentRuntime>;
  startNext: Pick<StartNextQueued, 'execute'>;
  logger?: Logger;
}

/**
 * Domain service converging session queue operations: list, queue, insert,
 * update, remove, reorder, and resume. Every operation verifies ownership and
 * `ai-chat.session.read` (`authorizeOwnerRead` / `assertOwnerCanRead`).
 */
export class QueueService {
  constructor(private readonly deps: QueueServiceDeps) {}

  /**
   * The user reads the queue of a session (IN-15).
   * Throws `NotSessionOwner`, also when the policy denies `ai-chat.session.read`.
   */
  async list(input: {
    principal: Principal;
    sessionId: string;
  }): Promise<QueueView> {
    const session = await authorizeOwnerRead(
      this.deps,
      input.sessionId,
      input.principal,
    );
    assertNotChildSession(session);
    return queueViewOf(this.deps, session.id);
  }

  /**
   * The user queues a message for when the run ends (IN-13).
   * Throws `NotSessionOwner`, `NoActiveRun`, `QueueFull`, or, for the images,
   * `ImagesNotSupported`, `TooManyAttachments` or `UnknownAttachment`, or
   * `TooManyReferences`.
   */
  async queue(input: {
    principal: Principal;
    sessionId: string;
    text: string;
    attachmentIds?: string[];
    page?: PageContext;
    references?: ReferenceInput[];
  }): Promise<QueuedMessage> {
    const { sessions, queue, maxMessages } = this.deps;
    const session = await sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, input.principal);
    assertNotChildSession(session);
    await bindAttachments(this.deps, session.id, input.attachmentIds);
    const references = await resolveReferences(
      this.deps,
      input.principal,
      input.references,
    );
    const page = sanitizePageContext(input.page, this.deps.pageSnapshot);
    return queue.add(
      session.id,
      {
        text: input.text,
        attachmentIds: input.attachmentIds ?? [],
        ...(page && { page }),
        ...(references.length > 0 && { references }),
      },
      { max: maxMessages },
    );
  }

  /**
   * Moves a queued message into a running run as an inserted message (IN-20).
   * Throws `NotSessionOwner`, `InsertNotSupported`, `RunNotRunning`,
   * `QueuedMessageNotFound`, `InsertLimitReached`, or `TooManyImageBytes`.
   */
  async insert(input: {
    principal: Principal;
    sessionId: string;
    queuedId: string;
    runId: string;
  }): Promise<Item> {
    const { sessions, queue, maxInsertsPerRun, maxImageBytesPerInput } =
      this.deps;
    const session = await sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, input.principal);
    assertNotChildSession(session);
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
    return queue.insert(session.id, input.queuedId, input.runId, {
      maxInsertsPerRun,
      maxImageBytesPerInput,
    });
  }

  /**
   * The user changes a queued message that was not sent yet (IN-13).
   * Throws `NotSessionOwner`, `QueuedMessageNotFound`, `EmptyMessage`,
   * `ImagesNotSupported`, `TooManyAttachments`, `UnknownAttachment`, or
   * `TooManyReferences`.
   */
  async update(input: {
    principal: Principal;
    sessionId: string;
    queuedId: string;
    patch: {
      text?: string;
      attachmentIds?: string[];
      page?: PageContext | null;
      references?: ReferenceInput[];
    };
  }): Promise<QueuedMessage> {
    const { sessions, queue } = this.deps;
    const session = await sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, input.principal);
    assertNotChildSession(session);
    const current = (await queue.list(session.id)).find(
      message => message.id === input.queuedId,
    );
    if (!current) throw new QueuedMessageNotFound(input.queuedId);
    const next = afterPatch(current, input.patch);
    if (next.text.length === 0 && next.attachmentIds.length === 0) {
      throw new EmptyMessage();
    }
    await bindAttachments(this.deps, session.id, input.patch.attachmentIds);
    const { references, page, ...patch } = input.patch;
    return queue.update(session.id, input.queuedId, {
      ...patch,
      ...(page !== undefined && {
        page:
          page === null
            ? null
            : sanitizePageContext(page, this.deps.pageSnapshot),
      }),
      ...(references !== undefined && {
        references: await resolveReferences(
          this.deps,
          input.principal,
          references,
        ),
      }),
    });
  }

  /**
   * The user removes a queued message that was not sent yet (IN-13).
   * Throws `NotSessionOwner` or `QueuedMessageNotFound`.
   */
  async remove(input: {
    principal: Principal;
    sessionId: string;
    queuedId: string;
  }): Promise<void> {
    const { sessions, queue } = this.deps;
    const session = await sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, input.principal);
    assertNotChildSession(session);
    await queue.remove(session.id, input.queuedId);
  }

  /**
   * The user sets the order of the queue (IN-13).
   * Throws `NotSessionOwner`, or `QueueChanged`.
   */
  async reorder(input: {
    principal: Principal;
    sessionId: string;
    ids: string[];
  }): Promise<QueueView> {
    const { sessions, queue } = this.deps;
    const session = await sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, input.principal);
    assertNotChildSession(session);
    await queue.reorder(session.id, input.ids);
    return queueViewOf(this.deps, session.id);
  }

  /**
   * The user presses "continue" on a queue that is paused (IN-15).
   * Throws `NotSessionOwner`, or `ShuttingDown`.
   */
  async resume(input: {
    principal: Principal;
    sessionId: string;
  }): Promise<RunHandle | undefined> {
    const { sessions, startNext } = this.deps;
    const session = await sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, input.principal);
    assertNotChildSession(session);
    const started = await startNext.execute({
      principal: input.principal,
      sessionId: session.id,
    });
    return started?.run;
  }
}
