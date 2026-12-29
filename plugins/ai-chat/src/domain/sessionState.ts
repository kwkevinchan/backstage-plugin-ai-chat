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
  modelEndReasonMessage,
  type ChatAttachment,
  type ChatInsertState,
  type ChatItem,
  type ChatMessageReference,
  type ChatPageContext,
  type ChatRunStatus,
  type ChatSessionDetail,
  type ModelEndReasonMessageKey,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { referenceInputOf } from './references';
import type { OutgoingMessage } from './types';
import type { UiText } from './uiText';

// What the stored items say about a session besides its messages: the inserted
// messages, how the last run ended, what can be sent again, and the decisions.

/** A message of the user that was inserted into a run that went on. */
export type InsertedItem = ChatItem & { kind: 'user_message' };

export function isInserted(item: ChatItem): boolean {
  return item.kind === 'user_message' && item.delivery === 'inserted';
}

/**
 * Whether the model read each inserted message, by `seq`. The backend says so
 * in `insertState`; for an item without it, an output of the log that has
 * read it (`readUpToSeq`) decides, and a message nobody read is `pending`
 * while its run goes on and `unread` after.
 */
export function insertStatesOf(
  items: readonly ChatItem[],
  run: ChatSessionDetail['run'],
): Map<number, ChatInsertState> {
  const states = new Map<number, ChatInsertState>();
  for (const item of items) {
    if (!isInserted(item) || item.kind !== 'user_message') continue;
    if (item.insertState) {
      states.set(item.seq, item.insertState);
      continue;
    }
    const read = items.some(
      other =>
        (other.kind === 'agent_message' || other.kind === 'tool_call') &&
        other.readUpToSeq !== undefined &&
        other.readUpToSeq >= item.seq,
    );
    const goes = run !== undefined && run.id === item.runId;
    let state: ChatInsertState = 'unread';
    if (read) state = 'read';
    else if (goes) state = 'pending';
    states.set(item.seq, state);
  }
  return states;
}

/** The inserted messages that wait for the model to read them. */
export function pendingInserts(
  detail: Pick<ChatSessionDetail, 'items' | 'run'>,
): {
  seq: number;
  text: string;
  attachments?: ChatAttachment[];
  page?: ChatPageContext;
  references?: ChatMessageReference[];
}[] {
  const states = insertStatesOf(detail.items, detail.run);
  return detail.items
    .filter(item => isInserted(item) && states.get(item.seq) === 'pending')
    .map(item => {
      const inserted = item as InsertedItem;
      return {
        seq: item.seq,
        text: inserted.text,
        ...(inserted.attachments &&
          inserted.attachments.length > 0 && {
            attachments: inserted.attachments,
          }),
        ...(inserted.page && { page: inserted.page }),
        ...(inserted.references &&
          inserted.references.length > 0 && {
            references: inserted.references,
          }),
      };
    });
}

/**
 * All `runId`s belonging to the last user question (the original non-inserted
 * `user_message` and any consecutive Retry runs of that same question).
 */
export function lastTurnRunIdsOf(items: readonly ChatItem[]): Set<string> {
  const ids = new Set<string>();
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.runId) ids.add(item.runId);
    if (
      item.kind === 'user_message' &&
      !isInserted(item) &&
      item.retry === undefined
    ) {
      break;
    }
  }
  return ids;
}

/**
 * The run id that can be retried, if any: no active run, not a shared view,
 * and both the last conversational item and the last non-inserted
 * `user_message` belong to that same `runId`.
 */
function lastRetryableRunId(
  detail: Pick<ChatSessionDetail, 'items' | 'run' | 'shared'>,
): string | undefined {
  if (detail.run || detail.shared) return undefined;
  let lastConvRunId: string | undefined;
  let lastConvFound = false;
  let lastDirectRunId: string | undefined;
  let lastDirectFound = false;
  for (let i = detail.items.length - 1; i >= 0; i -= 1) {
    const item = detail.items[i];
    if (
      !lastConvFound &&
      (item.kind === 'user_message' ||
        item.kind === 'agent_message' ||
        item.kind === 'tool_call' ||
        item.kind === 'tool_result')
    ) {
      lastConvFound = true;
      lastConvRunId = item.runId;
    }
    if (!lastDirectFound && item.kind === 'user_message' && !isInserted(item)) {
      lastDirectFound = true;
      lastDirectRunId = item.runId;
    }
    if (lastConvFound && lastDirectFound) break;
  }
  if (!lastConvRunId || lastConvRunId !== lastDirectRunId) return undefined;
  return lastConvRunId;
}

/** Notice shown at the bottom of the conversation when the last run failed or was truncated. */
export interface RunEndNotice {
  text: UiText;
  kind: 'failed' | 'truncated';
}

/** The notice of a run that stopped without an answer and without a reason. */
export const RUN_STOPPED_TEXT: UiText = { say: t => t('runEnd.stopped') };

const MODEL_END_TEXT: Record<ModelEndReasonMessageKey, UiText> = {
  model_unreachable: { say: t => t('runEnd.modelUnreachable') },
  model_timeout: { say: t => t('runEnd.modelTimeout') },
  model_rate_limited: { say: t => t('runEnd.modelRateLimited') },
  model_server_error: { say: t => t('runEnd.modelServerError') },
  model_rejected: { say: t => t('runEnd.modelRejected') },
  model_invalid_response: { say: t => t('runEnd.modelInvalidResponse') },
  model_interrupted: { say: t => t('runEnd.modelInterrupted') },
  model_output_limit: { say: t => t('runEnd.modelOutputLimit') },
  model_content_filter: { say: t => t('runEnd.modelContentFilter') },
  model_empty: { say: t => t('runEnd.modelEmpty') },
  output_limit: { say: t => t('runEnd.outputLimit') },
  content_filter: { say: t => t('runEnd.contentFilter') },
};

