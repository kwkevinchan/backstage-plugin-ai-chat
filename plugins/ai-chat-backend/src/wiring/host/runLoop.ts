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

import { AdvanceRun, emptyExtensions } from '@kwkevinchan/ai-chat-harness';
import { AutoApproveItemLog } from '../../adapters/asyncTasks/autoApproveItemLog';
import { dispatchAuth } from '../../adapters/tokenExchange/context';
import {
  AuditedToolGateway,
  createAfterRun,
  createNotifyExpired,
  createRunEnded,
  DEFAULT_MODEL_ID,
  LIST_DELEGATION_WORKSPACES_TOOL_ID,
  NameSession,
  PROPOSE_DELEGATION_TOOL_ID,
  ProposeDelegationToolGateway,
  CrossSessionToolGateway,
  type Conversations,
  RunPolicyToolGateway,
  RunSupervisor,
  StartNextQueued,
  type AfterRun,
  type DelegationService,
  type ImageSettings,
  type ModelCatalog,
  type RunSettings,
  type RunTelemetry,
} from '../../application';
import { AgentRuntimeDispatcher } from '../../application/externalRuntime/AgentRuntimeDispatcher';
import { ExternalRuntimeRunner } from '../../application/externalRuntime/ExternalRuntimeRunner';
import type { ActivityNotifier } from '../../application/run/notifyActivity';
import type { HostPorts } from '../../host';

type RunLoopDeps = {
  ports: HostPorts;
  settings: RunSettings;
  images: ImageSettings;
  models: ModelCatalog;
  telemetry: RunTelemetry;
  notify: ActivityNotifier;
  /** Read at each call: the delegations are made after the loop. */
  delegations: () => DelegationService | undefined;
  /** Read at each call: the use cases are made after the loop. */
  conversations: () => Conversations | undefined;
};

export type RunLoop = ReturnType<typeof createRunLoop>;

/** The supervisor, with what it runs and what happens after a run. */
export function createRunLoop(deps: RunLoopDeps) {
  const { ports, settings, images, models, telemetry, notify } = deps;
  const { items, sessions, runs, queue, agents, audit, clock, logger, access } =
    ports;
  const afterRun: { current?: AfterRun } = {};
  const nameSession = new NameSession({
    sessions,
    runs,
    items,
    agents,
    models,
    logger,
    clock,
    telemetry,
    ...ports.title,
  });
  const runEnded = createRunEnded({
    hooks: ports.extensions?.hooks?.onRunEnd ?? [],
    logger,
    telemetry,
  });
  const notifyExpired =
    ports.expiredRunNotifier &&
    createNotifyExpired({
      notifier: ports.expiredRunNotifier,
      logger,
      linkPath: ports.notificationLinkPath,
      telemetry,
    });
  const supervisor = new RunSupervisor({
    advance: createAdvance(deps),
    runs,
    logger,
    runEnded,
    heartbeatMs: ports.heartbeatMs,
    afterRun: info => afterRun.current!(info),
    notify,
    nameSession: info => nameSession.execute(info),
    notifyExpired,
    sessions,
    concurrentRunsLimit: ports.concurrentRunsLimit,
    telemetry,
    cancelSignal: ports.cancelSignal,
    dispatchAuth,
  });
  const startNext = new StartNextQueued({
    sessions,
    access,
    runs,
    queue,
    supervisor,
    agents,
    models,
    images,
    runtimes: ports.agentRuntimes,
    audit,
    clock,
    settings,
    notify,
    logger,
  });
  afterRun.current = createAfterRun({
    queue,
    startNext,
    supervisor,
    clock,
    settings,
    logger,
  });
  return { supervisor, startNext, runEnded, notifyExpired };
}

/**
 * The loop of the core, or a dispatcher that also runs the external agent
 * runtimes when there are some.
 */
function createAdvance(deps: RunLoopDeps) {
  const { ports, telemetry, delegations } = deps;
  const { items, sessions, agents, audit, clock, logger, rateLimits } = ports;
  const sources = ports.dispatch?.sources ?? [];
  const loopItems = sources.some(source => source.allowAutoApprove)
    ? new AutoApproveItemLog({
        inner: items,
        sessions,
        sources,
        policy: () => agents.policy(),
        logger,
      })
    : items;

  const delegationTools = ports.delegation
    ? new ProposeDelegationToolGateway({
        inner: ports.tools,
        delegations,
        dispatchAuth,
        logger,
      })
    : ports.tools;

  const harness = new AdvanceRun({
    items: loopItems,
    tools: new AuditedToolGateway(
      // Outside the delegation tools, so a run policy can leave them out.
      new RunPolicyToolGateway({
        inner: ports.crossSession
          ? new CrossSessionToolGateway({
              inner: delegationTools,
              conversations: deps.conversations,
              settings: ports.crossSession,
              logger,
            })
          : delegationTools,
        policy: () => agents.policy(),
        longTaskToolPatterns: [
          PROPOSE_DELEGATION_TOOL_ID,
          LIST_DELEGATION_WORKSPACES_TOOL_ID,
          ...sources.flatMap(source => source.dispatchActions),
        ],
      }),
      audit,
      logger,
    ),
    run: ports.runs,
    clock,
    ids: ports.ids,
    extensions: ports.extensions ?? emptyExtensions(),
    observer: telemetry,
    modelInputs: ports.modelInputs,
    ...(ports.prompts !== undefined && { prompts: ports.prompts }),
  });
  if (!ports.agentRuntimes?.size || !ports.externalThreads) return harness;
  return new AgentRuntimeDispatcher({
    harness,
    external: new ExternalRuntimeRunner({
      runtimes: ports.agentRuntimes,
      items,
      externalThreads: ports.externalThreads,
      attachments: ports.attachments,
      entities: ports.entities,
      dispatchAuth,
      ...(rateLimits && {
        modelLimiter: {
          limiter: rateLimits.limiter,
          requestsPerMinute: rateLimits.requestsPerMinute.get(DEFAULT_MODEL_ID),
        },
      }),
      ...(ports.toolOutput && { toolOutput: ports.toolOutput }),
      clock,
      ids: ports.ids,
      logger,
    }),
  });
}
