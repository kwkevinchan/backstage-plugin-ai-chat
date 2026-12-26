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

import type { ModelClient } from '@kwkevinchan/ai-chat-harness';
import {
  DEFAULT_MODEL_ID,
  HostModelClient,
  ModelCatalog,
  type RunTelemetry,
} from '../../application';
import type { HostPorts } from '../../host';

/** The models by id, each with its retries, its rate limit and its metrics. */
export function createModelCatalog(
  ports: HostPorts,
  telemetry: RunTelemetry,
): ModelCatalog {
  const { attachments, clock, rateLimits } = ports;
  if (ports.models?.has(DEFAULT_MODEL_ID)) {
    throw new Error(`The model ${DEFAULT_MODEL_ID} is the one of \`model\``);
  }
  return new ModelCatalog(
    new Map(
      [
        [DEFAULT_MODEL_ID, ports.model] as const,
        ...(ports.models ?? new Map<string, ModelClient>()),
      ].map(([modelId, client]) => {
        const perMinute = rateLimits?.requestsPerMinute.get(modelId);
        return [
          modelId,
          new HostModelClient(client, {
            modelId,
            attachments,
            clock,
            maxRetries: ports.maxRetries?.get(modelId) ?? 0,
            ...(rateLimits &&
              perMinute !== undefined && {
                rate: { limiter: rateLimits.limiter, perMinute },
              }),
            ...(rateLimits?.sleep && { sleep: rateLimits.sleep }),
            telemetry,
          }),
        ];
      }),
    ),
    ports.modelMetadata,
  );
}
