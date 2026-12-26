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

import type { DelegationBudgetLimit } from '@kwkevinchan/backstage-plugin-ai-chat-common';

/** The lower of two limits. */
export function lowerLimit(
  a: DelegationBudgetLimit,
  b: DelegationBudgetLimit,
): DelegationBudgetLimit {
  if (a === 'unlimited') return b;
  return b === 'unlimited' ? a : Math.min(a, b);
}

/** Every value is below an unlimited limit, also `unlimited` itself. */
export function isBelowLimit(
  value: DelegationBudgetLimit,
  limit: DelegationBudgetLimit,
): boolean {
  if (limit === 'unlimited') return true;
  return value !== 'unlimited' && value < limit;
}

/** The requested number within the limits, or `max` when no number is requested. */
export function clampLimit(
  value: unknown,
  min: number,
  max: DelegationBudgetLimit,
): DelegationBudgetLimit {
  if (max !== 'unlimited') return clampInt(value, max, min, max);
  const isNumber = typeof value === 'number' && Number.isFinite(value);
  return isNumber ? Math.max(min, Math.trunc(value)) : max;
}

/** The requested number, or the fallback, as an integer from `min` to `max`. */
export function clampInt(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const num =
    typeof value === 'number' && Number.isFinite(value)
      ? Math.trunc(value)
      : fallback;
  return Math.max(min, Math.min(max, num));
}
