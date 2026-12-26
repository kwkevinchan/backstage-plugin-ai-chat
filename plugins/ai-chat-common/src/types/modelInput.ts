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

import type { JsonObject } from '@backstage/types';

/**
 * A message of a model input, in the shape of the chat completion APIs: a
 * `tool` message answers the call `callId` of the `assistant` message before
 * it. The images are named, not sent: `attachmentId` is an image of the
 * session.
 *
 * @public
 */
export type ChatModelMessage =
  | {
      role: 'user';
      content: string;
      images?: { attachmentId: string; mediaType: string; name: string }[];
    }
  | {
      role: 'assistant';
      content: string;
      toolCalls: { callId: string; toolId: string; input: JsonObject }[];
    }
  | { role: 'tool'; callId: string; content: string };

/**
 * What the model got in one step of a run (D-34), made again from the log and
 * the record of the step.
 *
 * - The system prompt of the agent is not given (H-10): `systemPromptChars`
 *   is its length, with the notice about tool output. It is not the skills
 *   list.
 * - `instructions` are what the loop added (the list of skills, the note to
 *   plan first). The skills list is part of the system prefix the model saw.
 *   The note to plan first is not: it is in the last message, with `context`.
 * - `context` is the text of the context providers. The model saw it in that
 *   trailing message, not in the system prompt. `messages` includes the
 *   trailing message when this step had one.
 * - `tools` are the tools the model was offered.
 * - `summarized`: the first message is a summary. `trimmed`: older steps
 *   (`earlier`) or steps of this answer (`steps`) were left out.
 *   `shortenedOutputs`: the outputs that became one line. `imagesLeftOut`:
 *   the messages whose images were left out. `images`: whether the model
 *   reads images; when false, each image is a line that says it was not
 *   sent.
 *
 * @public
 */
export interface ChatStepModelInput {
  step: number;
  createdAt: string;
  systemPromptChars: number;
  instructions: string[];
  context?: string;
  tools: { id: string; description: string; inputSchema: JsonObject }[];
  messages: ChatModelMessage[];
  summarized: boolean;
  trimmed: { earlier: boolean; steps: boolean };
  shortenedOutputs: number;
  imagesLeftOut: number;
  images: boolean;
}

/** The answer of `GET /sessions/:id/runs/:runId/model-inputs`. @public */
export interface ChatModelInputList {
  steps: ChatStepModelInput[];
}
