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

import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  ChatInputConfig,
  ChatReasoningEffort,
  ChatSessionDetail,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatApi } from '../api';
import {
  modelOptionsOf,
  reasoningEffortFor,
  resolveModelSelection,
} from '../domain/modelSelector';
import type { UiText } from '../domain/uiText';
import { describeError } from './describeError';

/**
 * The model, the reasoning effort, the toolsets and the automatic approval of
 * a session. A change shows at once, and goes back when the backend refuses it.
 */
export function useSessionSettings(options: {
  api: AiChatApi;
  detail: ChatSessionDetail;
  inputConfig: ChatInputConfig | undefined;
}) {
  const { api, detail, inputConfig } = options;
  const sessionId = detail.session.id;
  const [selectedModelId, setSelectedModelId] = useState<string | undefined>(
    detail.session.modelId,
  );
  const [selectedReasoning, setSelectedReasoning] = useState<
    ChatReasoningEffort | undefined
  >(detail.session.reasoningEffort);
  const modelSelection = useMemo(
    () =>
      resolveModelSelection(
        inputConfig,
        detail.session.agentId,
        selectedModelId,
        selectedReasoning,
      ),
    [detail.session.agentId, inputConfig, selectedModelId, selectedReasoning],
  );
  const [enabledToolsets, setEnabledToolsets] = useState(
    detail.session.enabledToolsets,
  );
  const [committedModelId, setCommittedModelId] = useState(
    detail.session.modelId,
  );
  useEffect(() => {
    setCommittedModelId(detail.session.modelId);
  }, [detail.session.id, detail.session.modelId]);
  const [autoApprove, setAutoApprove] = useState(
    detail.session.autoApproveTasks === true,
  );
  const [error, setError] = useState<UiText>();

  const changeModel = useCallback(
    async (nextModelId: string) => {
      const beforeModel = selectedModelId;
      const beforeReasoning = selectedReasoning;
      const nextReasoning = reasoningEffortFor(
        modelSelection.models,
        nextModelId,
        beforeReasoning,
      );
      setSelectedModelId(nextModelId);
      setSelectedReasoning(nextReasoning);
      try {
        const updated = await api.updateSession(sessionId, {
          modelId: nextModelId,
          ...(nextReasoning === undefined && beforeReasoning !== undefined
            ? { reasoningEffort: null }
            : {}),
        });
        const resolvedModelId = updated.modelId ?? nextModelId;
        setSelectedModelId(resolvedModelId);
        setCommittedModelId(resolvedModelId);
        setSelectedReasoning(updated.reasoningEffort);
        setError(undefined);
      } catch (cause) {
        setSelectedModelId(beforeModel);
        setSelectedReasoning(beforeReasoning);
        setError(describeError(cause));
      }
    },
    [api, modelSelection.models, selectedModelId, selectedReasoning, sessionId],
  );

  const changeReasoning = useCallback(
    async (nextEffort: ChatReasoningEffort | undefined) => {
      const beforeReasoning = selectedReasoning;
      setSelectedReasoning(nextEffort);
      try {
        const updated = await api.updateSession(sessionId, {
          reasoningEffort: nextEffort ?? null,
        });
        setSelectedReasoning(updated.reasoningEffort);
        setError(undefined);
      } catch (cause) {
        setSelectedReasoning(beforeReasoning);
        setError(describeError(cause));
      }
    },
    [api, selectedReasoning, sessionId],
  );

  const changeAutoApprove = useCallback(
    async (next: boolean) => {
      const before = autoApprove;
      setAutoApprove(next);
      try {
        const updated = await api.updateSession(sessionId, {
          autoApproveTasks: next,
        });
        setAutoApprove(updated.autoApproveTasks === true);
        setError(undefined);
      } catch (cause) {
        setAutoApprove(before);
        setError(describeError(cause));
      }
    },
    [api, autoApprove, sessionId],
  );

  const changeToolsets = useCallback(
    async (next: string[]) => {
      const before = enabledToolsets;
      setEnabledToolsets(next);
      try {
        const session = await api.updateSession(sessionId, {
          enabledToolsets: next,
        });
        setEnabledToolsets(session.enabledToolsets);
        setError(undefined);
      } catch (cause) {
        setEnabledToolsets(before);
        setError(describeError(cause));
      }
    },
    [api, enabledToolsets, sessionId],
  );

  return {
    modelSelection,
    modelOptions: modelOptionsOf(modelSelection, selectedModelId),
    enabledToolsets,
    /** Changes when the tools of the session may have changed. */
    toolsKey: `${enabledToolsets.join(',')}|${committedModelId ?? ''}`,
    autoApprove,
    /** The error of the last change. */
    error,
    changeModel,
    changeReasoning,
    changeAutoApprove,
    changeToolsets,
  };
}
