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

import { replaceImages, runStartOf, type Segment } from './segments';
import { estimateTokens, tokensOfMessage, tokensPerImageOf } from './tokens';
import { oneLine } from './toolResults';
import type { ContextBudget } from './types';

/** A copy of `segments` that the functions below can change. */
export function copySegments(segments: readonly Segment[]): Segment[] {
  return segments.map(segment => ({
    ...segment,
    messages: [...segment.messages],
    ...(segment.page ? { page: { ...segment.page } } : {}),
  }));
}

/**
 * Replaces the outputs of the tool calls in `segments` by one line, oldest
 * first, until `total` is within `limit`. Changes the segments, adds the id of
 * each call it shortens to `shortened`, and returns the new total.
 */
export function shortenOutputs(
  segments: Segment[],
  total: number,
  limit: number,
  shortened?: Set<string>,
): number {
  let size = total;
  for (const segment of segments) {
    for (let i = 0; i < segment.messages.length; i++) {
      if (size <= limit) return size;
      const message = segment.messages[i];
      if (message.role !== 'tool') continue;
      const line = oneLine(message.content);
      if (estimateTokens(line) >= estimateTokens(message.content)) {
        continue;
      }
      size -= estimateTokens(message.content) - estimateTokens(line);
      segment.messages[i] = { ...message, content: line };
      shortened?.add(message.callId);
    }
  }
  return size;
}

export function tokensOfSegment(segment: Segment, perImage: number): number {
  return segment.messages.reduce(
    (sum, m) => sum + tokensOfMessage(m, perImage),
    0,
  );
}

export function sumTokens(segments: Segment[], perImage: number): number {
  return segments.reduce((sum, s) => sum + tokensOfSegment(s, perImage), 0);
}

/**
 * The messages whose images may be left out, oldest first: the user messages
 * of `old`. The messages between the first message of the run and the newest
 * steps (`mid`) are all inserted into the run, so they stay.
 */
function leavable(old: Segment[]): Segment[] {
  return old.filter(segment => segment.role === 'user' && segment.attachments);
}

function bytesOf(segment: Segment): number {
  return (segment.attachments ?? []).reduce((sum, ref) => sum + ref.size, 0);
}

/**
 * Leaves out the images of the user messages before the first message of the
 * run (older runs, with the messages inserted into them), oldest first, while
 * the image bytes of the whole input are over `maxImageBytesPerInput`
 * (IN-06). It does not depend on which messages are among the newest steps:
 * the limit is on bytes, whatever the budget of tokens says. The images of the
 * messages of the run count but are not left out. Changes the segments and
 * returns the `seq` of each message whose images it left out.
 */
export function limitImageBytes(
  segments: Segment[],
  budget: ContextBudget,
): number[] {
  const leftOut: number[] = [];
  const limit = budget.maxImageBytesPerInput;
  if (limit === undefined) return leftOut;
  const runStart = runStartOf(segments);
  let bytes = segments.reduce((sum, segment) => sum + bytesOf(segment), 0);
  for (const segment of segments.slice(0, Math.max(runStart, 0))) {
    if (bytes <= limit) return leftOut;
    if (segment.role !== 'user' || !segment.attachments) continue;
    bytes -= bytesOf(segment);
    replaceImages(segment, 'left out');
    leftOut.push(segment.firstSeq);
  }
  return leftOut;
}

/**
 * Leaves out the images of the older messages, oldest first, until `total` is
 * within the token budget. Changes the segments, adds the `seq` of each
 * message whose images it leaves out to `leftOut`, and returns the new total.
 */
export function leaveOutImages(
  old: Segment[],
  total: number,
  budget: ContextBudget,
  leftOut?: Set<number>,
): number {
  const perImage = tokensPerImageOf(budget);
  let size = total;
  for (const segment of leavable(old)) {
    if (size <= budget.tokenBudget) return size;
    const before = tokensOfSegment(segment, perImage);
    replaceImages(segment, 'left out');
    leftOut?.add(segment.firstSeq);
    size -= before - tokensOfSegment(segment, perImage);
  }
  return size;
}
