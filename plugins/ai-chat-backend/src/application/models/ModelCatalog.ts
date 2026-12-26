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
  AgentDefinition,
  ModelClient,
  ModelStreamOptions,
  ReasoningEffort,
} from '@kwkevinchan/ai-chat-harness';
import type {
  ChatAgentModels,
  ChatModelInfo,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  ModelNotAllowed,
  ModelSelectionNotSupported,
  ReasoningNotSupported,
} from '../../domain';
import { isExternalAgent } from '../externalRuntime/externalAgent';
import type { ToolLoadingOverride } from '../toolLoading';

/** The id of the model of `aiChat.llm`, which an agent without `model` uses. */
export const DEFAULT_MODEL_ID = 'default';

/**
 * The effort option of a call that no user chose an effort for (a title, a
 * plan draft). Empty when none is set, or when the model does not declare
 * that it supports one, as the server may refuse the parameter then.
 */
export function supportedReasoningEffort(
  model: Pick<ModelClient, 'capabilities'>,
  reasoningEffort: ReasoningEffort | undefined,
): Pick<ModelStreamOptions, 'reasoningEffort'> {
  return reasoningEffort !== undefined && model.capabilities.reasoning === true
    ? { reasoningEffort }
    : {};
}

/**
 * Sanitized metadata describing one model in the catalog. Never holds
 * credentials, endpoints, or provider internals.
 */
export type ModelMetadata = {
  id: string;
  title?: string;
  images: boolean;
  reasoning: boolean;
  contextWindow?: number;
  toolLoading?: ToolLoadingOverride;
};

/** The model clients of the installation by id, `default` among them. */
export class ModelCatalog {
  private readonly metadata: ReadonlyMap<string, ModelMetadata>;

  constructor(
    private readonly clients: ReadonlyMap<string, ModelClient>,
    metadata?: ReadonlyMap<string, ModelMetadata>,
  ) {
    if (!clients.has(DEFAULT_MODEL_ID)) {
      throw new Error(`There is no model ${DEFAULT_MODEL_ID}`);
    }
    const merged = new Map<string, ModelMetadata>();
    for (const [id, client] of clients) {
      const explicit = metadata?.get(id);
      merged.set(id, {
        id,
        ...(explicit?.title !== undefined && { title: explicit.title }),
        images: explicit?.images ?? client.capabilities.images,
        reasoning:
          explicit?.reasoning ?? client.capabilities.reasoning ?? false,
        ...(explicit?.contextWindow !== undefined && {
          contextWindow: explicit.contextWindow,
        }),
        ...(explicit?.toolLoading !== undefined && {
          toolLoading: explicit.toolLoading,
        }),
      });
    }
    this.metadata = merged;
  }

  /** The client of a specific model id. */
  forId(id: string): ModelClient {
    const client = this.clients.get(id);
    if (!client) throw new Error(`There is no model ${id}`);
    return client;
  }

  /** Sanitized metadata for one model id, if registered. */
  info(id: string): ModelMetadata | undefined {
    return this.metadata.get(id);
  }

  /** Sanitized metadata list of all models, suitable for `GET /input-config`. */
  list(): ChatModelInfo[] {
    return [...this.metadata.values()].map(meta => ({
      id: meta.id,
      ...(meta.title !== undefined && { title: meta.title }),
      images: meta.images,
      reasoning: meta.reasoning,
      ...(meta.contextWindow !== undefined && {
        contextWindow: meta.contextWindow,
      }),
    }));
  }

  /** Default model id used by `agent` when the user has not switched. */
  defaultModelIdFor(
    agent: Pick<AgentDefinition, 'model' | 'allowedModels'>,
  ): string {
    if (agent.model !== undefined) return agent.model;
    if (agent.allowedModels && agent.allowedModels.length > 0) {
      return agent.allowedModels.includes(DEFAULT_MODEL_ID)
        ? DEFAULT_MODEL_ID
        : agent.allowedModels[0];
    }
    return DEFAULT_MODEL_ID;
  }

  /** Allowed model ids for `agent`; empty for external runtimes. */
  allowedModelIdsFor(
    agent: Pick<AgentDefinition, 'model' | 'allowedModels' | 'runtime'>,
  ): string[] {
    if (isExternalAgent(agent)) return [];
    if (agent.allowedModels && agent.allowedModels.length > 0) {
      return [...agent.allowedModels];
    }
    return [this.defaultModelIdFor(agent)];
  }

  /** Sanitized per-agent model availability map for `GET /input-config`. */
  agentModelsOf(
    agents: readonly Pick<
      AgentDefinition,
      'id' | 'model' | 'allowedModels' | 'runtime'
    >[],
  ): Record<string, ChatAgentModels> {
    const map: Record<string, ChatAgentModels> = {};
    for (const agent of agents) {
      const external = isExternalAgent(agent);
      map[agent.id] = {
        defaultModelId: this.defaultModelIdFor(agent),
        allowedModelIds: this.allowedModelIdsFor(agent),
        ...(external && { externalRuntime: true }),
      };
    }
    return map;
  }

  /**
   * Resolves and validates a requested `modelId` and `reasoningEffort` against
   * the agent's whitelist and model capabilities. Throws `ModelNotAllowed`,
   * `ReasoningNotSupported`, or `ModelSelectionNotSupported` (all HTTP 400).
   */
  resolveForAgent(
    agent: Pick<AgentDefinition, 'id' | 'model' | 'allowedModels' | 'runtime'>,
    opts: {
      modelId?: string;
      reasoningEffort?: ReasoningEffort;
    } = {},
  ): {
    modelId: string;
    client: ModelClient;
    metadata: ModelMetadata;
    reasoningEffort?: ReasoningEffort;
  } {
    if (isExternalAgent(agent)) {
      if (opts.modelId !== undefined || opts.reasoningEffort !== undefined) {
        throw new ModelSelectionNotSupported(agent.id);
      }
      const fallbackId = DEFAULT_MODEL_ID;
      return {
        modelId: fallbackId,
        client: this.forId(fallbackId),
        metadata: this.metadata.get(fallbackId)!,
      };
    }
    const allowed = this.allowedModelIdsFor(agent);
    const modelId = opts.modelId ?? this.defaultModelIdFor(agent);
    if (!allowed.includes(modelId) || !this.clients.has(modelId)) {
      throw new ModelNotAllowed(modelId);
    }
    const metadata = this.metadata.get(modelId)!;
    if (opts.reasoningEffort !== undefined && !metadata.reasoning) {
      throw new ReasoningNotSupported(modelId);
    }
    return {
      modelId,
      client: this.forId(modelId),
      metadata,
      ...(opts.reasoningEffort !== undefined && {
        reasoningEffort: opts.reasoningEffort,
      }),
    };
  }

  /** The client of the model of the agent; `default` when it names none. */
  forAgent(
    agent: Pick<AgentDefinition, 'model' | 'allowedModels'>,
  ): ModelClient {
    return this.forId(this.defaultModelIdFor(agent));
  }
}
