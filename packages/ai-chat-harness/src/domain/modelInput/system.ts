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

import type { AgentDefinition } from '../agent';
import {
  noticeOf,
  SUMMARY_LABEL,
  SUMMARY_NOTICE,
  TRAILING_CONTEXT_NOTICE,
  UNTRUSTED_OUTPUT_NOTICE,
} from './notices';
import type { ModelMessage, PromptOverrides } from './types';

export function joinParts(parts: readonly (string | undefined)[]): string {
  return parts
    .filter(part => part !== undefined && part.length > 0)
    .join('\n\n');
}

/** The static prefix: the prompt of the agent, the optional notice, then `instructions`. */
export function systemPromptOf(
  agent: AgentDefinition,
  instructions: readonly string[],
  prompts?: PromptOverrides,
): string {
  const toolResultNotice = noticeOf(
    prompts?.toolResultNotice,
    UNTRUSTED_OUTPUT_NOTICE,
  );
  return joinParts([agent.systemPrompt, toolResultNotice, ...instructions]);
}

/** The first message of an input that starts with the summary `text`. */
export function summaryMessage(
  text: string,
  prompts?: PromptOverrides,
): ModelMessage {
  const notice =
    noticeOf(prompts?.summaryNotice, SUMMARY_NOTICE) ?? SUMMARY_LABEL;
  return { role: 'user', content: `${notice}\n${text}` };
}

/**
 * The prefix context message, or `''` when this step has no prefix context.
 * Placed as the first `user` message before any summary and conversation
 * history so prompt prefix caching stays valid while keeping untrusted data
 * outside `system`.
 */
export function prefixContent(parts: readonly string[] | undefined): string {
  return joinParts(parts ?? []);
}

/**
 * The trailing context message, or `''` when this step adds nothing dynamic.
 * The notice is part of the message, so its tokens count as `context`.
 */
export function trailingContent(parts: readonly string[]): string {
  const body = joinParts(parts);
  if (body.length === 0) return '';
  return `${TRAILING_CONTEXT_NOTICE}\n\n${body}`;
}

/**
 * The system prompt of the agent with the notice about tool output, as
 * {@link ModelInputRecord} keeps it.
 *
 * @public
 */
export function baseSystemPromptOf(
  agent: AgentDefinition,
  prompts?: PromptOverrides,
): string {
  return systemPromptOf(agent, [], prompts);
}
