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

import { IMAGES } from '../../__testUtils__/images';
import { AttachmentNotFound, TooManyPendingAttachments } from '../../domain';
import { KnexAttachmentStore, KnexSessionRepository } from '../persistence';
import { NEW_SESSION, createPersistence } from '../persistence/__testUtils__';
import { S3AttachmentObjects } from './S3AttachmentObjects';
import { FakeS3 } from './__testUtils__';

const PNG = IMAGES['image/png'];
const DAY = 24 * 3600;

/**
 * `KnexAttachmentStore` with the bytes in a bucket (a fake S3 client): the
 * upload, the read, the deletes and the purges, and the rule that an object
 * goes only after its row.
 */
describe('KnexAttachmentStore on S3', () => {
  let p: Awaited<ReturnType<typeof createPersistence>>;
  let s3: FakeS3;
  let store: KnexAttachmentStore;
  let sessions: KnexSessionRepository;
  let sessionId: string;
  /** The keys whose object was deleted while their row still existed. */
  let early: string[];

  beforeEach(async () => {
    p = await createPersistence();
    s3 = new FakeS3();
    early = [];
    s3.onDelete = async key => {
      if (await p.knex('attachments').where({ object_key: key }).first('id')) {
        early.push(key);
      }
    };
    store = new KnexAttachmentStore(p.knex, p.clock, p.ids, {
      objects: new S3AttachmentObjects(s3, {
        bucket: 'images',
        prefix: 'chat/',
      }),
      logger: p.logger,
    });
    sessions = new KnexSessionRepository(
      p.knex,
      p.clock,
      p.ids,
      p.logger,
      store,
    );
    sessionId = (await sessions.create(NEW_SESSION)).id;
  });

  afterEach(async () => {
    await p.cleanup();
    if (early.length > 0) {
      throw new Error(`Objects deleted before their rows: ${early.join(', ')}`);
    }
  });

  const put = (options: { sessionId?: string; maxPending?: number } = {}) =>
    store.put({
      sessionId: options.sessionId ?? sessionId,
      ownerRef: 'user:default/jane',
      mediaType: 'image/png',
      name: 'shot.png',
      bytes: PNG,
      maxPending: options.maxPending ?? 12,
    });

  const rowOf = (id: string) =>
    p.knex('attachments').where({ id }).first('bytes', 'object_key');
  const released = () =>
    p.knex('attachment_object_deletions').pluck('object_key');

  /** An image of before the object store: its bytes are in its row. */
  async function storedInRow(id: string, at = sessionId) {
    await p.knex('attachments').insert({
      id,
      session_id: at,
      owner_ref: 'user:default/jane',
      media_type: 'image/png',
      size: PNG.length,
      sha256: 'x'.repeat(64),
      name: 'old.png',
      bytes: Buffer.from(PNG),
      created_at: p.clock.now().toISOString(),
    });
  }

  describe('upload', () => {
    it('writes the bytes to the bucket and only the key to the row', async () => {
      const meta = await put();
      const key = `chat/${sessionId}/${meta.id}`;
      expect(s3.objects.get(key)).toEqual({
        bytes: new Uint8Array(PNG),
        contentType: 'image/png',
      });
      expect(await rowOf(meta.id)).toEqual({ bytes: null, object_key: key });
      expect(meta.size).toBe(PNG.length);
    });

    it('deletes the object again when the row is refused', async () => {
      await expect(put({ maxPending: 0 })).rejects.toThrow(
        TooManyPendingAttachments,
      );
      expect(s3.commands()).toEqual([
        'PutObjectCommand',
        'DeleteObjectCommand',
      ]);
      expect(s3.objects.size).toBe(0);
      expect(await p.knex('attachments').pluck('id')).toEqual([]);
    });

    it('writes no row when the bucket refuses the bytes', async () => {
      s3.fail.add('PutObjectCommand');
      await expect(put()).rejects.toThrow('PutObjectCommand failed');
      expect(await p.knex('attachments').pluck('id')).toEqual([]);
    });
  });

  describe('read', () => {
    it('passes the signal of the caller on to the GetObject of the bucket', async () => {
      const meta = await put();
      const controller = new AbortController();

      const read = await store.get(sessionId, meta.id, {
        signal: controller.signal,
      });

      expect(read.bytes).toEqual(new Uint8Array(PNG));
      const getIndex = s3.sent.findIndex(
        sent => sent.command === 'GetObjectCommand',
      );
      expect(s3.sentOptions[getIndex]).toEqual({
        abortSignal: controller.signal,
      });
    });

    it('reads the bytes from the bucket', async () => {
      const meta = await put();
      const read = await store.get(sessionId, meta.id);
      expect(read.meta).toEqual(meta);
      expect(Buffer.from(read.bytes).equals(PNG)).toBe(true);
    });

    it('reads an image of before from its row, without the bucket', async () => {
      await storedInRow('old');
      const read = await store.get(sessionId, 'old');
      expect(Buffer.from(read.bytes).equals(PNG)).toBe(true);
      expect(s3.sent).toEqual([]);
    });

    it('answers AttachmentNotFound when the object is gone, or the image is in another session', async () => {
      const meta = await put();
      s3.objects.clear();
      await expect(store.get(sessionId, meta.id)).rejects.toThrow(
        AttachmentNotFound,
      );
      const other = (await sessions.create(NEW_SESSION)).id;
      await expect(store.get(other, meta.id)).rejects.toThrow(
        AttachmentNotFound,
      );
    });
  });

  describe('copy', () => {
    it('gives each copy its own object, also for an image of before, and leaves out one whose object is gone', async () => {
      const inBucket = await put();
      const gone = await put();
      await storedInRow('old');
      s3.objects.delete(`chat/${sessionId}/${gone.id}`);
      const to = (await sessions.create(NEW_SESSION)).id;

      const copies = await store.copy({
        fromSessionId: sessionId,
        toSessionId: to,
        ownerRef: 'user:default/joe',
        ids: [inBucket.id, gone.id, 'old'],
      });

      expect([...copies.keys()].sort()).toEqual(['old', inBucket.id].sort());
      for (const [, copy] of copies) {
        const row = await rowOf(copy.id);
        expect(row).toEqual({
          bytes: null,
          object_key: `chat/${to}/${copy.id}`,
        });
        const read = await store.get(to, copy.id);
        expect(Buffer.from(read.bytes).equals(PNG)).toBe(true);
      }
    });
  });

  describe('delete', () => {
    it('deletes the row of an unused image, then its object', async () => {
      const meta = await put();
      await store.deletePending({
        sessionId,
        id: meta.id,
        ownerRef: 'user:default/jane',
      });
      expect(await rowOf(meta.id)).toBeUndefined();
      expect(s3.objects.size).toBe(0);
      expect(await released()).toEqual([]);
    });

    it('keeps the key when the object cannot be deleted, and the purge deletes it later', async () => {
      const meta = await put();
      s3.fail.add('DeleteObjectCommand');
      await store.deletePending({
        sessionId,
        id: meta.id,
        ownerRef: 'user:default/jane',
      });
      const key = `chat/${sessionId}/${meta.id}`;
      expect(await rowOf(meta.id)).toBeUndefined();
      expect(s3.objects.has(key)).toBe(true);
      expect(await released()).toEqual([key]);
      expect(p.logger.warn).toHaveBeenCalled();

      s3.fail.clear();
      expect(await store.purgeUnused(new Date(0))).toBe(0);
      expect(s3.objects.size).toBe(0);
      expect(await released()).toEqual([]);
    });

    it('deletes the objects of a deleted session after its rows', async () => {
      const a = await put();
      const b = await put();
      await storedInRow('old');
      await sessions.delete(sessionId);
      expect(await p.knex('attachments').pluck('id')).toEqual([]);
      expect(s3.objects.size).toBe(0);
      expect(
        s3.sent
          .filter(s => s.command === 'DeleteObjectCommand')
          .map(s => s.input.Key)
          .sort(),
      ).toEqual(
        [`chat/${sessionId}/${a.id}`, `chat/${sessionId}/${b.id}`].sort(),
      );
      expect(await released()).toEqual([]);
    });
  });

  describe('purge', () => {
    it('deletes the rows and objects of old unused images, and keeps the used ones', async () => {
      const unused = await put();
      const used = await put();
      await p
        .knex('attachments')
        .where({ id: used.id })
        .update({ used_seq: 1 });
      p.clock.advance(DAY + 1);

      expect(
        await store.purgeUnused(new Date(p.clock.now().getTime() - DAY * 1000)),
      ).toBe(1);
      expect(await rowOf(unused.id)).toBeUndefined();
      expect([...s3.objects.keys()]).toEqual([`chat/${sessionId}/${used.id}`]);
      expect(await released()).toEqual([]);
    });

    it('deletes the objects of the sessions past the retention', async () => {
      const meta = await put();
      await p
        .knex('sessions')
        .where({ id: sessionId })
        .update({ updated_at: '2020-01-01T00:00:00.000Z' });
      s3.fail.add('DeleteObjectCommand');
      expect(await sessions.purgeExpired(new Date('2021-01-01'))).toBe(1);
      const key = `chat/${sessionId}/${meta.id}`;
      expect(s3.objects.has(key)).toBe(true);
      expect(await released()).toEqual([key]);

      s3.fail.clear();
      await store.purgeUnused(new Date(0));
      expect(s3.objects.size).toBe(0);
      expect(await released()).toEqual([]);
    });
  });

  describe('more rows than one statement takes', () => {
    const MANY = 1100;

    async function manyUnused() {
      const created = p.clock.now().toISOString();
      const rows = Array.from({ length: MANY }, (_, i) => ({
        id: `many-${String(i).padStart(5, '0')}`,
        session_id: sessionId,
        owner_ref: 'user:default/jane',
        media_type: 'image/png',
        size: PNG.length,
        sha256: 'x'.repeat(64),
        name: 'many.png',
        bytes: null,
        object_key: `chat/${sessionId}/many-${i}`,
        created_at: created,
      }));
      for (let at = 0; at < rows.length; at += 50) {
        await p.knex('attachments').insert(rows.slice(at, at + 50));
      }
      return rows;
    }

    it('purges every unused image, in parts, and deletes every object', async () => {
      const rows = await manyUnused();
      for (const row of rows) {
        s3.objects.set(row.object_key, { bytes: PNG });
      }
      p.clock.advance(2 * DAY);

      expect(await store.purgeUnused(p.clock.now())).toBe(MANY);

      expect(await p.knex('attachments').pluck('id')).toEqual([]);
      expect(await released()).toEqual([]);
      expect(s3.objects.size).toBe(0);
    });

    it('deletes the objects of every key it is given, in parts', async () => {
      const rows = await manyUnused();
      const keys = rows.map(row => row.object_key);
      for (const key of keys) s3.objects.set(key, { bytes: PNG });
      // The rows go first: an object is deleted after its row.
      await p.knex('attachments').delete();
      const createdAt = p.clock.now().toISOString();
      for (let at = 0; at < keys.length; at += 100) {
        await p.knex('attachment_object_deletions').insert(
          keys.slice(at, at + 100).map(key => ({
            object_key: key,
            created_at: createdAt,
          })),
        );
      }

      await store.deleteReleased(keys);

      expect(await released()).toEqual([]);
      expect(s3.objects.size).toBe(0);
    });
  });
});

describe('KnexAttachmentStore on the database', () => {
  it('refuses to read an image whose bytes are in a bucket', async () => {
    const p = await createPersistence();
    try {
      const sessionId = (await p.sessions.create(NEW_SESSION)).id;
      await p.knex('attachments').insert({
        id: 'a1',
        session_id: sessionId,
        owner_ref: 'user:default/jane',
        media_type: 'image/png',
        size: 3,
        sha256: 'x'.repeat(64),
        name: 'a.png',
        bytes: null,
        object_key: `chat/${sessionId}/a1`,
        created_at: p.clock.now().toISOString(),
      });
      await expect(p.attachments.get(sessionId, 'a1')).rejects.toThrow(
        /aiChat\.attachments\.store is not s3/,
      );
    } finally {
      await p.cleanup();
    }
  });
});
