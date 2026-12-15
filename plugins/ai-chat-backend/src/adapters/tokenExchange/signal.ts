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
  BackstageCredentials,
  DiscoveryService,
} from '@backstage/backend-plugin-api';
import type {
  WorkflowSignal,
  WorkflowSignaler,
} from '../../application/dispatchContext';
import type { Logger } from '../../application/ports';

export type { WorkflowSignal, WorkflowSignaler };

/**
 * `POST` of the Temporal plugin's signal route, on behalf of the user.
 * The body is `{ name, args: [{ ticket }] }`. A refusal is logged by status
 * only. The response body is discarded so a ticket echoed by the server is
 * not written to the log.
 */
export class TemporalWorkflowSignaler implements WorkflowSignaler {
  constructor(
    private readonly deps: {
      discovery: DiscoveryService;
      auth: AuthService;
      pluginId: string;
      signalName: string;
      fetchImpl?: typeof fetch;
      logger?: Logger;
    },
  ) {}

  async signal(input: WorkflowSignal): Promise<void> {
    const base = await this.deps.discovery.getBaseUrl(this.deps.pluginId);
    const { token } = await this.deps.auth.getPluginRequestToken({
      onBehalfOf: input.credentials as BackstageCredentials,
      targetPluginId: this.deps.pluginId,
    });
    const url =
      `${base.replace(/\/+$/, '')}/namespaces/${encodeURIComponent(
        input.namespace,
      )}` +
      `/workflows/${encodeURIComponent(input.workflowId)}` +
      `/runs/${encodeURIComponent(input.runId)}/signal`;
    const response = await (this.deps.fetchImpl ?? fetch)(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        name: this.deps.signalName,
        args: [{ ticket: input.ticket }],
      }),
    });
    if (!response.ok) {
      await response.arrayBuffer().catch(() => undefined);
      this.deps.logger?.warn('workflow signal was refused', {
        status: response.status,
      });
      throw new Error(`The workflow signal was refused (${response.status})`);
    }
    await response.arrayBuffer().catch(() => undefined);
  }
}
