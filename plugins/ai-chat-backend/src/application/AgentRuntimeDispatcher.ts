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
  AdvanceRun,
  AdvanceRunRequest,
  HarnessEvent,
  RunOutcome,
} from '@kwkevinchan/ai-chat-harness';
import { DEFAULT_AGENT_RUNTIME } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { ExternalRuntimeRunner } from './ExternalRuntimeRunner';

/**
 * Dispatches a run to either the built-in {@link AdvanceRun} harness loop
 * (when `agent.runtime` is omitted or `'harness'`) or to
 * {@link ExternalRuntimeRunner} for external runtimes registered via
 * `aiChatHarnessExtensionPoint.addAgentRuntime`.
 */
export class AgentRuntimeDispatcher implements Pick<AdvanceRun, 'execute'> {
  constructor(
    private readonly deps: {
      harness: Pick<AdvanceRun, 'execute'>;
      external: Pick<ExternalRuntimeRunner, 'execute'>;
    },
  ) {}

  execute(
    req: AdvanceRunRequest,
  ): AsyncGenerator<HarnessEvent, RunOutcome, void> {
    if (!req.agent.runtime || req.agent.runtime === DEFAULT_AGENT_RUNTIME) {
      return this.deps.harness.execute(req);
    }
    return this.deps.external.execute(req);
  }
}
