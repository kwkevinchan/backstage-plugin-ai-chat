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
import {
  deletePointer,
  exceedsJsonDepth,
  readPointer,
  writePointer,
} from '../../domain/jsonPointer';

/** Maximum allowed JSON object/array nesting depth for async task dispatch arguments. */
export const MAX_TASK_INPUT_DEPTH = 64;

/** Returns true when `value` exceeds the allowed nesting depth for async task inputs. */
export function hasExcessiveNesting(
  value: unknown,
  maxDepth: number = MAX_TASK_INPUT_DEPTH,
): boolean {
  return exceedsJsonDepth(value, maxDepth);
}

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

function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function tryParseJsonObject(value: unknown): JsonObject | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return isPlainObject(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function tryParseJsonArray(value: unknown): unknown[] | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function parentPointerOf(pointer: string | undefined): string | undefined {
  if (!pointer) return undefined;
  const slash = pointer.lastIndexOf('/');
  return slash > 0 ? pointer.slice(0, slash) : undefined;
}

function normalizeArgumentContainer(
  input: JsonObject,
  pointer: string,
  allowArray: boolean,
): JsonObject {
  const current = readPointer(input, pointer);
  const parsedObject = tryParseJsonObject(current);
  if (parsedObject) {
    const written = writePointer(input, pointer, parsedObject);
    return written.ok ? (written.value as JsonObject) : input;
  }
  if (!allowArray) return input;
  const parsedArray = tryParseJsonArray(current);
  if (!parsedArray) return input;
  const written = writePointer(input, pointer, parsedArray);
  return written.ok ? (written.value as JsonObject) : input;
}

/**
 * Normalizes model-stringified JSON object/array arguments at the configured
 * argument or envelope/grant container pointers so envelope/grant stripping
 * and slot injection always operate on structured objects rather than opaque
 * JSON strings.
 */
export function normalizeTaskArguments(
  input: JsonObject,
  options: {
    argumentsPointer?: string;
    envelopeKey: string;
    grantKey?: string;
  },
): JsonObject {
  if (hasExcessiveNesting(input)) return input;
  let out = input;
  if (options.argumentsPointer) {
    out = normalizeArgumentContainer(out, options.argumentsPointer, true);
  }
  const envelopeParent = parentPointerOf(options.envelopeKey);
  if (envelopeParent && envelopeParent !== options.argumentsPointer) {
    out = normalizeArgumentContainer(out, envelopeParent, false);
  }
  const grantParent = parentPointerOf(options.grantKey);
  if (
    grantParent &&
    grantParent !== options.argumentsPointer &&
    grantParent !== envelopeParent
  ) {
    out = normalizeArgumentContainer(out, grantParent, false);
  }
  return out;
}

/**
 * Removes whatever the model wrote at the envelope slot, and the envelope
 * field names next to it (in the object that holds the slot). When the
 * configured `argumentsPointer` holds an array, each object element is
 * stripped consistently so the model cannot smuggle forged envelope fields
 * inside array items. Fields deeper in the input are left as they are: a
 * workflow may have its own `policy` or `correlationId` field there.
 */
export function stripEnvelopeKeys(
  value: JsonObject,
  envelopeKey: string,
  argumentsPointer?: string,
): JsonObject {
  let out = deletePointer(value, envelopeKey) as JsonObject;
  const parent = envelopeKey.slice(0, envelopeKey.lastIndexOf('/'));
  for (const key of ENVELOPE_KEYS) {
    out = deletePointer(out, `${parent}/${key}`) as JsonObject;
  }
  if (argumentsPointer && envelopeKey.startsWith(`${argumentsPointer}/`)) {
    const current = readPointer(out, argumentsPointer);
    if (Array.isArray(current)) {
      const relativeKey = envelopeKey.slice(argumentsPointer.length);
      let changed = false;
      const cleaned = current.map(item => {
        if (!isPlainObject(item)) return item;
        const stripped = stripEnvelopeKeys(item, relativeKey);
        if (stripped !== item) changed = true;
        return stripped;
      });
      if (changed) {
        const written = writePointer(out, argumentsPointer, cleaned);
        if (written.ok) out = written.value as JsonObject;
      }
    }
  }
  return out;
}

/**
 * The ticket slot next to the envelope. `/args/aiChat` becomes
 * `/args/aiChatTicket`, and `/aiChat` becomes `/aiChatTicket`.
 */
export function ticketKeyOf(envelopeKey: string): string {
  const slash = envelopeKey.lastIndexOf('/');
  const parent = slash > 0 ? envelopeKey.slice(0, slash) : '';
  return `${parent}/aiChatTicket`;
}

/**
 * Removes a model-supplied ticket the same way the grant slot is removed,
 * including inside object elements of an array at `argumentsPointer`.
 */
export function stripTicketKey(
  value: JsonObject,
  ticketKey: string,
  argumentsPointer?: string,
): JsonObject {
  return stripGrantKey(value, ticketKey, argumentsPointer);
}

/**
 * Removes the configured grant slot so a model cannot supply one, including
 * from object elements inside an array at `argumentsPointer`.
 */
export function stripGrantKey(
  value: JsonObject,
  grantKey: string | undefined,
  argumentsPointer?: string,
): JsonObject {
  if (!grantKey) return value;
  let out = deletePointer(value, grantKey) as JsonObject;
  if (argumentsPointer && grantKey.startsWith(`${argumentsPointer}/`)) {
    const current = readPointer(out, argumentsPointer);
    if (Array.isArray(current)) {
      const relativeKey = grantKey.slice(argumentsPointer.length);
      let changed = false;
      const cleaned = current.map(item => {
        if (!isPlainObject(item)) return item;
        const stripped = deletePointer(item, relativeKey) as JsonObject;
        if (stripped !== item) changed = true;
        return stripped;
      });
      if (changed) {
        const written = writePointer(out, argumentsPointer, cleaned);
        if (written.ok) out = written.value as JsonObject;
      }
    }
  }
  return out;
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
  if (isPlainObject(current)) {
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
