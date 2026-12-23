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
  inCausalOrder,
  withoutLostInserts,
  withoutRetried,
} from '../inputs';
import type { Item } from '../item';
import { lookupOf, toSegments, type Segment } from './messages';
import { layoutOf } from './layout';
import { leaveOutImages, shortenOutputs, sumTokens } from './trim';
import { estimateTokens, tokensPerImageOf } from './tokens';
import {
  SUMMARY_PROMPT,
  SUMMARY_RESERVE_TOKENS,
  type ContextBudget,
  type ModelInput,
  type ModelInputExtra,
  type PromptOverrides,
  type SummaryPlan,
} from './types';

/**
 * Says whether the old steps of the log should become a summary, and which
 * ones (H-09). The answer is `undefined` when the input fits the budget after
 * the old tool outputs are shortened, when there is no old step to cover, and
 * when a summary would not help because the parts that stay (the system
 * prompt, the trailing context, the tools, the newest user message and the newest steps) leave less
 * than `SUMMARY_RESERVE_TOKENS` of the budget (a tenth of a small one). The newest `keepRecentSteps`
 * steps (at least one) and the newest user message are never covered. A step
 * is covered whole or not at all: when a message was inserted while a call
 * ran, the answers to the call come after it by `seq`, and the summary ends
 * before the step of the call. The arguments are the ones of
 * `buildModelInput`.
 *
 * @public
 */
export function planSummary(
  items: readonly Item[],
  agent: AgentDefinition,
  extra: ModelInputExtra,
  budget: ContextBudget,
): SummaryPlan | undefined {
  const visible = withoutRetried(withoutLostInserts(items));
  const layout = layoutOf(visible, agent, extra, budget);
  if (layout.old.length === 0) return undefined;
  // A summary cannot make room when the parts that always stay, with the
  // room a summary takes, are over the budget already: it would be written
  // again at every step and the input would not shrink.
  const perImage = tokensPerImageOf(budget);
  const kept =
    layout.fixedTokens +
    sumTokens(layout.pinned, perImage) +
    sumTokens(
      layout.mid.filter(segment => segment.inserted),
      perImage,
    ) +
    sumTokens(layout.recent, perImage) +
    Math.min(SUMMARY_RESERVE_TOKENS, Math.ceil(budget.tokenBudget / 10));
  if (kept > budget.tokenBudget) return undefined;

  const copy = (segments: Segment[]) =>
    segments.map(segment => ({ ...segment, messages: [...segment.messages] }));
  const old = copy(layout.old);
  const mid = copy(layout.mid);
  let total =
    layout.fixedTokens +
    sumTokens(old, perImage) +
    sumTokens(layout.pinned, perImage) +
    sumTokens(mid, perImage) +
    sumTokens(layout.recent, perImage);
  total = shortenOutputs(old, total, budget.tokenBudget);
  total = shortenOutputs(mid, total, budget.tokenBudget);
  total = leaveOutImages(old, total, budget);
  if (total <= budget.tokenBudget) return undefined;

  // The first message of the run is never covered: the summary stops before
  // it, and so before the messages inserted after it.
  const coversUpToSeq = layout.boundarySeq - 1;
  const after = layout.coveredUpTo;
  return {
    coversUpToSeq,
    ...(layout.previousSummary !== undefined
      ? { previousSummary: layout.previousSummary }
      : {}),
    items: visible.filter(
      item =>
        item.kind !== 'summary' &&
        item.seq > after &&
        item.seq <= coversUpToSeq,
    ),
  };
}

/** The longest tool output the summary request carries, in characters. */
const SUMMARY_OUTPUT_LIMIT = 1500;

/**
 * The request that makes the summary of `plan`: the old steps as one text, the
 * newest part kept when the text is longer than `budget.tokenBudget`. It has
 * no tools.
 *
 * @public
 */
export function buildSummaryInput(
  plan: SummaryPlan,
  budget: ContextBudget,
  prompts?: PromptOverrides,
): ModelInput {
  const summaryPrompt = prompts?.summary ?? SUMMARY_PROMPT;
  const lookup = lookupOf(plan.items);
  const lines: string[] = [];
  const toolOf = new Map<string, string>();
  for (const segment of toSegments(
    inCausalOrder(plan.items),
    lookup,
    undefined,
    prompts,
  )) {
    for (const message of segment.messages) {
      if (message.role === 'user') {
        const images = (segment.attachments ?? []).map(
          ref => `[image: ${ref.name}]`,
        );
        lines.push(`User: ${[message.content, ...images].join('\n')}`);
      } else if (message.role === 'assistant') {
        if (message.content.length > 0) {
          lines.push(`Agent: ${message.content}`);
        }
        for (const call of message.toolCalls) {
          toolOf.set(call.callId, call.toolId);
          lines.push(
            `Agent called ${call.toolId} with ${JSON.stringify(call.input)}`,
          );
        }
      } else {
        const text =
          message.content.length > SUMMARY_OUTPUT_LIMIT
            ? `${message.content.slice(0, SUMMARY_OUTPUT_LIMIT)} [cut]`
            : message.content;
        lines.push(
          `Result of ${toolOf.get(message.callId) ?? 'a tool'}: ${text}`,
        );
      }
    }
  }
  const head =
    plan.previousSummary !== undefined
      ? [`Summary so far:\n${plan.previousSummary}`]
      : [];
  const room =
    budget.tokenBudget -
    estimateTokens(summaryPrompt) -
    head.reduce((sum, line) => sum + estimateTokens(line), 0);
  let used = 0;
  let first = lines.length;
  while (first > 0) {
    const size = estimateTokens(lines[first - 1]) + 1;
    if (used + size > room && first < lines.length) break;
    used += size;
    first--;
  }
  const kept = lines.slice(first);
  const cut = first > 0 ? ['[The earlier part is left out.]'] : [];
  return {
    system: summaryPrompt,
    messages: [
      {
        role: 'user',
        content: [...head, ...cut, ...kept].join('\n\n'),
      },
    ],
    tools: [],
  };
}
