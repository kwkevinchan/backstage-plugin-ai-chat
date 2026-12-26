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
  DelegatedApprovalForbidden,
  DelegationAlreadyActive,
  DelegationDisabled,
  UnknownToolset,
  type Principal,
  type Session,
  type SessionPatch,
} from '../../domain';
import { cancelWaitingRun } from '../run/cancelWaitingRun';
import type { ModelCatalog } from '../models/ModelCatalog';
import type { ActivityNotifier } from '../run/notifyActivity';
import type { RunEnded } from '../run/runEnded';
import { assertOwnerCanRead } from './sessionRead';
import type {
  AccessControl,
  AgentCatalog,
  Logger,
  RunRepository,
  SessionRepository,
} from '../ports';
import { usableToolsets } from '../ToolsetScope';

/**
 * Renames, pins or archives a session, or switches its toolsets (SE-03, T-11).
 *
 * Archiving is refused (`DelegationAlreadyActive`) while the session has an
 * active delegation workflow. Otherwise, archiving cancels a run of the
 * session that waits for an approval (`end_reason` `archived`), so that it no
 * longer counts against the runs per user (P-05). A running run goes on.
 */
export class UpdateSession {
  constructor(
    private readonly deps: {
      sessions: SessionRepository;
      runs: RunRepository;
      agents: AgentCatalog;
      access: Pick<AccessControl, 'canReadSession' | 'usableToolsets'>;
      models?: ModelCatalog;
      notify?: ActivityNotifier;
      logger?: Logger;
      runEnded?: RunEnded;
      delegationEnabled?: boolean;
      hasActiveDelegation?: (sessionId: string) => Promise<boolean>;
    },
  ) {}

  async execute(input: {
    principal: Principal;
    sessionId: string;
    patch: SessionPatch;
  }): Promise<Session> {
    const { sessions, agents, models } = this.deps;
    const session = await sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, input.principal);
    if (input.patch.autoApproveDelegation !== undefined) {
      if (!this.deps.delegationEnabled) {
        throw new DelegationDisabled();
      }
      if (input.principal.delegated) {
        throw new DelegatedApprovalForbidden();
      }
    }
    if (
      input.patch.archived === true &&
      !session.archivedAt &&
      this.deps.hasActiveDelegation &&
      (await this.deps.hasActiveDelegation(session.id))
    ) {
      throw new DelegationAlreadyActive(session.id, 'archive');
    }
    if (input.patch.enabledToolsets !== undefined) {
      // The user chooses among the toolsets the administrator defined, no more.
      const known = await agents.toolsets();
      // A toolset added now must be one the user may use (T-08). One the
      // session already has stays: it gives no tools while the user may not
      // use it, and gives them again when the user may.
      const usable = await usableToolsets(this.deps, input.principal);
      for (const id of input.patch.enabledToolsets) {
        const added = !session.enabledToolsets.includes(id);
        if (
          !known.some(toolset => toolset.id === id) ||
          (added && !usable.some(toolset => toolset.id === id))
        ) {
          throw new UnknownToolset(id);
        }
      }
    }
    let patch: SessionPatch = input.patch;
    if (
      models &&
      (input.patch.modelId !== undefined ||
        input.patch.reasoningEffort !== undefined)
    ) {
      const agent = await agents.agent(session.agentId);
      const nextModelId =
        input.patch.modelId === null
          ? undefined
          : input.patch.modelId ?? session.modelId;
      const explicitReasoning =
        input.patch.reasoningEffort === null
          ? undefined
          : input.patch.reasoningEffort;
      const modelResolved = models.resolveForAgent(agent, {
        ...(nextModelId !== undefined && { modelId: nextModelId }),
        ...(explicitReasoning !== undefined && {
          reasoningEffort: explicitReasoning,
        }),
      });
      // When switching to a model that does not support reasoning and the
      // caller did not pass reasoningEffort explicitly, clear any previous
      // session reasoningEffort so subsequent runs stay valid.
      if (
        input.patch.reasoningEffort === undefined &&
        session.reasoningEffort !== undefined &&
        !modelResolved.metadata.reasoning
      ) {
        patch = { ...input.patch, reasoningEffort: null };
      }
    }
    const updated = await sessions.update(input.sessionId, patch);
    if (input.patch.archived === true) {
      const run = await this.deps.runs.findActive(updated.id);
      if (run?.status === 'waiting_approval') {
        await cancelWaitingRun(this.deps, updated, run.id, 'archived');
      }
    }
    return updated;
  }
}
