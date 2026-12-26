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
  ChatInputConfig,
  ChatModelInfo,
  ChatReasoningEffort,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';

export interface ResolvedModelSelection {
  /** Whether to show the model switcher dropdown (>1 allowed model on harness agent). */
  showModelSelector: boolean;
  /** Whether to show the reasoning effort dropdown (selected model declares `reasoning: true`). */
  showReasoningSelector: boolean;
  /** Ordered list of allowed models for the agent. */
  models: ChatModelInfo[];
  /** Effective model id for the next message, when known. */
  effectiveModelId?: string;
  /** Effective reasoning effort (cleared when the selected model does not support reasoning). */
  effectiveReasoningEffort?: ChatReasoningEffort;
  /** Whether image attachments should be enabled for the currently selected model. */
  imagesEnabled: boolean;
  /** Effective context token budget for the Context Gauge. */
  tokenBudget?: number;
}

/**
 * The reasoning effort that stays when the user changes the model: none when
 * the next model does not reason.
 */
export function reasoningEffortFor(
  models: readonly ChatModelInfo[],
  nextModelId: string,
  effort: ChatReasoningEffort | undefined,
): ChatReasoningEffort | undefined {
  const next = models.find(model => model.id === nextModelId);
  return next?.reasoning ? effort : undefined;
}

/** The model and the reasoning effort that go with a request. */
export function modelOptionsOf(
  selection: ResolvedModelSelection,
  selectedModelId: string | undefined,
): { modelId?: string; reasoningEffort?: ChatReasoningEffort } {
  return {
    modelId: selection.showModelSelector
      ? selection.effectiveModelId
      : selectedModelId,
    reasoningEffort: selection.effectiveReasoningEffort,
  };
}

/**
 * Resolves model selector visibility, reasoning effort availability, image
 * attachment capability, and context gauge budget for one agent from
 * `GET /input-config`.
 */
export function resolveModelSelection(
  inputConfig: ChatInputConfig | undefined,
  agentId: string | undefined,
  selectedModelId?: string,
  selectedReasoningEffort?: ChatReasoningEffort,
): ResolvedModelSelection {
  const defaultImages = Boolean(inputConfig?.images.enabled);
  const defaultBudget = inputConfig?.context?.tokenBudget;

  const effectiveAgentId = agentId ?? inputConfig?.defaultAgentId ?? 'default';
  const agentConfig = inputConfig?.agentModels?.[effectiveAgentId];
  const allModels = inputConfig?.models;

  if (!allModels || allModels.length === 0 || !agentConfig) {
    return {
      showModelSelector: false,
      showReasoningSelector: false,
      models: [],
      imagesEnabled: defaultImages,
      tokenBudget: defaultBudget,
    };
  }

  if (agentConfig.externalRuntime) {
    return {
      showModelSelector: false,
      showReasoningSelector: false,
      models: [],
      imagesEnabled: defaultImages,
      tokenBudget: defaultBudget,
    };
  }

  const byId = new Map(allModels.map(model => [model.id, model]));
  const models: ChatModelInfo[] = [];
  for (const id of agentConfig.allowedModelIds) {
    const info = byId.get(id);
    if (info) models.push(info);
  }

  const effectiveModelId =
    selectedModelId && models.some(model => model.id === selectedModelId)
      ? selectedModelId
      : agentConfig.defaultModelId;
  const selectedModel = byId.get(effectiveModelId);
  const showModelSelector = models.length > 1;
  const showReasoningSelector = Boolean(selectedModel?.reasoning);
  const effectiveReasoningEffort = showReasoningSelector
    ? selectedReasoningEffort
    : undefined;

  return {
    showModelSelector,
    showReasoningSelector,
    models,
    effectiveModelId,
    effectiveReasoningEffort,
    imagesEnabled: selectedModel ? selectedModel.images : defaultImages,
    tokenBudget: selectedModel?.contextWindow ?? defaultBudget,
  };
}
