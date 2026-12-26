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

import type { JsonObject, JsonValue } from '../../domain';
import { isRecord } from '../../domain/item';
import type { HarnessEvent } from '../events';
import type { IdGenerator } from '../ports/IdGenerator';
import type { ModelChunk, ModelFinishReason } from '../ports/ModelClient';
import { usageOf } from './observe';

const FINISH_REASONS: ReadonlySet<string> = new Set([
  'stop',
  'length',
  'content_filter',
  'tool_calls',
  'other',
]);

/** A tool call as the model asked for it. */
export type RequestedCall = {
  /** The id of the call in the log, also the `draftId` in the events. */
  callId: string;
  modelCallId: string;
  toolId: string;
  input: JsonValue;
  providerMetadata?: JsonObject;
};

/** A text that grows while the model writes it. */
type StreamedText = {
  text: string;
  /** Set once the text is not blank: the id of its events. */
  draftId?: string;
};

/** What the model has answered so far. */
export type ModelAnswer = {
  message: StreamedText;
  reasoning: StreamedText & { providerMetadata?: JsonObject };
  calls: RequestedCall[];
  usage?: { inputTokens: number; outputTokens: number };
  finishReason?: ModelFinishReason;
};

export function emptyAnswer(): ModelAnswer {
  return { message: { text: '' }, reasoning: { text: '' }, calls: [] };
}

/**
 * Reads the answer of the model into `answer` and sends the events of it. What
 * was read before the stream throws stays in `answer`.
 */
export async function* readModelStream(
  chunks: AsyncIterable<ModelChunk>,
  ids: IdGenerator,
  answer: ModelAnswer,
): AsyncGenerator<HarnessEvent, void> {
  for await (const chunk of chunks) {
    if (chunk.type === 'usage') {
      answer.usage = usageOf(chunk) ?? answer.usage;
    } else if (chunk.type === 'text') {
      yield* addText(answer.message, 'agent_message', chunk.text, ids);
    } else if (chunk.type === 'reasoning') {
      if (chunk.providerMetadata) {
        answer.reasoning.providerMetadata = mergeProviderMetadata(
          answer.reasoning.providerMetadata,
          chunk.providerMetadata,
        );
      }
      yield* addText(answer.reasoning, 'reasoning', chunk.text, ids);
    } else if (chunk.type === 'tool_call') {
      const callId = ids.next();
      answer.calls.push({
        callId,
        modelCallId: chunk.modelCallId,
        toolId: chunk.toolId,
        input: chunk.input,
        ...(chunk.providerMetadata && {
          providerMetadata: chunk.providerMetadata,
        }),
      });
      yield {
        type: 'item.started',
        draftId: callId,
        kind: 'tool_call',
        modelCallId: chunk.modelCallId,
      };
    } else if (chunk.type === 'finish' && FINISH_REASONS.has(chunk.reason)) {
      answer.finishReason = chunk.reason;
    }
    // A chunk of another type, from a newer or a foreign client, is ignored.
  }
}

/**
 * Adds `added` to `target`. Leading blank text is held back: a blank answer is
 * not an item, and neither is blank reasoning.
 */
function* addText(
  target: StreamedText,
  kind: 'agent_message' | 'reasoning',
  added: string,
  ids: IdGenerator,
): Generator<HarnessEvent, void> {
  target.text += added;
  if (target.text.trim().length === 0) return;
  if (target.draftId === undefined) {
    target.draftId = ids.next();
    yield { type: 'item.started', draftId: target.draftId, kind };
    yield { type: 'item.delta', draftId: target.draftId, text: target.text };
  } else if (added.length > 0) {
    yield { type: 'item.delta', draftId: target.draftId, text: added };
  }
}

/**
 * Merges the opaque metadata of reasoning chunks one level deep: each
 * provider keeps its own key, and a later chunk adds to (or replaces single
 * fields of) the entry of its provider instead of dropping earlier fields.
 */
function mergeProviderMetadata(
  current: JsonObject | undefined,
  next: JsonObject,
): JsonObject {
  const merged: JsonObject = { ...current };
  for (const [key, value] of Object.entries(next)) {
    const previous = merged[key];
    merged[key] =
      isRecord(previous) && isRecord(value) ? { ...previous, ...value } : value;
  }
  return merged;
}
