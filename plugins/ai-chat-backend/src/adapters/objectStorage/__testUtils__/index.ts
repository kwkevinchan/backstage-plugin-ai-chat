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
import type { S3Sender } from '../s3';

/** An error as the SDK throws it for a key without an object. */
export function noSuchKey(): Error {
  return Object.assign(new Error('The specified key does not exist.'), {
    name: 'NoSuchKey',
    $metadata: { httpStatusCode: 404 },
  });
}

/**
 * A bucket in memory behind the `send` of an `S3Client`. It knows the four
 * commands the adapter sends. `fail` makes the next commands of a kind throw;
 * `onDelete` runs before an object is deleted.
 */
export class FakeS3 implements S3Sender {
  readonly objects = new Map<
    string,
    { bytes: Uint8Array; contentType?: string }
  >();
  readonly sent: { command: string; input: Record<string, unknown> }[] = [];
  /** The options of each command, in the order of `sent`. */
  readonly sentOptions: ({ abortSignal?: AbortSignal } | undefined)[] = [];
  readonly fail = new Set<string>();
  onDelete?: (key: string) => Promise<void>;

  constructor(private readonly bucket = 'images') {}

  send = (async (
    command: { input: Record<string, unknown> },
    options?: { abortSignal?: AbortSignal },
  ) => {
    const name = command.constructor.name;
    this.sent.push({ command: name, input: command.input });
    this.sentOptions.push(options);
    if (this.fail.has(name)) throw new Error(`${name} failed`);
    const input = command.input as { Bucket: string; Key: string };
    if (input.Bucket !== this.bucket) throw new Error('wrong bucket');
    if (command instanceof PutObjectCommand) {
      const body = command.input.Body as Uint8Array;
      this.objects.set(input.Key, {
        bytes: new Uint8Array(body),
        contentType: command.input.ContentType,
      });
      return {};
    }
    if (command instanceof GetObjectCommand) {
      const object = this.objects.get(input.Key);
      if (!object) throw noSuchKey();
      return {
        Body: {
          transformToByteArray: async () => new Uint8Array(object.bytes),
        },
      };
    }
    if (command instanceof CopyObjectCommand) {
      const source = decodeURIComponent(
        String(command.input.CopySource).slice(this.bucket.length + 1),
      );
      const object = this.objects.get(source);
      if (!object) throw noSuchKey();
      this.objects.set(input.Key, { ...object });
      return {};
    }
    if (command instanceof DeleteObjectCommand) {
      await this.onDelete?.(input.Key);
      this.objects.delete(input.Key);
      return {};
    }
    throw new Error(`unexpected command ${name}`);
  }) as unknown as S3Sender['send'];

  /** The names of the commands sent, in order. */
  commands(): string[] {
    return this.sent.map(s => s.command);
  }
}