/** The sentence for the reason of the model, or none for another reason. */
function modelEndText(endReason: string): UiText | undefined {
  const text = modelEndReasonMessage(endReason);
  // A newer ai-chat-common may know a reason that has no translation here.
  return (
    text && (MODEL_END_TEXT[endReason as ModelEndReasonMessageKey] ?? text)
  );
}

/** The notice for the reason that a run ended with, when the user needs one. */
function noticeOfReason(
  status: ChatRunStatus,
  endReason: string | undefined,
): RunEndNotice | undefined {
  const text = endReason ? modelEndText(endReason) : undefined;
  if (text === undefined) return undefined;
  return { text, kind: status === 'completed' ? 'truncated' : 'failed' };
}

/** The notice for a run whose end the stream told, or `undefined` for a normal end. */
export function runEndNoticeOfStream(
  status: ChatRunStatus,
  endReason: string | undefined,
): RunEndNotice | undefined {
  const notice = noticeOfReason(status, endReason);
  if (notice || status === 'completed') return notice;
  return { text: RUN_STOPPED_TEXT, kind: 'failed' };
}

/**
 * What a share recipient reads when the run they follow failed. They get no
 * notice with Retry, only this error.
 */
export function sharedRunErrorText(endReason: string | undefined): UiText {
  return (
    (endReason ? modelEndText(endReason) : undefined) ?? {
      say: t => t('runEnd.stoppedShared'),
    }
  );
}

/**
 * The single notice to show at the bottom of the conversation for the last
 * run's outcome (failure or truncation), or `undefined` when the last run
 * ended normally, a run is active, or the viewer is a share recipient.
 */
function runEndNoticeOf(
  detail: Pick<ChatSessionDetail, 'items' | 'run' | 'runs' | 'shared'>,
): RunEndNotice | undefined {
  if (detail.run || detail.shared) return undefined;
  const lastRunId = [...detail.items].reverse().find(item => item.runId)?.runId;
  const lastRun = lastRunId
    ? detail.runs?.find(r => r.id === lastRunId)
    : undefined;
  const notice = lastRun && noticeOfReason(lastRun.status, lastRun.endReason);
  if (notice) return notice;
  return lastRunInterrupted(detail)
    ? { text: RUN_STOPPED_TEXT, kind: 'failed' }
    : undefined;
}

/**
 * Whether the last run of the session stopped before it gave an answer: no
 * run is active, and the log does not end with a message of the agent. The run
 * expired, was cancelled or failed; the user can send the message again.
 * Inserted messages do not count: a run that ended with its answer and has an
 * unread inserted message after it is not interrupted, and sending its first
 * message again would ask the answered question once more.
 */
export function lastRunInterrupted(
  detail: Pick<ChatSessionDetail, 'items' | 'run'>,
): boolean {
  if (detail.run) return false;
  for (let i = detail.items.length - 1; i >= 0; i--) {
    const item = detail.items[i];
    switch (item.kind) {
      case 'agent_message':
        return false;
      case 'user_message':
        if (isInserted(item)) break;
        return true;
      case 'tool_call':
      case 'approval':
      case 'tool_started':
      case 'tool_result':
        return true;
      default:
        break;
    }
  }
  return false;
}

/** How the last run of a stored session ended, and what the user can do about it. */
export function runEndStateOf(detail: ChatSessionDetail) {
  return {
    interrupted: lastRunInterrupted(detail),
    runEndNotice: runEndNoticeOf(detail),
    /** The run that Retry repeats. */
    retryRunId: lastRetryableRunId(detail),
  };
}

/**
 * The first message of the last run, to send it again: the last message of
 * the user that was not inserted into a run, text, images and references.
 */
export function lastUserDraft(
  items: readonly ChatItem[],
): OutgoingMessage | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item.kind === 'user_message' && !isInserted(item)) {
      return {
        text: item.text,
        ...(item.attachments &&
          item.attachments.length > 0 && { attachments: item.attachments }),
        ...(item.references &&
          item.references.length > 0 && {
            references: item.references.map(referenceInputOf),
          }),
      };
    }
  }
  return undefined;
}

/**
 * The message to send again after the authorization for `targetId`: the
 * message of the user before the last `ai-chat.auth-required` result of that
 * target, with the page it had. `undefined` when the remote agent has a task to
 * carry on, or when the log has no such result or message.
 */
export function draftBeforeAuth(
  items: readonly ChatItem[],
  targetId: string,
): OutgoingMessage | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item.kind !== 'tool_result') continue;
    const output = item.output as
      | { kind?: unknown; targetId?: unknown; externalTaskId?: unknown }
      | null
      | undefined;
    if (
      output?.kind !== 'ai-chat.auth-required' ||
      output.targetId !== targetId
    ) {
      continue;
    }
    if (output.externalTaskId) return undefined;
    const before = items.slice(0, i);
    const draft = lastUserDraft(before);
    const sent = [...before]
      .reverse()
      .find(other => other.kind === 'user_message' && !isInserted(other));
    return sent?.kind === 'user_message' && draft
      ? { ...draft, page: sent.page ?? null }
      : undefined;
  }
  return undefined;
}

/** Who decided a call, and when. */
export type DecisionInfo = { by: string; at: string };

/** The decisions of the log by call id, as the `approval` items say. */
export function decisionsOf(
  items: readonly ChatItem[],
): Record<string, DecisionInfo> {
  const decisions: Record<string, DecisionInfo> = {};
  for (const item of items) {
    if (item.kind === 'approval') {
      decisions[item.callId] = { by: item.decidedBy, at: item.createdAt };
    }
  }
  return decisions;
}
