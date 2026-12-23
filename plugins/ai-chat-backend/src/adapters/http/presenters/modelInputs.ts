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
  ChatModelInputList,
  ChatModelMessage,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { JsonObject, ModelMessage } from '@kwkevinchan/ai-chat-harness';
import type { StepModelInputView } from '../../../application';
import { schemaForModel } from '../../../domain/schemaForModel';

function toChatModelMessage(message: ModelMessage): ChatModelMessage {
  switch (message.role) {
    case 'user':
      return {
        role: 'user',
        content: message.content,
        ...(message.images && {
          images: message.images.map(image => ({ ...image })),
        }),
      };
    case 'assistant':
      return {
        role: 'assistant',
        content: message.content,
        // The opaque `providerMetadata` stays in the backend, as in the items.
        toolCalls: message.toolCalls.map(({ callId, toolId, input }) => ({
          callId,
          toolId,
          input,
        })),
      };
    default:
      return { role: 'tool', callId: message.callId, content: message.content };
  }
}

/**
 * The answer of `GET /sessions/:id/runs/:runId/model-inputs` (D-34). The
 * system prompt of the agent is left out, only its length is given (H-10);
 * the tools are given as the model read them, without what only the host
 * uses.
 */
export function toChatModelInputList(
  views: readonly StepModelInputView[],
): ChatModelInputList {
  return {
    steps: views.map(({ record, input, shortenedOutputs, imagesLeftOut }) => {
      const { layout } = record;
      return {
        step: record.step,
        createdAt: record.createdAt,
        systemPromptChars: record.system.length,
        instructions: [...record.instructions],
        ...(record.provided !== undefined && { context: record.provided }),
        tools: input.tools.map(tool => ({
          id: tool.id,
          description: tool.description,
          inputSchema: schemaForModel(tool.inputSchema) as JsonObject,
        })),
        messages: input.messages.map(toChatModelMessage),
        summarized: layout.summarySeq !== undefined,
        trimmed: {
          earlier: layout.earlierOmitted,
          steps: layout.stepsNoticeAfterSeq !== undefined,
        },
        shortenedOutputs,
        imagesLeftOut,
        images: layout.images,
      };
    }),
  };
}
