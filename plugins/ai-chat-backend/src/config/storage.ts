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

import type { Config } from '@backstage/config';
import { InputError } from '@backstage/errors';
import { isHttpUrl } from './readers';

/**
 * The longest `s3.prefix`: the key, with the ids of the session and of the
 * image, fits in `attachments.object_key` and `expired_sessions.object_key`
 * (1024).
 */
const MAX_OBJECT_PREFIX_LENGTH = 512;

/** A bucket of S3 or of an S3-compatible store. */
export type ObjectStoreS3Settings = {
  bucket: string;
  prefix: string;
  endpoint?: string;
  region?: string;
  forcePathStyle: boolean;
};

/**
 * `database` keeps the bytes in the `attachments` table. `s3` puts the bytes
 * of new images in a bucket; the meta stays in the table.
 */
export type AttachmentStoreSettings =
  | { store: 'database' }
  | { store: 's3'; s3: ObjectStoreS3Settings };

/**
 * `none` deletes an expired session and keeps nothing. `s3` writes it to a
 * bucket first, and deletes it only once it is written.
 */
export type ExpiredSessionStoreSettings =
  | { store: 'none' }
  | { store: 's3'; s3: ObjectStoreS3Settings };

/**
 * `attachments.store` is `database` (the default) or `s3`. With `s3`, the
 * settings of the bucket are read by `readS3Settings`.
 */
export function readAttachmentStore(config: Config): AttachmentStoreSettings {
  const store = config.getOptionalString('attachments.store') ?? 'database';
  if (store === 'database') return { store };
  if (store !== 's3') {
    throw new InputError(
      `aiChat.attachments.store must be database or s3, got ${JSON.stringify(
        store,
      )}`,
    );
  }
  return { store, s3: readS3Settings(config, 'attachments') };
}

/**
 * `retention.expired.store` is `none` (the default) or `s3`, with the same
 * settings of the bucket as `attachments.s3`.
 */
export function readExpiredSessionStore(
  config: Config,
): ExpiredSessionStoreSettings {
  const store = config.getOptionalString('retention.expired.store') ?? 'none';
  if (store === 'none') return { store };
  if (store !== 's3') {
    throw new InputError(
      `aiChat.retention.expired.store must be none or s3, got ${JSON.stringify(
        store,
      )}`,
    );
  }
  return { store, s3: readS3Settings(config, 'retention.expired') };
}

/**
 * `<key>.s3` when `<key>.store` is `s3`: the bucket is required; the prefix
 * does not start with `/`, and the endpoint is an http or https URL. The
 * credentials are not in the configuration: the SDK finds them.
 */
function readS3Settings(config: Config, key: string): ObjectStoreS3Settings {
  const bucket = config.getOptionalString(`${key}.s3.bucket`)?.trim();
  if (!bucket) {
    throw new InputError(
      `aiChat.${key}.s3.bucket is required when aiChat.${key}.store is s3`,
    );
  }
  const prefix = config.getOptionalString(`${key}.s3.prefix`) ?? '';
  if (prefix.startsWith('/') || prefix.length > MAX_OBJECT_PREFIX_LENGTH) {
    throw new InputError(
      `aiChat.${key}.s3.prefix must not start with / and may have at most ${MAX_OBJECT_PREFIX_LENGTH} characters`,
    );
  }
  const endpoint = config.getOptionalString(`${key}.s3.endpoint`);
  if (endpoint !== undefined && !isHttpUrl(endpoint)) {
    throw new InputError(
      `aiChat.${key}.s3.endpoint must be an http or https URL, got ${JSON.stringify(
        endpoint,
      )}`,
    );
  }
  const region = config.getOptionalString(`${key}.s3.region`);
  return {
    bucket,
    prefix,
    ...(endpoint !== undefined && { endpoint }),
    ...(region !== undefined && { region }),
    forcePathStyle:
      config.getOptionalBoolean(`${key}.s3.forcePathStyle`) ?? false,
  };
}
