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

import { inCausalOrder } from '../inputs';
import type { Item } from '../item';
import { EARLIER_OMITTED, STEPS_OMITTED } from './notices';
import { ensureLeadingPage, offersReadCurrentPage } from './pageContext';
import { inRanges } from './ranges';
import { latestDirectUserSeq, replaceImages, toSegments } from './segments';
import { joinParts, summaryMessage, trailingContent } from './system';
import { oneLine } from './toolResults';
import type {
  ModelInput,
  ModelInputRecord,
  ModelMessage,
  PromptOverrides,
} from './types';

/**
 * The model input that `record` was made for, from the log (D-34): the items
 * of `record.layout.items`, made into messages as `modelInputOf`
 * does, with the decisions of the layout applied instead of the budget. The
 * log of the session may have more items; only those of the layout count.
 *
 * @public
 */
export function modelInputOfRecord(
  items: readonly Item[],
  record: ModelInputRecord,
  prompts?: PromptOverrides,
): ModelInput {
  const { layout } = record;
  const live = items.filter(
    item => item.kind !== 'summary' && inRanges(layout.items, item.seq),
  );
  const segments = toSegments(
    inCausalOrder(live),
    latestDirectUserSeq(live),
    prompts,
    record.boundaryNonce,
    offersReadCurrentPage(record.tools),
  );
  const callSeqs = new Map<string, number>();
  for (const item of live) {
    if (item.kind === 'tool_call') callSeqs.set(item.callId, item.seq);
  }
  const messages: ModelMessage[] = [];
  if (record.prefixProvided !== undefined && record.prefixProvided.length > 0) {
    messages.push({ role: 'user', content: record.prefixProvided });
  }
  const summary = items.find(
    item => item.kind === 'summary' && item.seq === layout.summarySeq,
  );
  if (summary?.kind === 'summary') {
    messages.push(summaryMessage(summary.text, prompts));
  }
  if (layout.earlierOmitted && layout.summarySeq === undefined) {
    messages.push({ role: 'user', content: EARLIER_OMITTED });
  }
  const kept = segments.filter(
    segment => !inRanges(layout.omitted, segment.firstSeq),
  );
  ensureLeadingPage(kept);
  for (const segment of kept) {
    if (!layout.images) {
      replaceImages(segment, 'not sent: the model cannot read images');
    } else if (
      segment.role === 'user' &&
      inRanges(layout.imagesLeftOut, segment.firstSeq)
    ) {
      replaceImages(segment, 'left out');
    }
    for (const message of segment.messages) {
      const callSeq =
        message.role === 'tool' ? callSeqs.get(message.callId) : undefined;
      messages.push(
        message.role === 'tool' &&
          callSeq !== undefined &&
          inRanges(layout.shortened, callSeq)
          ? { ...message, content: oneLine(message.content) }
          : message,
      );
    }
    if (segment.firstSeq === layout.stepsNoticeAfterSeq) {
      messages.push({ role: 'user', content: STEPS_OMITTED });
    }
  }
  const staticCount = Math.max(
    0,
    Math.min(
      layout.staticInstructions ?? record.instructions.length,
      record.instructions.length,
    ),
  );
  const contextText = trailingContent([
    ...record.instructions.slice(staticCount),
    ...(record.provided !== undefined ? [record.provided] : []),
  ]);
  if (contextText.length > 0) {
    messages.push({ role: 'user', content: contextText });
  }
  return {
    system: joinParts([
      record.system,
      ...record.instructions.slice(0, staticCount),
    ]),
    messages,
    tools: [...record.tools],
  };
}
