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
import { withoutLostInserts, withoutRetried } from '../inputs';
import type { Item } from '../item';
import { layoutOf } from './layout';
import { attachPage, type Segment } from './messages';
import { EARLIER_OMITTED, STEPS_OMITTED } from './notices';
import { rangesOf, runsOf } from './ranges';
import { trailingContent } from './system';
import { estimateTokens, tokensOfMessage, tokensPerImageOf } from './tokens';
import {
  leaveOutImages,
  shortenOutputs,
  sumTokens,
  tokensOfSegment,
} from './trim';
import { sortToolsById } from './tools';
import type {
  ContextBudget,
  ModelInput,
  ModelInputExtra,
  ModelInputLayout,
  ModelInputSize,
  ModelMessage,
} from './types';

/**
 * Works out what to send to the model from the log (A-05). The log is not
 * changed.
 *
 * - `user_message` becomes a `user` message.
 * - An `agent_message` and the `tool_call` items of the same step become one
 *   `assistant` message. Calls with no text before them become an
 *   `assistant` message with empty text.
 * - Each call gets a `tool` message, whatever happened to it: the result, or
 *   a result that says the user denied it, that its input was invalid, that
 *   its result is unknown, or that it did not run. A call never stands without
 *   an answer, because the model API rejects that.
 * - `approval`, `tool_started`, `plan_update` and `note` items are not
 *   messages. `reasoning` of the current turn (after the latest user message
 *   that is not inserted) is sent back on that turn's assistant messages,
 *   with `providerMetadata` when present (D-33). Reasoning of earlier turns
 *   is not sent, and neither is reasoning in the request of a summary. The
 *   `providerMetadata` of a `tool_call` follows the same rule.
 * - The output of a tool appears only in a `tool` message, as data (S-03).
 * - The newest `summary` item replaces the items up to its `coversUpToSeq`:
 *   those are not sent, and the text of the summary is the first message.
 * - The messages of the run are always sent as written: the first message
 *   (the newest `user_message` that is not inserted) and the messages
 *   inserted after it. An inserted message comes before the first model
 *   output that read it (`readUpToSeq`), so after every output that did not,
 *   with the tool results of those steps; a message no output has read comes
 *   last. A summary covers by `seq`, up to the first message of the run, so
 *   the order does not matter to it.
 * - An inserted message that the model never read, in a run that has ended, is
 *   not sent: the user is told it was not read and may send it again.
 *
 * The input stays within `budget.tokenBudget` (H-09, sizes by
 * {@link estimateTokens}) when it can, in this order: the outputs of the old
 * tool calls become one line, oldest first; then the oldest steps are left
 * out; when that happens and there is no summary, the first message says
 * that the earlier part was left out. Steps of the current answer (after the
 * newest user message) that are left out are announced after that message,
 * with or without a summary. The newest `keepRecentSteps` steps are
 * never changed, so a log whose
 * recent steps alone are too big gives an input over the budget. Steps are
 * cut whole: a tool call and its answer stay together. {@link planSummary}
 * says when the old steps should become a `summary` instead of being left
 * out.
 *
 * @public
 */
export function buildModelInput(
  items: readonly Item[],
  agent: AgentDefinition,
  extra: ModelInputExtra,
  budget: ContextBudget,
): ModelInput {
  return assemble(items, agent, extra, budget).input;
}

/**
 * What {@link buildModelInput} left out of the input to stay within the
 * budget, so the screen can say so: `earlier` is true when older steps (before
 * the newest user message) are left out, `steps` when steps of the current
 * answer (after it) are. Both are false when nothing is left out. A summary
 * covers what it covers without being "left out"; what the budget still
 * removes after it counts.
 *
 * @public
 */
export function trimmedPartsOf(
  items: readonly Item[],
  agent: AgentDefinition,
  extra: ModelInputExtra,
  budget: ContextBudget,
): { earlier: boolean; steps: boolean } {
  const { earlier, steps } = assemble(items, agent, extra, budget);
  return { earlier, steps };
}

