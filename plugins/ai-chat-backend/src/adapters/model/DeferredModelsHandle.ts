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

import { InputError } from '@backstage/errors';
import type { ModelClient } from '@kwkevinchan/ai-chat-harness';
import type {
  AiChatEmbeddingClient,
  AiChatGenerateTextInput,
  AiChatGenerateTextResult,
  AiChatModelsHandle,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { DEFAULT_MODEL_ID } from '../../application';

/**
 * Implements {@link AiChatModelsHandle} over the `ModelClient` and
 * `AiChatEmbeddingClient` maps initialized by `ai-chat-backend`.
 */
export function createManagedModelsHandle(deps: {
  models: ReadonlyMap<string, ModelClient>;
  embeddings: ReadonlyMap<string, AiChatEmbeddingClient>;
}): AiChatModelsHandle {
  return {
    async generateText(
      input: AiChatGenerateTextInput,
    ): Promise<AiChatGenerateTextResult> {
      const id = input.modelId?.trim() || DEFAULT_MODEL_ID;
      const client = deps.models.get(id);
      if (!client) {
        throw new InputError(`unknown model ${id}`);
      }
      let text = '';
      for await (const chunk of client.stream(
        {
          system: input.system ?? '',
          messages: [{ role: 'user', content: input.prompt }],
          tools: [],
        },
        {
          signal: input.signal ?? new AbortController().signal,
          sessionId: 'ai-chat-models',
        },
      )) {
        if (chunk.type === 'text') {
          text += chunk.text;
        }
      }
      return { text };
    },
    async getEmbeddingClient(
      embeddingId?: string,
    ): Promise<AiChatEmbeddingClient | undefined> {
      const id = embeddingId?.trim() || DEFAULT_MODEL_ID;
      return deps.embeddings.get(id);
    },
  };
}

/**
 * Lazy {@link AiChatModelsHandle} handed to backend modules during their
 * `init()`, before `ai-chat-backend` initializes its providers. Calls wait
 * until {@link DeferredModelsHandle.connect} attaches the real handle.
 */
export class DeferredModelsHandle implements AiChatModelsHandle {
  private handle?: AiChatModelsHandle;
  private readonly waiting: Array<(handle: AiChatModelsHandle) => void> = [];

  connect(handle: AiChatModelsHandle): void {
    this.handle = handle;
    for (const resolve of this.waiting.splice(0)) {
      resolve(handle);
    }
  }

  private async ready(): Promise<AiChatModelsHandle> {
    if (this.handle) return this.handle;
    return new Promise<AiChatModelsHandle>(resolve => {
      this.waiting.push(resolve);
    });
  }

  async generateText(
    input: AiChatGenerateTextInput,
  ): Promise<AiChatGenerateTextResult> {
    const handle = await this.ready();
    return handle.generateText(input);
  }

  async getEmbeddingClient(
    embeddingId?: string,
  ): Promise<AiChatEmbeddingClient | undefined> {
    const handle = await this.ready();
    return handle.getEmbeddingClient(embeddingId);
  }
}
