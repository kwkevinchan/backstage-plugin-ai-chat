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
  ChatModelInfo,
  ChatReasoningEffort,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { cx } from './styles';

export interface ModelSelectorProps {
  /** Whether to display the model dropdown (>1 allowed model). */
  showModelSelector: boolean;
  /** Whether to display the reasoning effort dropdown (`reasoning: true`). */
  showReasoningSelector: boolean;
  /** Allowed models for the active agent. */
  models: ChatModelInfo[];
  /** Currently selected model id. */
  modelId?: string;
  /** Currently selected reasoning effort (`undefined` means Default). */
  reasoningEffort?: ChatReasoningEffort;
  /** Disables the selectors while a run is active or a request is in flight. */
  disabled?: boolean;
  onModelChange(modelId: string): void;
  onReasoningChange(effort: ChatReasoningEffort | undefined): void;
}

const EFFORT_OPTIONS: { value: '' | ChatReasoningEffort; label: string }[] = [
  { value: '', label: 'Reasoning: Default' },
  { value: 'low', label: 'Reasoning: Low' },
  { value: 'medium', label: 'Reasoning: Medium' },
  { value: 'high', label: 'Reasoning: High' },
];

function modelLabel(model: ChatModelInfo): string {
  return model.title ?? model.id;
}

/**
 * Compact model switcher and reasoning effort selectors shown in the composer
 * toolbar only when the agent allows multiple models or the selected model
 * supports configurable reasoning effort.
 */
export function ModelSelector(props: ModelSelectorProps) {
  if (!props.showModelSelector && !props.showReasoningSelector) {
    return null;
  }

  return (
    <span className={cx('chat-model-controls')}>
      {props.showModelSelector && (
        <select
          className={cx('chat-model-select')}
          aria-label="Model"
          value={props.modelId ?? props.models[0]?.id ?? ''}
          disabled={props.disabled}
          onChange={event => props.onModelChange(event.target.value)}
        >
          {props.models.map(model => (
            <option key={model.id} value={model.id}>
              {modelLabel(model)}
            </option>
          ))}
        </select>
      )}
      {props.showReasoningSelector && (
        <select
          className={cx('chat-model-select')}
          aria-label="Reasoning effort"
          value={props.reasoningEffort ?? ''}
          disabled={props.disabled}
          onChange={event => {
            const value = event.target.value as '' | ChatReasoningEffort;
            props.onReasoningChange(value === '' ? undefined : value);
          }}
        >
          {EFFORT_OPTIONS.map(option => (
            <option key={option.value || 'default'} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </span>
  );
}
