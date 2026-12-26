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
  decodeExpiredSessionCursor,
  decodeSessionCursor,
  encodeExpiredSessionCursor,
  encodeSessionCursor,
} from './listCursor';
import { expiredListQuery } from './schemas/expiredSessions';
import { listQuery } from './schemas/sessions';

describe('the cursor of a list', () => {
  const sessionCursor = {
    pinned: true,
    updatedAt: '2026-04-01T00:00:00.000Z',
    id: 'session-1',
  };
  const expiredCursor = {
    expiredAt: '2026-04-01T00:00:00.000Z',
    sessionId: 'session-1',
  };

  it('is opaque text that reads back to the same key, and is safe in a URL', () => {
    const text = encodeSessionCursor(sessionCursor);
    expect(text).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeSessionCursor(text)).toEqual(sessionCursor);
    expect(
      decodeSessionCursor(
        encodeSessionCursor({ ...sessionCursor, pinned: false }),
      ),
    ).toEqual({ ...sessionCursor, pinned: false });
    const expired = encodeExpiredSessionCursor(expiredCursor);
    expect(expired).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeExpiredSessionCursor(expired)).toEqual(expiredCursor);
  });

  it('is refused when it is not a cursor of this list', () => {
    const own = encodeSessionCursor(sessionCursor);
    const expired = encodeExpiredSessionCursor(expiredCursor);
    // A cursor of the other list.
    expect(decodeSessionCursor(expired)).toBeUndefined();
    expect(decodeExpiredSessionCursor(own)).toBeUndefined();
    for (const text of [
      '',
      'not a cursor',
      '!!!',
      Buffer.from('{"a":1}').toString('base64url'),
      Buffer.from('[2,"t","i"]').toString('base64url'),
      Buffer.from('[1,"","i"]').toString('base64url'),
      Buffer.from(`[1,"t","${'i'.repeat(65)}"]`).toString('base64url'),
      Buffer.from('[1,5,"i"]').toString('base64url'),
    ]) {
      expect(decodeSessionCursor(text)).toBeUndefined();
    }
  });

  it('is read from the query of both lists, and a bad one is a 400', () => {
    const text = encodeSessionCursor(sessionCursor);
    expect(listQuery.parse({ cursor: text, limit: '5' })).toMatchObject({
      cursor: sessionCursor,
      limit: 5,
    });
    expect(listQuery.parse({}).cursor).toBeUndefined();
    expect(listQuery.safeParse({ cursor: 'nope' }).success).toBe(false);
    expect(listQuery.safeParse({ cursor: 'a'.repeat(513) }).success).toBe(
      false,
    );
    expect(
      expiredListQuery.parse({
        cursor: encodeExpiredSessionCursor(expiredCursor),
      }).cursor,
    ).toEqual(expiredCursor);
    expect(expiredListQuery.safeParse({ cursor: text }).success).toBe(false);
  });
});
