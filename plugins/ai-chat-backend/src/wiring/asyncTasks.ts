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
  AuthService,
  DiscoveryService,
  LoggerService,
} from '@backstage/backend-plugin-api';
import type { Clock, ItemLog, ToolGateway } from '@kwkevinchan/ai-chat-harness';
import { AsyncTaskToolGateway } from '../adapters/asyncTasks/AsyncTaskToolGateway';
import { MemoryAsyncTaskPollLimit } from '../adapters/asyncTasks/MemoryAsyncTaskPollLimit';
import { KeycloakTokenExchange } from '../adapters/tokenExchange/exchange';
import { TemporalWorkflowSignaler } from '../adapters/tokenExchange/signal';
import type { AgentCatalog, AuditLog } from '../application/ports';
import type { AiChatConfig } from '../config';
import type { AsyncTaskSourceConfig } from '../config/asyncTaskSource';
import type { TokenExchangeConfig } from '../config/tokenExchange';
import type { HostPorts } from '../host';

/** The settings and the services that a long task is dispatched with. */
export function wireDispatch(deps: {
  aiChat: AiChatConfig;
  discovery: DiscoveryService;
  auth: AuthService;
  logger: LoggerService;
}) {
  const { aiChat, discovery, auth, logger } = deps;
  const { tokenExchange } = aiChat;
  return {
    sources: aiChat.asyncTasks.sources,
    tokenExchange,
    exchange: tokenExchangerOf(tokenExchange),
    signaler: new TemporalWorkflowSignaler({
      discovery,
      auth,
      pluginId: tokenExchange.temporalPluginId,
      signalName: tokenExchange.reauthSignal,
      logger,
    }),
  };
}

function tokenExchangerOf(
  settings: TokenExchangeConfig,
): KeycloakTokenExchange | undefined {
  const { enabled, tokenUrl, clientId, clientSecret, audience } = settings;
  if (
    !enabled ||
    !tokenUrl ||
    !clientId ||
    !clientSecret ||
    !audience ||
    !settings.encryptionKey
  ) {
    return undefined;
  }
  return new KeycloakTokenExchange({
    tokenUrl,
    clientId,
    clientSecret,
    audience,
    timeoutMs: settings.timeoutMs,
  });
}

/** `inner` with the dispatch of long tasks, when a source is configured. */
export function wireAsyncTaskTools(deps: {
  inner: ToolGateway;
  dispatch: ReturnType<typeof wireDispatch>;
  items: ItemLog;
  audit: AuditLog;
  clock: Clock;
  agents: Pick<AgentCatalog, 'policy'>;
  logger: LoggerService;
}): AsyncTaskToolGateway | undefined {
  const { inner, dispatch, items, audit, clock, agents, logger } = deps;
  if (dispatch.sources.length === 0) return undefined;
  return new AsyncTaskToolGateway({
    inner,
    sources: dispatch.sources,
    items,
    audit,
    clock,
    logger,
    policy: () => agents.policy(),
    tokenExchange: dispatch.tokenExchange,
    exchange: dispatch.exchange,
  });
}

/** How the chat reads the status of a long task while nobody runs the model. */
export function asyncTaskPollingPorts(
  gateway: AsyncTaskToolGateway,
  sources: readonly AsyncTaskSourceConfig[],
  clock: Clock,
): NonNullable<HostPorts['asyncTasks']> {
  const timeouts = new Map(
    sources.map(source => [source.id, source.refresh.timeoutMs]),
  );
  return {
    refresher: {
      refresh: args =>
        gateway.refresh({
          snapshot: args.snapshot,
          signal: args.signal,
          ctx: {
            sessionId: args.sessionId,
            runId: 'async-task-poll',
            principal: args.principal,
          },
        }),
    },
    limiter: new MemoryAsyncTaskPollLimit(
      new Map(sources.map(source => [source.id, source.polling.maxPerMinute])),
      () => clock.now().getTime(),
    ),
    refreshTimeoutMs: sourceId => timeouts.get(sourceId),
  };
}
