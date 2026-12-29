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

import { useCallback, useMemo, useRef, useState } from 'react';
import type {
  ChatInputConfig,
  ChatReasoningEffort,
  ChatSession,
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
 * A conversation that does not exist yet. The first message creates its
 * session, or the first image does: an image is uploaded to a session. A
 * model chosen after that is written to the session. The chat page and the
 * panel use it; how each of them opens the session stays with them.
 */
export function useDraftSession(options: {
  api: AiChatApi;
  inputConfig: ChatInputConfig | undefined;
  createSession(model: ReturnType<typeof modelOptionsOf>): Promise<ChatSession>;
  /** Shows an error; it must be stable, like the setter of a state. */
  onError(message: UiText): void;
}) {
  const { api, inputConfig, createSession, onError } = options;
  const [selectedModelId, setSelectedModelId] = useState<string>();
  const [selectedReasoning, setSelectedReasoning] =
    useState<ChatReasoningEffort>();
  const modelSelection = useMemo(
    () =>
      resolveModelSelection(
        inputConfig,
        inputConfig?.defaultAgentId,
        selectedModelId,
        selectedReasoning,
      ),
    [inputConfig, selectedModelId, selectedReasoning],
  );
  const modelOptions = useRef(modelOptionsOf(modelSelection, selectedModelId));
  modelOptions.current = modelOptionsOf(modelSelection, selectedModelId);
  /** The session of the draft, once something created it. */
  const creating = useRef<Promise<ChatSession>>();

  /** Creates the session once. After a failure the next call tries again. */
  const ensureSession = (): Promise<ChatSession> => {
    if (!creating.current) {
      creating.current = createSession(modelOptions.current).catch(cause => {
        creating.current = undefined;
        throw cause;
      });
    }
    return creating.current;
  };

  const images = inputConfig?.images;
  const attachments = useMemo(
    () =>
      images && modelSelection.imagesEnabled
        ? {
            limits: images,
            upload: async (file: File) => {
              const session = await ensureSession();
              return api.uploadAttachment(session.id, file, file.name);
            },
            remove: async (attachmentId: string) => {
              const session = creating.current
                ? await creating.current
                : undefined;
              if (session) await api.deleteAttachment(session.id, attachmentId);
            },
          }
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, images, modelSelection.imagesEnabled],
  );

  const writeModel = useCallback(
    (request: Parameters<AiChatApi['updateSession']>[1]) => {
      creating.current
        ?.then(session => api.updateSession(session.id, request))
        .catch(cause => onError(describeError(cause)));
    },
    [api, onError],
  );

  const changeModel = useCallback(
    (nextModelId: string) => {
      const nextReasoning = reasoningEffortFor(
        modelSelection.models,
        nextModelId,
        selectedReasoning,
      );
      setSelectedModelId(nextModelId);
      setSelectedReasoning(nextReasoning);
      writeModel({
        modelId: nextModelId,
        reasoningEffort: nextReasoning ?? null,
      });
    },
    [modelSelection.models, selectedReasoning, writeModel],
  );

  const changeReasoning = useCallback(
    (nextEffort: ChatReasoningEffort | undefined) => {
      setSelectedReasoning(nextEffort);
      writeModel({ reasoningEffort: nextEffort ?? null });
    },
    [writeModel],
  );

  const resetModel = () => {
    setSelectedModelId(undefined);
    setSelectedReasoning(undefined);
  };

  return {
    creating,
    ensureSession,
    attachments,
    modelSelection,
    changeModel,
    changeReasoning,
    resetModel,
  };
}
