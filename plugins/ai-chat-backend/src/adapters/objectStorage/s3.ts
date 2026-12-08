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

import { S3Client } from '@aws-sdk/client-s3';

/**
 * A bucket of S3 or of an S3-compatible store, from `aiChat.attachments.s3`
 * or `aiChat.retention.expired.s3`.
 */
export type S3Settings = {
  bucket: string;
  /** Put before the key of every object, as it is. */
  prefix: string;
  endpoint?: string;
  region?: string;
  forcePathStyle: boolean;
};

/** What the adapters use of `S3Client`, so a test can give a fake one. */
export type S3Sender = Pick<S3Client, 'send'>;

/** One operation recorded under `ai_chat.storage.operations`. */
export type StorageOp = 'put' | 'get' | 'delete' | 'copy';

/** Records the outcome of one S3 operation. */
export type RecordStorageOp = (op: StorageOp, result: 'ok' | 'failed') => void;

/** Calls `record` without ever failing the storage operation. */
export function safeRecordStorageOp(
  record: RecordStorageOp | undefined,
  op: StorageOp,
  result: 'ok' | 'failed',
): void {
  if (!record) return;
  try {
    record(op, result);
  } catch {
    // Metrics must never affect the storage operation.
  }
}

/** How long a connection to the store may take to open. */
export const S3_CONNECTION_TIMEOUT_MS = 10_000;

/** How long a socket to the store may stay silent. */
export const S3_SOCKET_TIMEOUT_MS = 30_000;

/** How long one request may take in all, whatever flows. */
export const S3_REQUEST_TIMEOUT_MS = 120_000;

/**
 * The client of a bucket. The SDK finds the credentials itself (environment,
 * shared files, the role of the instance or of the pod); the configuration
 * holds none.
 */
export function createS3Client(settings: S3Settings): S3Client {
  return new S3Client({
    ...(settings.region !== undefined && { region: settings.region }),
    ...(settings.endpoint !== undefined && { endpoint: settings.endpoint }),
    forcePathStyle: settings.forcePathStyle,
    // A store that stops answering must not hold a run: without these the SDK
    // waits for ever. A silent socket fails after `socketTimeout`; the
    // request as a whole is cut at `requestTimeout`, which fails the call
    // (without `throwOnRequestTimeout` the SDK only logs a warning).
    requestHandler: {
      connectionTimeout: S3_CONNECTION_TIMEOUT_MS,
      socketTimeout: S3_SOCKET_TIMEOUT_MS,
      requestTimeout: S3_REQUEST_TIMEOUT_MS,
      throwOnRequestTimeout: true,
    },
    // Checksums only where S3 requires them: other S3-compatible stores
    // refuse the headers of the newer default.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

/** The object, or for a copy its source, does not exist. */
export function isMissing(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { name, $metadata } = error as {
    name?: unknown;
    $metadata?: { httpStatusCode?: unknown };
  };
  // A missing bucket is also a 404, but it is a mistake of the settings.
  if (name === 'NoSuchBucket') return false;
  return (
    name === 'NoSuchKey' ||
    name === 'NotFound' ||
    $metadata?.httpStatusCode === 404
  );
}
