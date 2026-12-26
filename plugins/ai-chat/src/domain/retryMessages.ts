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

import type { ChatUiMessage } from './types';

/** Collapses the trailing answer text of the last assistant message into a `Previous answer` part. */
export function collapseLastAnswer(messages: ChatUiMessage[]): ChatUiMessage[] {
  // Unread inserted messages can follow the answer; they are skipped. A normal
  // user message or a `Retried` divider stops the search, so the answer of the
  // previous question is never collapsed.
  let index = messages.length - 1;
  while (
    index >= 0 &&
    messages[index].parts.some(part => part.type === 'data-unread')
  ) {
    index -= 1;
  }
  const last = messages[index];
  if (!last || last.role !== 'assistant') return messages;
  let lastToolIdx = -1;
  for (let i = last.parts.length - 1; i >= 0; i -= 1) {
    if ('toolCallId' in last.parts[i]) {
      lastToolIdx = i;
      break;
    }
  }
  let textIdx = -1;
  for (let i = last.parts.length - 1; i > lastToolIdx; i -= 1) {
    if (last.parts[i].type === 'text') {
      textIdx = i;
      break;
    }
  }
  if (textIdx < 0) return messages;
  const textPart = last.parts[textIdx] as { type: 'text'; text: string };
  const nextParts = [...last.parts];
  nextParts[textIdx] = {
    type: 'data-previous-answer',
    id: `previous-answer-${last.id}-${textIdx}`,
    data: { text: textPart.text },
  };
  return [
    ...messages.slice(0, index),
    { ...last, parts: nextParts },
    ...messages.slice(index + 1),
  ];
}

/**
 * Copies persisted item sequence numbers from a fresh session snapshot onto
 * matching live messages when their count and roles align, without replacing
 * message ids or parts.
 */
export function attachPersistedSeq(
  current: ChatUiMessage[],
  persisted: readonly ChatUiMessage[],
): ChatUiMessage[] {
  if (current.length === 0 || current.length !== persisted.length) {
    return current;
  }
  let changed = false;
  const next = current.map((message, index) => {
    const stored = persisted[index];
    if (message.role !== stored.role) return message;
    const seq = stored.metadata?.seq;
    if (seq === undefined || message.metadata?.seq === seq) return message;
    changed = true;
    return {
      ...message,
      metadata: {
        ...message.metadata,
        seq,
      },
    };
  });
  return changed ? next : current;
}
