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
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import type { AttachmentObjects } from '../persistence';
import {
  createS3Client,
  isMissing,
  type S3Sender,
  type S3Settings,
} from './s3';

/**
 * How many objects are deleted at the same time. Each is its own
 * `DeleteObject`: some S3-compatible stores have no multi-object delete.
 */
const DELETE_CONCURRENCY = 8;

/**
 * The objects of the images in a bucket of S3 or of an S3-compatible store.
 * The key of an image is `<prefix><session id>/<attachment id>`. The SDK
 * finds the credentials itself (environment, shared files, the role of the
 * instance or of the pod); the configuration holds none.
 */
export class S3AttachmentObjects implements AttachmentObjects {
  constructor(
    private readonly client: S3Sender,
    private readonly settings: Pick<S3Settings, 'bucket' | 'prefix'>,
  ) {}

  static create(settings: S3Settings): S3AttachmentObjects {
    return new S3AttachmentObjects(createS3Client(settings), settings);
  }

  keyOf(sessionId: string, attachmentId: string): string {
    return `${this.settings.prefix}${sessionId}/${attachmentId}`;
  }

  async put(key: string, bytes: Uint8Array, mediaType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.settings.bucket,
        Key: key,
        Body: bytes,
        ContentType: mediaType,
        ContentLength: bytes.length,
      }),
    );
  }

  async get(key: string): Promise<Uint8Array | undefined> {
    try {
      const out = await this.client.send(
        new GetObjectCommand({ Bucket: this.settings.bucket, Key: key }),
      );
      if (!out.Body) return new Uint8Array();
      return await out.Body.transformToByteArray();
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  }

  async copy(from: string, to: string): Promise<boolean> {
    try {
      await this.client.send(
        new CopyObjectCommand({
          Bucket: this.settings.bucket,
          Key: to,
          CopySource: `${this.settings.bucket}/${from
            .split('/')
            .map(encodeURIComponent)
            .join('/')}`,
        }),
      );
      return true;
    } catch (error) {
      if (isMissing(error)) return false;
      throw error;
    }
  }

  async delete(keys: string[]): Promise<string[]> {
    const gone: string[] = [];
    let next = 0;
    const worker = async () => {
      while (next < keys.length) {
        const key = keys[next++];
        try {
          // S3 answers a delete of a missing key with success.
          await this.client.send(
            new DeleteObjectCommand({ Bucket: this.settings.bucket, Key: key }),
          );
          gone.push(key);
        } catch (error) {
          if (isMissing(error)) gone.push(key);
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(DELETE_CONCURRENCY, keys.length) }, worker),
    );
    return gone;
  }
}
