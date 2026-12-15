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

import type { ExpiredSession } from '../../application/ports';
import {
  EXPIRED_SESSION_FORMAT_VERSION,
  S3ExpiredSessionStore,
} from './S3ExpiredSessionStore';
import { FakeS3 } from './__testUtils__';

const EXPIRED: ExpiredSession = {
  session: {
    id: 's1',
    ownerRef: 'user:default/jane',
    agentId: 'default',
    title: 'Deploy notes',
    entityRef: 'component:default/api',
    enabledToolsets: ['demo'],
    pinned: true,
    autoApproveTasks: false,
    archivedAt: '2026-01-02T00:00:00.000Z',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-03T00:00:00.000Z',
  },
  runs: [
    {
      id: 'r1',
      sessionId: 's1',
      status: 'completed',
      usage: {
        stepsUsed: 1,
        toolCallsUsed: 0,
        elapsedSeconds: 2,
        inputTokens: 10,
        outputTokens: 4,
      },
      cancelRequested: false,
      startedAt: '2026-01-01T00:00:01.000Z',
      endedAt: '2026-01-01T00:00:03.000Z',
    },
  ],
  items: [
    {
      sessionId: 's1',
      seq: 1,
      runId: 'r1',
      createdAt: '2026-01-01T00:00:01.000Z',
      kind: 'user_message',
      text: 'Hello 世界',
      attachments: [
        { id: 'a1', mediaType: 'image/png', name: 'a.png', size: 3 },
      ],
    },
    {
      sessionId: 's1',
      seq: 2,
      runId: 'r1',
      createdAt: '2026-01-01T00:00:02.000Z',
      kind: 'agent_message',
      text: 'Hi',
      readUpToSeq: 1,
    },
  ],
  queue: [
    {
      id: 'q1',
      sessionId: 's1',
      position: 1,
      text: 'later',
      attachments: [],
      createdAt: '2026-01-01T00:00:02.000Z',
      updatedAt: '2026-01-01T00:00:02.000Z',
    },
  ],
  expiredAt: '2026-04-03T00:00:00.000Z',
};

describe('S3ExpiredSessionStore (SE-07)', () => {
  const settings = { bucket: 'sessions', prefix: 'expired/' };
  let s3: FakeS3;
  let store: S3ExpiredSessionStore;

  beforeEach(() => {
    s3 = new FakeS3('sessions');
    store = new S3ExpiredSessionStore(s3, settings);
  });

  it('builds the key from the prefix and the session', () => {
    expect(store.keyOf('s1')).toBe('expired/s1.json');
    expect(
      new S3ExpiredSessionStore(s3, { bucket: 'sessions', prefix: '' }).keyOf(
        's1',
      ),
    ).toBe('s1.json');
  });

  it('writes one JSON object with the version, and reads the same session back', async () => {
    expect(await store.write(EXPIRED)).toBe('expired/s1.json');
    const [put] = s3.sent;
    expect(put.command).toBe('PutObjectCommand');
    expect(put.input).toMatchObject({
      Bucket: 'sessions',
      Key: 'expired/s1.json',
      ContentType: 'application/json',
    });
    const object = s3.objects.get('expired/s1.json')!;
    expect(put.input.ContentLength).toBe(object.bytes.length);
    expect(JSON.parse(new TextDecoder().decode(object.bytes))).toEqual({
      version: EXPIRED_SESSION_FORMAT_VERSION,
      ...EXPIRED,
    });
    expect(await store.read('expired/s1.json')).toEqual(EXPIRED);
  });

  it('reads a missing object as undefined, and passes other errors on', async () => {
    expect(await store.read('expired/none.json')).toBeUndefined();
    s3.fail.add('GetObjectCommand');
    await expect(store.read('expired/s1.json')).rejects.toThrow(
      'GetObjectCommand failed',
    );
  });

  it('throws when the object was not written', async () => {
    s3.fail.add('PutObjectCommand');
    await expect(store.write(EXPIRED)).rejects.toThrow(
      'PutObjectCommand failed',
    );
    expect(s3.objects.size).toBe(0);
  });

  it('refuses an object of another version instead of converting it', async () => {
    s3.objects.set('expired/s1.json', {
      bytes: new TextEncoder().encode(
        JSON.stringify({ ...EXPIRED, version: 2 }),
      ),
    });
    await expect(store.read('expired/s1.json')).rejects.toThrow(
      /format version 2/,
    );
  });

  it('records put and get metrics and ignores errors from the recorder', async () => {
    const recorded: Array<[string, string]> = [];
    const tracked = new S3ExpiredSessionStore(s3, settings, (op, result) =>
      recorded.push([op, result]),
    );

    const key = await tracked.write(EXPIRED);
    await tracked.read(key);
    await tracked.read('expired/missing.json');

    s3.fail.add('PutObjectCommand');
    await expect(tracked.write(EXPIRED)).rejects.toThrow();
    s3.fail.add('GetObjectCommand');
    await expect(tracked.read(key)).rejects.toThrow();

    expect(recorded).toEqual([
      ['put', 'ok'],
      ['get', 'ok'],
      ['get', 'ok'],
      ['put', 'failed'],
      ['get', 'failed'],
    ]);

    s3.fail.clear();
    const brokenRecorder = new S3ExpiredSessionStore(s3, settings, () => {
      throw new Error('metrics exploded');
    });
    await expect(brokenRecorder.write(EXPIRED)).resolves.toBe(
      'expired/s1.json',
    );
    await expect(brokenRecorder.read('expired/s1.json')).resolves.toEqual(
      EXPIRED,
    );
  });
});
