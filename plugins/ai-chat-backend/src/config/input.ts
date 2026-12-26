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
import {
  DEFAULT_PAGE_SNAPSHOT_MAX_CHARS,
  MAX_PAGE_SNAPSHOT_LENGTH,
  MAX_REFERENCES_PER_MESSAGE,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  DEFAULT_IMAGE_LIMITS,
  DEFAULT_INSERT_MAX_PER_RUN,
  DEFAULT_QUEUE_MAX_MESSAGES,
  type ImageLimits,
  type PageSnapshotSettings,
} from '../domain';
import { positiveInt } from './readers';

/**
 * The most `input.insert.maxPerRun` may be. A run that is about to end reads
 * again for the messages inserted into it, and `RunSupervisor` allows 20 such
 * reads (`MAX_REREADS`), at least one for each inserted message.
 */
const MAX_INSERT_MAX_PER_RUN = 20;

/** What the user may add while a run goes on (IN-10, IN-13), and to a message. */
export type InputSettings = {
  /** Most messages inserted into one run. */
  insertMaxPerRun: number;
  /** Most messages in the queue of one session. */
  queueMaxMessages: number;
  /** The limits on the images of a message (IN-01, IN-04, IN-06). */
  images: ImageLimits;
  /** The limits on the references of a message (B-04). */
  references: { maxPerMessage: number };
  /** Visible current-page snapshot capture settings (`aiChat.input.pageSnapshot`). */
  pageSnapshot: PageSnapshotSettings;
};

/** `aiChat.input`. */
export function readInput(config: Config): InputSettings {
  return {
    insertMaxPerRun: positiveInt(
      config,
      'input.insert.maxPerRun',
      DEFAULT_INSERT_MAX_PER_RUN,
      1,
      MAX_INSERT_MAX_PER_RUN,
    ),
    queueMaxMessages: positiveInt(
      config,
      'input.queue.maxMessages',
      DEFAULT_QUEUE_MAX_MESSAGES,
    ),
    images: readImageLimits(config),
    references: {
      // Only lower: the request schema refuses more than the maximum.
      maxPerMessage: positiveInt(
        config,
        'input.references.maxPerMessage',
        MAX_REFERENCES_PER_MESSAGE,
        1,
        MAX_REFERENCES_PER_MESSAGE,
      ),
    },
    pageSnapshot: {
      enabled: config.getOptionalBoolean('input.pageSnapshot.enabled') ?? true,
      maxChars: positiveInt(
        config,
        'input.pageSnapshot.maxChars',
        DEFAULT_PAGE_SNAPSHOT_MAX_CHARS,
        1,
        MAX_PAGE_SNAPSHOT_LENGTH,
      ),
    },
  };
}

/**
 * The limits on images. `maxBytesPerInput` must not be less than
 * `maxPerMessage` times `maxBytes`: the images of the first message of a run
 * are never left out of the input, so they must always fit.
 */
function readImageLimits(config: Config): ImageLimits {
  const defaults = DEFAULT_IMAGE_LIMITS;
  const limits: ImageLimits = {
    maxPerMessage: positiveInt(
      config,
      'input.images.maxPerMessage',
      defaults.maxPerMessage,
    ),
    maxBytes: positiveInt(config, 'input.images.maxBytes', defaults.maxBytes),
    maxBytesPerInput: positiveInt(
      config,
      'input.images.maxBytesPerInput',
      defaults.maxBytesPerInput,
    ),
    maxPendingPerSession: positiveInt(
      config,
      'input.images.maxPendingPerSession',
      defaults.maxPendingPerSession,
    ),
    tokensPerImage: positiveInt(
      config,
      'input.images.tokensPerImage',
      defaults.tokensPerImage,
    ),
  };
  if (limits.maxBytesPerInput < limits.maxPerMessage * limits.maxBytes) {
    throw new InputError(
      `aiChat.input.images.maxBytesPerInput (${
        limits.maxBytesPerInput
      }) must be at least maxPerMessage times maxBytes (${
        limits.maxPerMessage * limits.maxBytes
      })`,
    );
  }
  return limits;
}
