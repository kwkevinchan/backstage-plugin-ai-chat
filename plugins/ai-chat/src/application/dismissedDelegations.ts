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

import { readLocalPreference, writeLocalPreference } from './localPreference';

export const DISMISSED_DELEGATIONS_STORAGE_KEY =
  'ai-chat:dismissed-delegations';

const MAX_DISMISSED = 200;

/** The IDs of the delegations that the user dismissed, oldest first. */
export function readDismissedDelegations(): string[] {
  try {
    const stored: unknown = JSON.parse(
      readLocalPreference(DISMISSED_DELEGATIONS_STORAGE_KEY) ?? '[]',
    );
    if (!Array.isArray(stored)) return [];
    return stored.filter((id): id is string => typeof id === 'string');
  } catch {
    return [];
  }
}

/** Adds an ID, drops the oldest ones over the limit, and stores the list. */
export function addDismissedDelegation(
  ids: readonly string[],
  id: string,
): string[] {
  const next = [...ids.filter(other => other !== id), id].slice(-MAX_DISMISSED);
  writeLocalPreference(DISMISSED_DELEGATIONS_STORAGE_KEY, JSON.stringify(next));
  return next;
}
