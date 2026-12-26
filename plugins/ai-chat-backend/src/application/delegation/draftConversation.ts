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

import { withoutRetried } from '@kwkevinchan/ai-chat-harness';
import type { DraftConversation } from '../../domain';
import type { DraftItemReader } from './options';

/** The most conversation text, in characters, that a draft may use. */
const MAX_DRAFT_CONVERSATION_CHARS = 8000;

/** The latest message of the user, unless a fork copied it into the session. */
export async function readLatestUserMessage(
  items: DraftItemReader,
  sessionId: string,
  afterSeq: number,
): Promise<{ seq: number; text: string } | undefined> {
  const latest = await items.latestUserMessage(sessionId);
  const trimmed = latest?.text.trim();
  return latest && trimmed && latest.seq > afterSeq
    ? { seq: latest.seq, text: trimmed }
    : undefined;
}

/**
 * The text of the recent messages, except the latest one of the user, newest
 * first until the limit is reached. The report of a delegation is a message
 * of the assistant, so it is included. Tool calls and results, reasoning,
 * attachments, references, and pages are other items or other fields.
 */
export async function readConversation(
  items: DraftItemReader,
  sessionId: string,
  afterSeq: number,
  latestUserSeq: number,
): Promise<DraftConversation> {
  const all = await items.read(sessionId);
  const latestItem = all.find(item => item.seq === latestUserSeq);
  const visible = withoutRetried(all);
  let excludeSeq = latestUserSeq;
  if (latestItem?.kind === 'user_message' && latestItem.retry !== undefined) {
    for (let i = visible.length - 1; i >= 0; i -= 1) {
      const candidate = visible[i];
      if (
        candidate.kind === 'user_message' &&
        candidate.delivery !== 'inserted'
      ) {
        excludeSeq = candidate.seq;
        break;
      }
    }
  }
  const messages: DraftConversation['messages'] = [];
  let left = MAX_DRAFT_CONVERSATION_CHARS;
  for (const item of [...visible].reverse()) {
    if (item.seq <= afterSeq) break;
    if (item.kind !== 'user_message' && item.kind !== 'agent_message') continue;
    const text = item.text.trim();
    if (!text || item.seq === excludeSeq) continue;
    const from = item.kind === 'user_message' ? 'user' : 'assistant';
    if (text.length > left) {
      // One long message can hold the whole agreement: keep its start.
      if (left > 0) messages.push({ from, text: text.slice(0, left) });
      return { messages: messages.reverse(), truncated: true };
    }
    messages.push({ from, text });
    left -= text.length;
  }
  return { messages: messages.reverse(), truncated: false };
}
