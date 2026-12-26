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
  Clock,
  ContextBudget,
  Limits,
} from '@kwkevinchan/ai-chat-harness';
import {
  portalSummaryOf,
  runLimits,
  type LeasedRun,
  type Principal,
  type Session,
} from '../../domain';
import {
  resolveToolLoadingOptions,
  type ToolLoadingSettings,
} from '../toolLoading';
import type { ModelCatalog } from '../models/ModelCatalog';
import type { LaunchRequest } from './RunSupervisor';
import type { AgentCatalog } from '../ports';

/** The limits and the context budget every run gets, from the configuration. */
export type RunSettings = {
  limits: Limits;
  budget: ContextBudget;
  /** `app.title` of the configuration, for `describe_portal`. */
  appTitle?: string;
  /** Progressive tool loading settings (`aiChat.toolLoading`). */
  toolLoading?: ToolLoadingSettings;
  /** Global `aiChat.maxToolOutputChars` cap for `load_tools` output. */
  maxToolOutputChars?: number;
  /** Whether `aiChat.input.pageSnapshot.enabled` is true (gates `read_current_page`). */
  pageSnapshotEnabled?: boolean;
};

/**
 * What the loop needs to run `run` of `session` for `principal`: the agent,
 * the policy of the administrator, the limits (the working time cut to the
 * life of the credentials, see `runLimits`) and the usage so far. The usage is
 * the one stored with the run, so the time spent waiting for an approval is not
 * in it.
 */
export async function buildRunRequest(
  deps: {
    agents: AgentCatalog;
    models: ModelCatalog;
    clock: Clock;
    settings: RunSettings;
  },
  input: {
    session: Session;
    run: LeasedRun;
    principal: Principal;
    page?: { path: string; entityRef?: string };
    /**
     * What the client says the portal has, as it came: it is checked when
     * `describe_portal` is called. Not stored.
     */
    portal?: unknown;
    /**
     * When `false`, do not fall back to `session.reasoningEffort` if
     * `run.reasoningEffort` is unset (used by Retry so it keeps the previous
     * run's setting exactly).
     */
    inheritSessionReasoning?: boolean;
  },
): Promise<LaunchRequest> {
  const { session, run, principal, page } = input;
  const agent = await deps.agents.agent(session.agentId);
  const requestedModelId = run.modelId ?? session.modelId;
  const requestedReasoningEffort =
    run.reasoningEffort ??
    (input.inheritSessionReasoning !== false &&
    (run.modelId === undefined || run.modelId === session.modelId)
      ? session.reasoningEffort
      : undefined);
  const resolved = deps.models.resolveForAgent(agent, {
    ...(requestedModelId !== undefined && { modelId: requestedModelId }),
    ...(requestedReasoningEffort !== undefined && {
      reasoningEffort: requestedReasoningEffort,
    }),
  });
  const policy = await deps.agents.policy();
  const toolLoading =
    deps.settings.toolLoading !== undefined
      ? resolveToolLoadingOptions({
          global: deps.settings.toolLoading,
          modelOverride: resolved.metadata.toolLoading,
          policy,
          maxToolOutputChars: deps.settings.maxToolOutputChars,
        })
      : undefined;
  return {
    agent,
    model: resolved.client,
    modelId: resolved.modelId,
    ...(resolved.reasoningEffort !== undefined && {
      reasoningEffort: resolved.reasoningEffort,
    }),
    limits: runLimits(
      deps.settings.limits,
      run.usage,
      principal,
      deps.clock.now(),
    ),
    budget: deps.settings.budget,
    policy,
    ctx: {
      sessionId: session.id,
      runId: run.id,
      principal,
      ...(page !== undefined && { page }),
      ...(session.entityRef !== undefined && {
        sessionEntityRef: session.entityRef,
      }),
    },
    usage: run.usage,
    ...(toolLoading !== undefined && { toolLoading }),
    boundaryNonce: generateBoundaryNonce(),
    ...(deps.settings.pageSnapshotEnabled === true && {
      readCurrentPageEnabled: true,
    }),
    describePortal: () => portalSummaryOf(input.portal, deps.settings.appTitle),
  };
}

function generateBoundaryNonce(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}
