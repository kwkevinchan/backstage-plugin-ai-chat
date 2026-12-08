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

import type {
  ExpiredSessionCursor,
  SessionListCursor,
} from '../../application/ports';

/** The longest cursor a request may carry; a real one is under 150 characters. */
export const MAX_CURSOR_LENGTH = 512;

function encode(parts: readonly (string | number)[]): string {
  return Buffer.from(JSON.stringify(parts), 'utf8').toString('base64url');
}

function decode(cursor: string): unknown {
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    return undefined;
  }
}

const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max;

/**
 * The cursor of a list of sessions as the client sees it: opaque text. The
 * client sends it back as it got it; its form may change.
 */
export function encodeSessionCursor(cursor: SessionListCursor): string {
  return encode([cursor.pinned ? 1 : 0, cursor.updatedAt, cursor.id]);
}

/** `undefined` when the text is not a cursor of this list. */
export function decodeSessionCursor(
  cursor: string,
): SessionListCursor | undefined {
  const parts = decode(cursor);
  if (!Array.isArray(parts) || parts.length !== 3) return undefined;
  const [pinned, updatedAt, id] = parts;
  if ((pinned !== 0 && pinned !== 1) || !isText(updatedAt, 32)) {
    return undefined;
  }
  if (!isText(id, 64)) return undefined;
  return { pinned: pinned === 1, updatedAt, id };
}

/** The cursor of the list of expired sessions; see {@link encodeSessionCursor}. */
export function encodeExpiredSessionCursor(
  cursor: ExpiredSessionCursor,
): string {
  return encode([cursor.expiredAt, cursor.sessionId]);
}

/** `undefined` when the text is not a cursor of this list. */
export function decodeExpiredSessionCursor(
  cursor: string,
): ExpiredSessionCursor | undefined {
  const parts = decode(cursor);
  if (!Array.isArray(parts) || parts.length !== 2) return undefined;
  const [expiredAt, sessionId] = parts;
  if (!isText(expiredAt, 32) || !isText(sessionId, 64)) return undefined;
  return { expiredAt, sessionId };
}
