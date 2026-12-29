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
import type { Translate } from '../translation';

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
export function stepNotes(t: Translate, step: ChatStepModelInput): string[] {
  // The plural form and the number as text.
  const amount = (value: number) => ({
    count: value,
    number: value.toLocaleString('en-US'),
  });
  return [
    t('modelInputs.systemPrompt', amount(step.systemPromptChars)),
    ...(step.summarized ? [t('modelInputs.summarized')] : []),
    ...(step.trimmed.earlier ? [t('modelInputs.earlierOmitted')] : []),
    ...(step.trimmed.steps ? [t('modelInputs.stepsOmitted')] : []),
    ...(step.shortenedOutputs > 0
      ? [t('modelInputs.outputsShortened', amount(step.shortenedOutputs))]
      : []),
    ...(step.imagesLeftOut > 0
      ? [t('modelInputs.imagesOmitted', amount(step.imagesLeftOut))]
      : []),
    ...(step.images ? [] : [t('modelInputs.noImages')]),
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
