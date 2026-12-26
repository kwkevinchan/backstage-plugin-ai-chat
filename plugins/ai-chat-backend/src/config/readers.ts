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
import type { JsonObject } from '@backstage/types';

/** An integer at `key` of the `aiChat` section, of at least `min`. */
export function positiveInt(
  config: Config,
  key: string,
  fallback: number,
  min = 1,
  max = Number.MAX_SAFE_INTEGER,
): number {
  const value = config.getOptionalNumber(key) ?? fallback;
  const fullKey = `aiChat.${key}`;
  if (!Number.isInteger(value) || value < min) {
    throw new InputError(
      min === 1
        ? `${fullKey} must be a positive integer, got ${value}`
        : `${fullKey} must be an integer of at least ${min}, got ${value}`,
    );
  }
  if (value > max) {
    throw new InputError(`${fullKey} must be at most ${max}, got ${value}`);
  }
  return value;
}

/** `value`, or `fallback` when it is not set, as an integer from `min` to `max`. */
export function boundedInt(
  value: number | undefined,
  path: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const number = value ?? fallback;
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new InputError(`${path} must be an integer from ${min} to ${max}`);
  }
  return number;
}

/** Like `boundedInt`, for `key` of `block`. */
export function readRange(
  block: Config,
  key: string,
  path: string,
  fallback: number,
  min: number,
  max: number,
): number {
  return boundedInt(
    block.getOptionalNumber(key),
    `${path}.${key}`,
    fallback,
    min,
    max,
  );
}

/** A setting that must be there once the feature at `path` is enabled. */
export function requiredString(
  block: Config,
  key: string,
  path: string,
): string {
  const value = block.getOptionalString(key)?.trim();
  if (!value) {
    throw new InputError(
      `${path}.${key} is required when ${path}.enabled is true`,
    );
  }
  return value;
}

/** The 32-byte key at `encryptionKey`, in base64 or base64url. */
export function readEncryptionKey(block: Config, path: string): Buffer {
  const setting = `${path}.encryptionKey`;
  const value = block.getOptionalString('encryptionKey')?.trim();
  if (!value) {
    throw new InputError(`${setting} is required when ${path}.enabled is true`);
  }
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) {
    throw new InputError(`${setting} must be base64 or base64url`);
  }
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const pad =
    normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const key = Buffer.from(normalized + pad, 'base64');
  if (key.length !== 32) {
    throw new InputError(
      `${setting} must decode to 32 bytes, got ${key.length}`,
    );
  }
  return key;
}

/** `raw` without the space around it: not empty, no NUL, at most `maxLength`. */
export function trimmedText(
  raw: string,
  path: string,
  maxLength: number,
): string {
  if (raw.includes('\u0000')) {
    throw new InputError(`${path} must not contain NUL characters`);
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new InputError(`${path} must be a non-empty string`);
  }
  if (trimmed.length > maxLength) {
    throw new InputError(
      `${path} must be at most ${maxLength} characters, got ${trimmed.length}`,
    );
  }
  return trimmed;
}

export function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

export function assertHttpUrl(value: string, path: string): void {
  if (!isHttpUrl(value)) {
    throw new InputError(`${path} must be an http or https URL`);
  }
}

export function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Refuses a key of `block` that is not in `known`, so that a typo stops startup. */
export function rejectUnknownKeys(
  block: JsonObject,
  path: string,
  known: readonly string[],
): void {
  const unknown = Object.keys(block).find(key => !known.includes(key));
  if (unknown === undefined) return;
  const last = known[known.length - 1];
  const others = known.slice(0, -1).join(', ');
  const separator = known.length > 2 ? ', or ' : ' or ';
  const settings = others ? `${others}${separator}${last}` : last;
  throw new InputError(`${path}.${unknown} is not a setting; use ${settings}`);
}
