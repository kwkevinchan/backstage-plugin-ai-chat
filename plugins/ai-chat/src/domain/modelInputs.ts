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

import {
  messageIdOfRun,
  type ChatModelMessage,
  type ChatStepModelInput,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';

/** The id of the run of an assistant message, or none for a message of no run. */
export function runIdOfMessage(messageId: string): string | undefined {
  const prefix = messageIdOfRun('');
  return messageId.startsWith(prefix) && messageId.length > prefix.length
    ? messageId.slice(prefix.length)
    : undefined;
}

const count = (value: number, one: string, many: string) =>
  `${value.toLocaleString('en-US')} ${value === 1 ? one : many}`;

/** The title of the block of one step. */
export function stepTitle(step: ChatStepModelInput): string {
  return [
    `Step ${step.step}`,
    count(step.messages.length, 'message', 'messages'),
    count(step.tools.length, 'tool', 'tools'),
  ].join(' · ');
}

/**
 * What the screen says about the input of a step besides its messages: the
 * system prompt that is not shown, and what the budget did.
 */
export function stepNotes(step: ChatStepModelInput): string[] {
  return [
    `The system prompt of the agent (${count(
      step.systemPromptChars,
      'character',
      'characters',
    )}) is not shown.`,
    ...(step.summarized
      ? ['A summary stands for the earlier part of the conversation.']
      : []),
    ...(step.trimmed.earlier
      ? ['Earlier parts of the conversation were left out.']
      : []),
    ...(step.trimmed.steps
      ? ['Some earlier steps of this answer were left out.']
      : []),
    ...(step.shortenedOutputs > 0
      ? [
          `${count(
            step.shortenedOutputs,
            'tool output was',
            'tool outputs were',
          )} shortened to one line.`,
        ]
      : []),
    ...(step.imagesLeftOut > 0
      ? [
          `The images of ${count(
            step.imagesLeftOut,
            'message were',
            'messages were',
          )} left out.`,
        ]
      : []),
    ...(step.images ? [] : ['The model does not read images.']),
  ];
}

/** The label of a message: who wrote it, for the model. */
export function messageLabel(message: ChatModelMessage): string {
  switch (message.role) {
    case 'user':
      return 'User';
    case 'assistant':
      return 'Assistant';
    default:
      return `Result of ${message.callId}`;
  }
}

/** JSON text indented for reading; other text as it is. */
export function readableJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}
