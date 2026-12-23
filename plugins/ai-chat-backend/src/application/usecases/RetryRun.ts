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

import type { Clock, Item, ItemLog } from '@kwkevinchan/ai-chat-harness';
import {
  RetryNotSupported,
  RunAlreadyActive,
  RunNotFound,
  RunNotLast,
  type Principal,
  type Session,
} from '../../domain';
import { abandonRun } from '../abandonRun';
import { auditFailureReason } from '../auditFailure';
import { buildRunRequest, type RunSettings } from '../buildRunRequest';
import { isExternalAgent, type ModelCatalog } from '../models';
import type { ActivityNotifier } from '../notifyActivity';
import type { RunHandle, RunSlot, RunSupervisor } from '../RunSupervisor';
import { assertOwnerCanRead } from '../sessionRead';
import type {
  AccessControl,
  AgentCatalog,
  AuditLog,
  AuditSpan,
  Logger,
  RunRepository,
  SessionRepository,
} from '../ports';

type UserMessageItem = Extract<Item, { kind: 'user_message' }>;

type RetryTarget = {
  originalMessage: UserMessageItem;
  replacesSeq?: number;
};

function isConversationItem(item: Item): boolean {
  return (
    item.kind === 'user_message' ||
    item.kind === 'agent_message' ||
    item.kind === 'tool_call' ||
    item.kind === 'tool_result'
  );
}

/**
 * Checks whether `runId` is eligible to be retried given the session's item
 * log: both the last conversational item (`user_message`, `agent_message`,
 * `tool_call`, `tool_result`) and the last non-inserted `user_message`
 * must belong to `runId`.
 *
 * Also determines `replacesSeq` (the seq of the replaced `agent_message`,
 * ignoring inserted messages, matching `lastRunInterrupted`).
 */
function checkRetryEligibility(
  log: readonly Item[],
  runId: string,
): RetryTarget | undefined {
  let lastConv: Item | undefined;
  let lastDirectUser: UserMessageItem | undefined;
  for (let i = log.length - 1; i >= 0; i -= 1) {
    const item = log[i];
    if (lastConv === undefined && isConversationItem(item)) {
      lastConv = item;
    }
    if (
      lastDirectUser === undefined &&
      item.kind === 'user_message' &&
      item.delivery !== 'inserted'
    ) {
      lastDirectUser = item;
    }
    if (lastConv !== undefined && lastDirectUser !== undefined) break;
  }
  if (
    !lastConv ||
    lastConv.runId !== runId ||
    !lastDirectUser ||
    lastDirectUser.runId !== runId
  ) {
    return undefined;
  }

  let replacesSeq: number | undefined;
  for (let i = log.length - 1; i >= 0; i -= 1) {
    const item = log[i];
    if (item.kind === 'agent_message') {
      replacesSeq = item.seq;
      break;
    }
    if (
      (item.kind === 'user_message' && item.delivery !== 'inserted') ||
      item.kind === 'tool_call' ||
      item.kind === 'approval' ||
      item.kind === 'tool_started' ||
      item.kind === 'tool_result'
    ) {
      break;
    }
  }

  return {
    originalMessage: lastDirectUser,
    ...(replacesSeq !== undefined && { replacesSeq }),
  };
}

/**
 * Retries the last run of a session by starting a new run that re-asks the
 * model using the same question and already-collected tool results, without
 * re-running completed tools.
 */
export class RetryRun {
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
      audit: AuditLog;
      notify?: ActivityNotifier;
      logger?: Logger;
    },
  ) {}

  async execute(input: {
    principal: Principal;
    sessionId: string;
    runId: string;
  }): Promise<RunHandle> {
    const { sessions, supervisor } = this.deps;
    const session = await sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, input.principal);
    const slot = supervisor.reserve();
    try {
      return await this.start(session, input, slot);
    } finally {
      slot.release();
    }
  }

  private async start(
    session: Session,
    input: Parameters<RetryRun['execute']>[0],
    slot: RunSlot,
  ): Promise<RunHandle> {
    const { runs, items, supervisor, agents, models, clock, settings } =
      this.deps;

    if (await runs.findActive(session.id)) {
      throw new RunAlreadyActive(session.id);
    }

    const agent = await agents.agent(session.agentId);
    if (isExternalAgent(agent)) {
      throw new RetryNotSupported(session.agentId);
    }

    const previousRun = await runs.get(input.runId);
    if (previousRun.sessionId !== session.id) {
      throw new RunNotFound(input.runId);
    }

    const logBefore = await items.read(session.id);
    if (!checkRetryEligibility(logBefore, input.runId)) {
      throw new RunNotLast(input.runId);
    }

    // Use the previous run's model and reasoning effort; never fall back to
    // the session menu's reasoning effort.
    const resolved = models.resolveForAgent(agent, {
      ...(previousRun.modelId !== undefined && {
        modelId: previousRun.modelId,
      }),
      ...(previousRun.reasoningEffort !== undefined && {
        reasoningEffort: previousRun.reasoningEffort,
      }),
    });

    const run = await runs.start(session.id, {
      modelId: resolved.modelId,
      ...(resolved.reasoningEffort !== undefined && {
        reasoningEffort: resolved.reasoningEffort,
      }),
    });

    let span: AuditSpan | undefined;
    try {
      // Re-check eligibility after acquiring the run; another writer (e.g. a
      // delegation report) could have appended between the first check and
      // runs.start.
      const logAfter = await items.read(session.id);
      const target = checkRetryEligibility(logAfter, input.runId);
      if (!target) {
        throw new RunNotLast(input.runId);
      }

      span = await this.deps.audit.begin({
        eventId: 'run-start',
        actorRef: input.principal.userRef,
        sessionId: session.id,
        runId: run.id,
        retryOf: input.runId,
      });

      const { originalMessage, replacesSeq } = target;
      const request = await buildRunRequest(
        { agents, models, clock, settings },
        {
          session,
          run,
          principal: input.principal,
          page: originalMessage.page,
          inheritSessionReasoning: false,
        },
      );

      await items.append(
        session.id,
        [
          {
            kind: 'user_message',
            text: originalMessage.text,
            delivery: 'direct',
            retry: replacesSeq !== undefined ? { replacesSeq } : {},
            ...(originalMessage.attachments &&
              originalMessage.attachments.length > 0 && {
                attachments: originalMessage.attachments,
              }),
            ...(originalMessage.page && { page: originalMessage.page }),
            ...(originalMessage.references &&
              originalMessage.references.length > 0 && {
                references: originalMessage.references,
              }),
          },
        ],
        run.fence,
      );

      const handle = supervisor.launch(run, request, { slot });
      try {
        await span.success();
      } catch (error) {
        this.deps.logger?.warn('Could not record the start of a run', {
          runId: run.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      return handle;
    } catch (error) {
      await span?.fail(auditFailureReason(error));
      await abandonRun(runs, run, {
        notify: this.deps.notify,
        logger: this.deps.logger,
      });
      throw error;
    }
  }
}
