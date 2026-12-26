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
import { inCausalOrder } from '../inputs';
import type { Item } from '../item';
import {
  latestDirectUserSeq,
  lookupOf,
  replaceImages,
  toSegments,
  type Segment,
} from './messages';
import { SUMMARY_LABEL, SUMMARY_NOTICE } from './notices';
import { systemPromptOf, trailingContent } from './system';
import { estimateTokens, tokensOfMessage } from './tokens';
import { sortToolsById } from './tools';
import { limitImageBytes } from './trim';
import type { ContextBudget, ModelInputExtra, ModelMessage } from './types';

/** The messages, cut by the budget, before they are put in order. */
export type Layout = {
  system: string;
  /** The items the segments are made from. */
  live: Item[];
  /** All the segments, in order. */
  segments: Segment[];
  /** The `seq` of the newest summary, when there is one. */
  summarySeq?: number;
  /** The user messages whose images the byte limit left out, by `seq`. */
  imagesLeftOut: number[];
  /** The message of the newest summary, or none. */
  summaryMessages: ModelMessage[];
  previousSummary?: string;
  /** The `coversUpToSeq` of the newest summary, or 0. */
  coveredUpTo: number;
  /**
   * Tokens of the static system prefix, the trailing context, the tools and
   * the summary message. The trailing context is a fixed cost: the budget
   * never drops it as old history.
   */
  fixedTokens: number;
  /** The segments before the newest user message: a summary may cover them. */
  old: Segment[];
  /**
   * The first message of the run (the newest user message that is not
   * inserted) when it is not in `recent`; it always stays.
   */
  pinned: Segment[];
  /**
   * The steps after `pinned` and before `recent`: they are shortened and left
   * out like `old`, but a summary does not cover them. The messages inserted
   * into the run are among them and always stay.
   */
  mid: Segment[];
  /** The newest steps, and the user messages before and after them. */
  recent: Segment[];
  /**
   * The `seq` of the first item that no summary may cover (0 if none): the
   * smallest `seq` of the segments after `old`, so a summary never covers the
   * first message of the run, the messages inserted after it, or part of a
   * step.
   */
  boundarySeq: number;
};

export function layoutOf(
  items: readonly Item[],
  agent: AgentDefinition,
  extra: ModelInputExtra,
  budget: ContextBudget,
): Layout {
  let newest: Extract<Item, { kind: 'summary' }> | undefined;
  for (const item of items) {
    if (item.kind === 'summary' && (!newest || item.seq > newest.seq)) {
      newest = item;
    }
  }
  const coveredUpTo = newest?.coversUpToSeq ?? 0;
  const live = items.filter(
    item => item.kind !== 'summary' && item.seq > coveredUpTo,
  );
  const segments = toSegments(
    inCausalOrder(live),
    lookupOf(live),
    latestDirectUserSeq(items),
    extra.prompts,
    extra.boundaryNonce,
  );
  if (extra.images !== true) {
    for (const segment of segments) {
      replaceImages(segment, 'not sent: the model cannot read images');
    }
  }

  const system = systemPromptOf(agent, extra.instructions ?? [], extra.prompts);
  const summaryNotice =
    extra.prompts?.summaryNotice === false
      ? SUMMARY_LABEL
      : extra.prompts?.summaryNotice ?? SUMMARY_NOTICE;
  const summaryMessages: ModelMessage[] = newest
    ? [
        {
          role: 'user',
          content: `${summaryNotice}\n${newest.text}`,
        },
      ]
    : [];
  const orderedTools = extra.preserveToolOrder
    ? [...extra.tools]
    : sortToolsById(extra.tools);
  const fixedTokens =
    estimateTokens(system) +
    estimateTokens(trailingContent(extra.context)) +
    estimateTokens(JSON.stringify(orderedTools)) +
    summaryMessages.reduce((sum, m) => sum + tokensOfMessage(m, 0), 0);

  const imagesLeftOut = limitImageBytes(segments, budget);

  // The newest steps stay whole, and so do the user messages right before
  // them: the question the first of them answers.
  const keep = Math.max(1, Math.floor(budget.keepRecentSteps));
  let from = 0;
  let steps = 0;
  for (let i = segments.length - 1; i >= 0; i--) {
    if (segments[i].role === 'assistant' && ++steps === keep) {
      from = i;
      break;
    }
  }
  while (from > 0 && segments[from - 1].role === 'user') from--;

  // The first message of the run stays as the user wrote it: the question of
  // the run. When the steps after it are more than `keep`, it is kept apart.
  // The messages inserted after it stay too, where they are (`mid`).
  let newestUser = -1;
  for (let i = segments.length - 1; i >= 0; i--) {
    if (segments[i].role === 'user' && !segments[i].inserted) {
      newestUser = i;
      break;
    }
  }
  const pinnedApart = newestUser >= 0 && newestUser < from;
  // A summary covers the old part by `seq`. A message inserted while a call
  // ran comes after the answers to that call, which have a greater `seq`, so
  // the newest part starts at the step of the call: a summary never covers a
  // call without its answers. The first message of the run has a greater
  // `seq` than everything before it, so it needs no such care.
  if (!pinnedApart) from = startAfterWhole(segments, from);
  const oldEnd = pinnedApart ? newestUser : from;

  return {
    system,
    live,
    segments,
    ...(newest ? { summarySeq: newest.seq } : {}),
    imagesLeftOut,
    summaryMessages,
    ...(newest ? { previousSummary: newest.text } : {}),
    coveredUpTo,
    fixedTokens,
    old: segments.slice(0, oldEnd),
    pinned: pinnedApart ? [segments[newestUser]] : [],
    mid: pinnedApart ? segments.slice(newestUser + 1, from) : [],
    recent: segments.slice(from),
    boundarySeq: oldEnd < segments.length ? earliestSeq(segments, oldEnd) : 0,
  };
}

/** The smallest `firstSeq` of the segments from `at` on. */
function earliestSeq(segments: Segment[], at: number): number {
  let earliest = Infinity;
  for (let i = at; i < segments.length; i++) {
    earliest = Math.min(earliest, segments[i].firstSeq);
  }
  return earliest;
}

/**
 * The greatest index up to `at` where the segments before it end before the
 * segments from it begin, by `seq`: there a summary can cover the ones before
 * whole and none of the others.
 */
function startAfterWhole(segments: Segment[], at: number): number {
  let start = at;
  while (start > 0 && start < segments.length) {
    const earliest = earliestSeq(segments, start);
    const crossing = segments
      .slice(0, start)
      .findIndex(segment => segment.lastSeq >= earliest);
    if (crossing < 0) break;
    start = crossing;
  }
  return start;
}
