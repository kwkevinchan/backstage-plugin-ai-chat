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
import { deletePointer } from './pointer';

/**
 * Fields the chat writes from the authenticated principal. A value the model
 * supplies under one of these names is discarded, at any depth.
 */
export const ENVELOPE_KEYS = [
  'requestedBy',
  'approvedBy',
  'requestedAt',
  'approvedAt',
  'correlationId',
  'policy',
] as const;

export type TaskEnvelope = {
  requestedBy: string;
  approvedBy: string;
  requestedAt: string;
  approvedAt: string;
  correlationId: string;
  policy: 'allow' | 'approval';
};

/** A deep copy with the envelope keys removed. The model's values do not stay. */
export function stripEnvelopeKeys(value: JsonObject): JsonObject {
  return strip(value, 0) as JsonObject;
}

/** Removes the configured grant slot so a model cannot supply one. */
export function stripGrantKey(
  value: JsonObject,
  grantKey: string | undefined,
): JsonObject {
  if (!grantKey) return value;
  return deletePointer(value, grantKey) as JsonObject;
}

function strip(value: unknown, depth: number): unknown {
  if (depth > 12) return value;
  if (Array.isArray(value)) return value.map(item => strip(item, depth + 1));
  if (typeof value !== 'object' || value === null) return value;
  const copy: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if ((ENVELOPE_KEYS as readonly string[]).includes(key)) continue;
    copy[key] = strip(child, depth + 1);
  }
  return copy;
}
