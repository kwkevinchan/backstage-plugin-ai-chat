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

import type { JsonObject } from '@kwkevinchan/ai-chat-harness';
import type { AsyncTaskSourceConfig } from '../../config/asyncTaskSource';
import { readPointer, writePointer } from '../../domain/jsonPointer';
import {
  prepareArgumentList,
  stripEnvelopeKeys,
  stripGrantKey,
  stripTicketKey,
  ticketKeyOf,
  type TaskEnvelope,
} from './envelope';

/** Where the chat writes its own fields in the start input of a source. */
type ChatFieldSlots = Pick<
  AsyncTaskSourceConfig,
  'envelopeKey' | 'grantKey' | 'argumentsPointer'
>;

/** `input` without the envelope, the grant and the ticket, which only the chat writes. */
export function withoutChatFields(
  source: ChatFieldSlots,
  input: JsonObject,
): JsonObject {
  const { envelopeKey, grantKey, argumentsPointer } = source;
  const withoutEnvelope = stripEnvelopeKeys(
    input,
    envelopeKey,
    argumentsPointer,
  );
  const withoutGrant = stripGrantKey(
    withoutEnvelope,
    grantKey,
    argumentsPointer,
  );
  return stripTicketKey(
    withoutGrant,
    ticketKeyOf(envelopeKey),
    argumentsPointer,
  );
}

/** The task id the start input names, or `undefined` when it has none. */
export function taskIdOf(
  input: JsonObject,
  source: Pick<AsyncTaskSourceConfig, 'humanIdentity'>,
): string | undefined {
  const taskId = readPointer(input, source.humanIdentity.taskIdPath ?? '');
  if (typeof taskId !== 'string') return undefined;
  return taskId.trim() || undefined;
}

/** `input` with the grant, the ticket and the envelope in their slots. */
export function writeChatFields(
  input: JsonObject,
  source: ChatFieldSlots,
  fields: { envelope: TaskEnvelope; grant?: string; ticket?: string },
): { ok: true; input: JsonObject } | { ok: false; message: string } {
  const ticketPointer = ticketKeyOf(source.envelopeKey);
  // The ticket slot is included so an argument list gains one trailing object
  // that can hold the envelope, the grant and the ticket together.
  const slots = prepareArgumentList(input, source.argumentsPointer, [
    source.envelopeKey,
    ...(source.grantKey ? [source.grantKey] : []),
    ticketPointer,
  ]);
  let out = slots.input;
  if (fields.grant) {
    const withGrant = writePointer(
      out,
      slots.rebase(source.grantKey ?? ''),
      fields.grant,
    );
    if (!withGrant.ok) return { ok: false, message: withGrant.message };
    out = withGrant.value as JsonObject;
  }
  if (fields.ticket) {
    const withTicket = writePointer(
      out,
      slots.rebase(ticketPointer),
      fields.ticket,
    );
    if (!withTicket.ok) {
      return { ok: false, message: withTicket.message };
    }
    out = withTicket.value as JsonObject;
  }
  const withEnvelope = writePointer(
    out,
    slots.rebase(source.envelopeKey),
    fields.envelope,
  );
  if (!withEnvelope.ok) {
    return { ok: false, message: withEnvelope.message };
  }
  return { ok: true, input: withEnvelope.value as JsonObject };
}
