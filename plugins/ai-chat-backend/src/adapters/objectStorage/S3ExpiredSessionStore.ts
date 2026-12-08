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

import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import type {
  ExpiredSession,
  ExpiredSessionStore,
} from '../../application/ports';
import {
  createS3Client,
  isMissing,
  safeRecordStorageOp,
  type RecordStorageOp,
  type S3Sender,
  type S3Settings,
} from './s3';

/**
 * The version of the JSON of an expired session. A reader of this version
 * refuses another one; the content is not converted between versions.
 */
export const EXPIRED_SESSION_FORMAT_VERSION = 1;

/** The JSON object of one expired session. */
type ExpiredSessionObject = { version: number } & ExpiredSession;

/**
 * The expired sessions in a bucket of S3 or of an S3-compatible store
 * (SE-07), one JSON object each. The key is `<prefix><session id>.json`.
 */
export class S3ExpiredSessionStore implements ExpiredSessionStore {
  constructor(
    private readonly client: S3Sender,
    private readonly settings: Pick<S3Settings, 'bucket' | 'prefix'>,
    private readonly record?: RecordStorageOp,
  ) {}

  static create(
    settings: S3Settings,
    record?: RecordStorageOp,
  ): S3ExpiredSessionStore {
    return new S3ExpiredSessionStore(
      createS3Client(settings),
      settings,
      record,
    );
  }

  keyOf(sessionId: string): string {
    return `${this.settings.prefix}${sessionId}.json`;
  }

  async write(
    expired: ExpiredSession,
    options: { signal?: AbortSignal } = {},
  ): Promise<string> {
    const key = this.keyOf(expired.session.id);
    const object: ExpiredSessionObject = {
      version: EXPIRED_SESSION_FORMAT_VERSION,
      ...expired,
    };
    const body = new TextEncoder().encode(JSON.stringify(object));
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.settings.bucket,
          Key: key,
          Body: body,
          ContentType: 'application/json',
          ContentLength: body.length,
        }),
        options.signal ? { abortSignal: options.signal } : undefined,
      );
      safeRecordStorageOp(this.record, 'put', 'ok');
      return key;
    } catch (error) {
      safeRecordStorageOp(this.record, 'put', 'failed');
      throw error;
    }
  }

  async read(key: string): Promise<ExpiredSession | undefined> {
    let text: string;
    try {
      const out = await this.client.send(
        new GetObjectCommand({ Bucket: this.settings.bucket, Key: key }),
      );
      if (!out.Body) {
        safeRecordStorageOp(this.record, 'get', 'ok');
        return undefined;
      }
      text = new TextDecoder().decode(await out.Body.transformToByteArray());
      safeRecordStorageOp(this.record, 'get', 'ok');
    } catch (error) {
      if (isMissing(error)) {
        safeRecordStorageOp(this.record, 'get', 'ok');
        return undefined;
      }
      safeRecordStorageOp(this.record, 'get', 'failed');
      throw error;
    }
    const { version, ...expired } = JSON.parse(text) as ExpiredSessionObject;
    if (version !== EXPIRED_SESSION_FORMAT_VERSION) {
      throw new Error(
        `The expired session at ${key} has the format version ${version}; this backend reads ${EXPIRED_SESSION_FORMAT_VERSION}`,
      );
    }
    return expired;
  }
}