/**
 * Builds the model input and reports what was trimmed in one pass, with the
 * size of the input (O-01) and what the budget decided (`layout`, D-34).
 *
 * @public
 */
export function modelInputOf(
  items: readonly Item[],
  agent: AgentDefinition,
  extra: ModelInputExtra,
  budget: ContextBudget,
): {
  input: ModelInput;
  trimmed: { earlier: boolean; steps: boolean };
  size: ModelInputSize;
  layout: ModelInputLayout;
} {
  const { input, earlier, steps, summaryMessages, layout } = assemble(
    items,
    agent,
    extra,
    budget,
  );
  const contextText = trailingContent(extra.context);
  const summary = summaryMessages.length;
  const size = sizeOf(
    input.messages.slice(summary, contextText.length > 0 ? -1 : undefined),
    budget,
    {
      system: estimateTokens(input.system),
      context: estimateTokens(contextText),
      tools: estimateTokens(JSON.stringify(input.tools)),
      summary: input.messages
        .slice(0, summary)
        .reduce((sum, m) => sum + tokensOfMessage(m, 0), 0),
    },
  );
  return {
    input,
    trimmed: { earlier, steps },
    layout,
    size: {
      ...size,
      tools: input.tools.length,
      summarized: summary > 0,
      trimmed: [
        ...(earlier ? (['earlier'] as const) : []),
        ...(steps ? (['steps'] as const) : []),
      ],
    },
  };
}

/**
 * The size of any model input, such as the request of a summary: the system
 * prompt counts as `system`, every message as `history`.
 *
 * @public
 */
export function sizeOfModelInput(
  input: ModelInput,
  budget: ContextBudget,
): ModelInputSize {
  return {
    ...sizeOf(input.messages, budget, {
      system: estimateTokens(input.system),
      context: 0,
      tools: estimateTokens(JSON.stringify(input.tools)),
      summary: 0,
    }),
    tools: input.tools.length,
    summarized: false,
    trimmed: [],
  };
}

function sizeOf(
  messages: readonly ModelMessage[],
  budget: ContextBudget,
  fixed: { system: number; context: number; tools: number; summary: number },
): Omit<ModelInputSize, 'tools' | 'summarized' | 'trimmed'> {
  const perImage = tokensPerImageOf(budget);
  let history = 0;
  let images = 0;
  for (const message of messages) {
    history += tokensOfMessage(message, 0);
    if (message.role === 'user') images += message.images?.length ?? 0;
  }
  const parts = { ...fixed, history, images: images * perImage };
  return {
    estimatedTokens:
      parts.system +
      parts.context +
      parts.tools +
      parts.summary +
      parts.history +
      parts.images,
    budgetTokens: budget.tokenBudget,
    parts,
    messages: messages.length,
    images,
  };
}

