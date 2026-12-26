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
  readOptionalFilterPredicateFromConfig,
  type FilterPredicate,
} from '@backstage/filter-predicates';
import { DEFAULT_LIVE_SHARE_LIMITS } from '../domain';
import { positiveInt } from './readers';

/**
 * One kind `aiChat.sharing.recipients` searches. `filter` is a Backstage
 * filter predicate, passed to the catalog unchanged. A kind other than User
 * or Group is only a way to find the user or group in `ownedBy`.
 */
export type ShareRecipientEntry = {
  kind: string;
  filter?: FilterPredicate;
};

/** Used when `aiChat.sharing.recipients` is left out. */
export const DEFAULT_SHARE_RECIPIENTS: readonly ShareRecipientEntry[] = [
  { kind: 'User' },
  { kind: 'Group' },
];

/**
 * Limits for a share that keeps updating. Always filled in: a missing block
 * uses the defaults.
 */
export type SharingSettings = {
  live: {
    /** Whether a share may keep updating. */
    enabled: boolean;
    /** Hours a live share lasts when nobody picks a life. */
    defaultHours: number;
    /** Longest life of a live share, in hours. */
    maxHours: number;
  };
  signedInUsers: {
    /** Whether a share may target every signed-in user. */
    enabled: boolean;
  };
  /**
   * Catalog kinds a new named share may target. Other kinds are entries
   * for finding an owner. Always filled in: a missing block is User and
   * Group.
   */
  recipients: ShareRecipientEntry[];
};

/**
 * `sharing`, `live` and `signedInUsers` may be left out. `live.enabled: false`
 * refuses a new live share and a new expiry. `signedInUsers.enabled: false`
 * refuses a new signed-in share. The hours are positive integers and the
 * default is not longer than the maximum. `recipients` defaults to User and
 * Group; an empty list, a repeated kind, or a filter that is not a predicate
 * stops startup.
 */
export function readSharing(config: Config): SharingSettings {
  const enabled =
    config.getOptionalBoolean('sharing.live.enabled') ??
    DEFAULT_LIVE_SHARE_LIMITS.enabled;
  const defaultHours = positiveInt(
    config,
    'sharing.live.defaultHours',
    DEFAULT_LIVE_SHARE_LIMITS.defaultHours,
  );
  const maxHours = positiveInt(
    config,
    'sharing.live.maxHours',
    DEFAULT_LIVE_SHARE_LIMITS.maxHours,
  );
  if (defaultHours > maxHours) {
    throw new InputError(
      `aiChat.sharing.live.defaultHours (${defaultHours}) must not be greater than aiChat.sharing.live.maxHours (${maxHours})`,
    );
  }
  return {
    live: { enabled, defaultHours, maxHours },
    signedInUsers: {
      enabled:
        config.getOptionalBoolean('sharing.signedInUsers.enabled') ?? true,
    },
    recipients: readRecipients(config),
  };
}

/**
 * `sharing.recipients` may be left out. The same kind twice (ignoring case),
 * an empty list, a missing kind, or a `filter` that is not a filter predicate
 * is an `InputError`.
 */
function readRecipients(config: Config): ShareRecipientEntry[] {
  const entries = config.getOptionalConfigArray('sharing.recipients');
  if (entries === undefined) return [...DEFAULT_SHARE_RECIPIENTS];
  if (entries.length === 0) {
    throw new InputError('aiChat.sharing.recipients must not be empty');
  }
  const seen = new Set<string>();
  return entries.map((entry, index) => {
    const kind = entry.getOptionalString('kind')?.trim() ?? '';
    if (kind.length === 0) {
      throw new InputError(
        `aiChat.sharing.recipients[${index}].kind must be a non-empty string`,
      );
    }
    const key = kind.toLowerCase();
    if (seen.has(key)) {
      throw new InputError(
        `aiChat.sharing.recipients lists the kind ${kind} more than once`,
      );
    }
    seen.add(key);
    let filter: FilterPredicate | undefined;
    try {
      filter = readOptionalFilterPredicateFromConfig(entry, { key: 'filter' });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new InputError(
        `aiChat.sharing.recipients[${index}].filter is not a valid filter predicate: ${detail}`,
      );
    }
    return filter === undefined ? { kind } : { kind, filter };
  });
}
