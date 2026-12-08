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

import { S3AttachmentObjects } from './S3AttachmentObjects';
import { FakeS3, noSuchKey } from './__testUtils__';

describe('S3AttachmentObjects', () => {
  const settings = { bucket: 'images', prefix: 'ai-chat/' };
  let s3: FakeS3;
  let objects: S3AttachmentObjects;

  beforeEach(() => {
    s3 = new FakeS3();
    objects = new S3AttachmentObjects(s3, settings);
  });

  it('builds the key from the prefix, the session and the image', () => {
    expect(objects.keyOf('s1', 'a1')).toBe('ai-chat/s1/a1');
    expect(
      new S3AttachmentObjects(s3, { bucket: 'images', prefix: '' }).keyOf(
        's1',
        'a1',
      ),
    ).toBe('s1/a1');
  });

  it('uploads the bytes with their type and length, and reads them back', async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    await objects.put('ai-chat/s1/a1', bytes, 'image/png');
    expect(s3.sent).toEqual([
      {
        command: 'PutObjectCommand',
        input: {
          Bucket: 'images',
          Key: 'ai-chat/s1/a1',
          Body: bytes,
          ContentType: 'image/png',
          ContentLength: 3,
        },
      },
    ]);
    expect(await objects.get('ai-chat/s1/a1')).toEqual(bytes);
  });

  it('passes the signal of the caller to the read, and none when there is none', async () => {
    await objects.put('ai-chat/s1/a1', new Uint8Array([1]), 'image/png');
    const controller = new AbortController();

    await objects.get('ai-chat/s1/a1', { signal: controller.signal });
    await objects.get('ai-chat/s1/a1');

    expect(s3.sentOptions[1]).toEqual({ abortSignal: controller.signal });
    expect(s3.sentOptions[2]).toBeUndefined();
  });

  it('reads a missing object as undefined, and passes other errors on', async () => {
    expect(await objects.get('ai-chat/s1/none')).toBeUndefined();
    s3.fail.add('GetObjectCommand');
    await expect(objects.get('ai-chat/s1/none')).rejects.toThrow(
      'GetObjectCommand failed',
    );
  });

  it('does not take a missing bucket for a missing object', async () => {
    const missingBucket = Object.assign(new Error('no bucket'), {
      name: 'NoSuchBucket',
      $metadata: { httpStatusCode: 404 },
    });
    const failing = new S3AttachmentObjects(
      { send: jest.fn().mockRejectedValue(missingBucket) },
      settings,
    );
    await expect(failing.get('ai-chat/s1/a1')).rejects.toThrow('no bucket');
    await expect(failing.copy('a', 'b')).rejects.toThrow('no bucket');
    expect(await failing.delete(['ai-chat/s1/a1'])).toEqual([]);
  });

  it('copies inside the bucket with the source key encoded, and reports a missing source', async () => {
    await objects.put('ai-chat/s 1/a+1', new Uint8Array([7]), 'image/gif');
    expect(await objects.copy('ai-chat/s 1/a+1', 'ai-chat/s2/a2')).toBe(true);
    expect(s3.sent[1]).toEqual({
      command: 'CopyObjectCommand',
      input: {
        Bucket: 'images',
        Key: 'ai-chat/s2/a2',
        CopySource: 'images/ai-chat/s%201/a%2B1',
      },
    });
    expect(s3.objects.get('ai-chat/s2/a2')).toEqual({
      bytes: new Uint8Array([7]),
      contentType: 'image/gif',
    });
    expect(await objects.copy('ai-chat/s1/none', 'ai-chat/s2/a3')).toBe(false);
  });

  it('deletes each object, counts a missing one as deleted, and leaves out the ones that fail', async () => {
    await objects.put('k1', new Uint8Array([1]), 'image/png');
    await objects.put('k2', new Uint8Array([2]), 'image/png');
    const send = jest.fn(async (command: { input: { Key: string } }) => {
      if (command.input.Key === 'k2') throw new Error('timeout');
      if (command.input.Key === 'k3') throw noSuchKey();
      return {};
    });
    const deleting = new S3AttachmentObjects(
      { send } as unknown as FakeS3,
      settings,
    );
    expect((await deleting.delete(['k1', 'k2', 'k3'])).sort()).toEqual([
      'k1',
      'k3',
    ]);
    expect(send).toHaveBeenCalledTimes(3);
    expect(await deleting.delete([])).toEqual([]);

    expect(await objects.delete(['k1', 'k2'])).toEqual(['k1', 'k2']);
    expect(s3.objects.size).toBe(0);
  });

  it('records ok and failed operations and ignores errors from the recorder', async () => {
    const recorded: Array<[string, string]> = [];
    const tracked = new S3AttachmentObjects(s3, settings, (op, result) =>
      recorded.push([op, result]),
    );

    await tracked.put('k1', new Uint8Array([1]), 'image/png');
    await tracked.get('k1');
    await tracked.get('missing');
    await tracked.copy('k1', 'k2');
    await tracked.copy('missing', 'k3');
    await tracked.delete(['k1', 'k2']);

    s3.fail.add('PutObjectCommand');
    await expect(
      tracked.put('k3', new Uint8Array([1]), 'image/png'),
    ).rejects.toThrow();
    s3.fail.add('GetObjectCommand');
    await expect(tracked.get('k3')).rejects.toThrow();
    s3.fail.add('CopyObjectCommand');
    await expect(tracked.copy('k3', 'k4')).rejects.toThrow();
    s3.fail.add('DeleteObjectCommand');
    expect(await tracked.delete(['k3'])).toEqual([]);

    expect(recorded).toEqual([
      ['put', 'ok'],
      ['get', 'ok'],
      ['get', 'ok'],
      ['copy', 'ok'],
      ['copy', 'ok'],
      ['delete', 'ok'],
      ['delete', 'ok'],
      ['put', 'failed'],
      ['get', 'failed'],
      ['copy', 'failed'],
      ['delete', 'failed'],
    ]);

    s3.fail.clear();
    const brokenRecorder = new S3AttachmentObjects(s3, settings, () => {
      throw new Error('metrics exploded');
    });
    await expect(
      brokenRecorder.put('k-safe', new Uint8Array([1]), 'image/png'),
    ).resolves.toBeUndefined();
    await expect(brokenRecorder.get('k-safe')).resolves.toEqual(
      new Uint8Array([1]),
    );
  });
});
