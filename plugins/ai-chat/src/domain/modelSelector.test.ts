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

import type { ChatInputConfig } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { resolveModelSelection } from './modelSelector';

const baseConfig: ChatInputConfig = {
  images: {
    enabled: false,
    mediaTypes: ['image/png'],
    maxPerMessage: 4,
    maxBytes: 1024,
    maxBytesPerInput: 4096,
    maxPendingPerSession: 12,
  },
  insertMaxPerRun: 5,
  queueMaxMessages: 5,
  references: { maxPerMessage: 5, maxTextLength: 4000 },
  context: { tokenBudget: 100_000 },
  defaultAgentId: 'default',
  models: [
    {
      id: 'default',
      title: 'Fast Default',
      images: false,
      reasoning: false,
      contextWindow: 64_000,
    },
    {
      id: 'reasoner',
      title: 'Deep Reasoner',
      images: true,
      reasoning: true,
      contextWindow: 200_000,
    },
  ],
  agentModels: {
    default: {
      defaultModelId: 'default',
      allowedModelIds: ['default', 'reasoner'],
    },
    locked: {
      defaultModelId: 'default',
      allowedModelIds: ['default'],
    },
    reasoningOnly: {
      defaultModelId: 'reasoner',
      allowedModelIds: ['reasoner'],
    },
    remote: {
      defaultModelId: 'default',
      allowedModelIds: [],
      externalRuntime: true,
    },
  },
};

describe('resolveModelSelection', () => {
  it('shows model selector when an agent allows >1 models and hides reasoning until a reasoning model is chosen', () => {
    const initial = resolveModelSelection(baseConfig, 'default');
    expect(initial.showModelSelector).toBe(true);
    expect(initial.showReasoningSelector).toBe(false);
    expect(initial.effectiveModelId).toBe('default');
    expect(initial.imagesEnabled).toBe(false);
    expect(initial.tokenBudget).toBe(64_000);

    const switched = resolveModelSelection(
      baseConfig,
      'default',
      'reasoner',
      'high',
    );
    expect(switched.showModelSelector).toBe(true);
    expect(switched.showReasoningSelector).toBe(true);
    expect(switched.effectiveModelId).toBe('reasoner');
    expect(switched.effectiveReasoningEffort).toBe('high');
    expect(switched.imagesEnabled).toBe(true);
    expect(switched.tokenBudget).toBe(200_000);
  });

  it('hides both selectors for a single non-reasoning model', () => {
    const state = resolveModelSelection(baseConfig, 'locked');
    expect(state.showModelSelector).toBe(false);
    expect(state.showReasoningSelector).toBe(false);
    expect(state.effectiveModelId).toBe('default');
  });

  it('shows only the reasoning selector for a single reasoning-capable model', () => {
    const state = resolveModelSelection(
      baseConfig,
      'reasoningOnly',
      undefined,
      'medium',
    );
    expect(state.showModelSelector).toBe(false);
    expect(state.showReasoningSelector).toBe(true);
    expect(state.effectiveReasoningEffort).toBe('medium');
    expect(state.imagesEnabled).toBe(true);
  });

  it('hides both selectors for external runtime agents', () => {
    const state = resolveModelSelection(
      baseConfig,
      'remote',
      'reasoner',
      'low',
    );
    expect(state.showModelSelector).toBe(false);
    expect(state.showReasoningSelector).toBe(false);
    expect(state.models).toEqual([]);
    expect(state.effectiveReasoningEffort).toBeUndefined();
  });

  it('clears reasoning effort when switching to a non-reasoning model', () => {
    const state = resolveModelSelection(
      baseConfig,
      'default',
      'default',
      'high',
    );
    expect(state.showReasoningSelector).toBe(false);
    expect(state.effectiveReasoningEffort).toBeUndefined();
  });
});