function assemble(
  items: readonly Item[],
  agent: AgentDefinition,
  extra: ModelInputExtra,
  budget: ContextBudget,
): {
  input: ModelInput;
  earlier: boolean;
  steps: boolean;
  summaryMessages: ModelMessage[];
  layout: ModelInputLayout;
} {
  const layout = layoutOf(
    withoutRetried(withoutLostInserts(items)),
    agent,
    extra,
    budget,
  );
  const perImage = tokensPerImageOf(budget);
  const copy = (segments: Segment[]) =>
    segments.map(segment => ({
      ...segment,
      messages: [...segment.messages],
      ...(segment.page ? { page: { ...segment.page } } : {}),
    }));
  const old = copy(layout.old);
  const pinned = copy(layout.pinned);
  const mid = copy(layout.mid);
  const recent = copy(layout.recent);
  let total =
    layout.fixedTokens +
    sumTokens(old, perImage) +
    sumTokens(pinned, perImage) +
    sumTokens(mid, perImage) +
    sumTokens(recent, perImage);

  const shortened = new Set<string>();
  const imagesLeftOut = new Set(layout.imagesLeftOut);
  const omitted = new Set<number>();
  total = shortenOutputs(old, total, budget.tokenBudget, shortened);
  total = shortenOutputs(mid, total, budget.tokenBudget, shortened);
  total = leaveOutImages(old, total, budget, imagesLeftOut);
  // Still too big: leave the oldest steps out, and say so in a message that
  // is part of the size. Without a summary, the earlier part is announced
  // first (which also keeps the input starting with a user message); the steps
  // of the current answer are announced after its question, summary or not.
  const hasSummary = layout.summaryMessages.length > 0;
  let earlier = false;
  let steps = false;
  while (old.length > 0 && total > budget.tokenBudget) {
    const [dropped] = old.splice(0, 1);
    omitted.add(dropped.firstSeq);
    total -= tokensOfSegment(dropped, perImage);
    if (dropped.page?.attached) {
      const next = [...old, ...pinned, ...mid, ...recent].find(
        segment => segment.page !== undefined,
      );
      if (
        next?.page &&
        next.page.key === dropped.page.key &&
        !next.page.attached
      ) {
        const before = tokensOfSegment(next, perImage);
        if (attachPage(next)) {
          total += tokensOfSegment(next, perImage) - before;
        }
      }
    }
    if (!earlier && !hasSummary) total += estimateTokens(EARLIER_OMITTED);
    earlier = true;
  }
  // The messages inserted into the run stay, as the first message does.
  while (total > budget.tokenBudget) {
    const at = mid.findIndex(segment => !segment.inserted);
    if (at < 0) break;
    const [dropped] = mid.splice(at, 1);
    omitted.add(dropped.firstSeq);
    total -= tokensOfSegment(dropped, perImage);
    if (!steps) total += estimateTokens(STEPS_OMITTED);
    steps = true;
  }

  const messages: ModelMessage[] = [...layout.summaryMessages];
  if (earlier && !hasSummary) {
    messages.push({ role: 'user', content: EARLIER_OMITTED });
  }
  for (const segment of old) messages.push(...segment.messages);
  for (const segment of pinned) messages.push(...segment.messages);
  if (steps) messages.push({ role: 'user', content: STEPS_OMITTED });
  for (const segment of [...mid, ...recent]) {
    messages.push(...segment.messages);
  }
  const contextText = trailingContent(extra.context);
  if (contextText.length > 0) {
    messages.push({ role: 'user', content: contextText });
  }
  const segments = layout.segments;
  const callSeqs = new Map<string, number>();
  for (const item of layout.live) {
    if (item.kind === 'tool_call') callSeqs.set(item.callId, item.seq);
  }
  return {
    input: {
      system: layout.system,
      messages,
      tools: extra.preserveToolOrder
        ? [...extra.tools]
        : sortToolsById(extra.tools),
    },
    earlier,
    steps,
    summaryMessages: layout.summaryMessages,
    layout: {
      items: runsOf(layout.live.map(item => item.seq)),
      ...(layout.summarySeq !== undefined && {
        summarySeq: layout.summarySeq,
      }),
      omitted: rangesOf(
        omitted,
        segments.map(segment => segment.firstSeq),
      ),
      earlierOmitted: earlier,
      ...(steps &&
        layout.pinned.length > 0 && {
          stepsNoticeAfterSeq: layout.pinned[0].firstSeq,
        }),
      shortened: rangesOf(
        new Set([...shortened].map(callId => callSeqs.get(callId) ?? 0)),
        [...callSeqs.values()],
      ),
      imagesLeftOut: rangesOf(
        imagesLeftOut,
        segments
          .filter(segment => segment.role === 'user')
          .map(segment => segment.firstSeq),
      ),
      images: extra.images === true,
    },
  };
}
