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
import { deletePointer, readPointer, writePointer } from './pointer';

export type TaskEnvelope = {
  requestedBy: string;
  approvedBy: string;
  requestedAt: string;
  approvedAt: string;
  correlationId: string;
  policy: 'allow' | 'approval';
};

/**
 * Fields the chat writes from the authenticated principal. A value the model
 * supplies under one of these names next to the envelope slot is discarded.
 */
export const ENVELOPE_KEYS = [
  'requestedBy',
  'approvedBy',
  'requestedAt',
  'approvedAt',
  'correlationId',
  'policy',
] as const;

/**
 * Removes whatever the model wrote at the envelope slot, and the envelope
 * field names next to it (in the object that holds the slot). The chat writes
 * the envelope from the signed-in user and the approval, so a value from the
 * model does not stay. Fields deeper in the input are left as they are: a
 * workflow may have its own `policy` or `correlationId` field there.
 */
export function stripEnvelopeKeys(
  value: JsonObject,
  envelopeKey: string,
): JsonObject {
  let out = deletePointer(value, envelopeKey) as JsonObject;
  const parent = envelopeKey.slice(0, envelopeKey.lastIndexOf('/'));
  for (const key of ENVELOPE_KEYS) {
    out = deletePointer(out, `${parent}/${key}`) as JsonObject;
  }
  return out;
}

/** Removes the configured grant slot so a model cannot supply one. */
export function stripGrantKey(
  value: JsonObject,
  grantKey: string | undefined,
): JsonObject {
  if (!grantKey) return value;
  return deletePointer(value, grantKey) as JsonObject;
}

/**
 * Makes room for the envelope and the grant when the start action takes an
 * argument list (the Temporal `args` field). An object is the only argument,
 * so the slots go inside it. An array is the argument list, any other value
 * is the only argument and no value is no argument; for those the chat
 * appends one object as the last argument and the slots go inside that
 * object. `rebase` gives the pointer to use for a slot after the move.
 */
export function prepareArgumentList(
  input: JsonObject,
  argumentsPointer: string | undefined,
  slots: readonly string[],
): { input: JsonObject; rebase: (pointer: string) => string } {
  const same = { input, rebase: (pointer: string) => pointer };
  if (!argumentsPointer) return same;
  const prefix = `${argumentsPointer}/`;
  if (!slots.some(slot => slot.startsWith(prefix))) return same;
  const current = readPointer(input, argumentsPointer);
  if (
    typeof current === 'object' &&
    current !== null &&
    !Array.isArray(current)
  ) {
    return same;
  }
  let list: unknown[];
  if (Array.isArray(current)) list = [...current];
  else if (current === undefined) list = [];
  else list = [current];
  list.push({});
  const written = writePointer(input, argumentsPointer, list);
  if (!written.ok) return same;
  const index = list.length - 1;
  return {
    input: written.value as JsonObject,
    rebase: pointer =>
      pointer.startsWith(prefix)
        ? `${argumentsPointer}/${index}/${pointer.slice(prefix.length)}`
        : pointer,
  };
}
