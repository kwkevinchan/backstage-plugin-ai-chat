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

import type { ChatRun } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { Translate } from '../translation';

/** Default context token budget matching the backend default (`aiChat.context.tokenBudget`). */
export const DEFAULT_CONTEXT_TOKEN_BUDGET = 100_000;

export type ContextGaugeLevel = 'normal' | 'warning' | 'critical';

export interface ContextGaugeState {
  inputTokens: number;
  tokenBudget: number;
  /** Clamped integer percentage in `[0, 100]`. */
  percent: number;
  level: ContextGaugeLevel;
  /** Compact tooltip and accessible description. */
  label: string;
}

const WARNING_THRESHOLD = 70;
const CRITICAL_THRESHOLD = 90;

/**
 * Returns the single-step input token count from the most recent run that
 * reported token usage. Prefers `lastInputTokens` (the final step of a run),
 * falling back to `inputTokens` only for single-step runs so multi-step sums
 * never inflate the context occupancy reading.
 */
export function latestContextInputTokens(
  runs: readonly ChatRun[] | undefined,
): number | undefined {
  if (!runs || runs.length === 0) return undefined;
  for (let i = runs.length - 1; i >= 0; i -= 1) {
    const usage = runs[i].usage;
    if (!usage) continue;
    if (
      typeof usage.lastInputTokens === 'number' &&
      Number.isFinite(usage.lastInputTokens) &&
      usage.lastInputTokens >= 0
    ) {
      return usage.lastInputTokens;
    }
    if (
      usage.steps <= 1 &&
      typeof usage.inputTokens === 'number' &&
      Number.isFinite(usage.inputTokens) &&
      usage.inputTokens >= 0
    ) {
      return usage.inputTokens;
    }
  }
  return undefined;
}

/** Compact token count formatting (e.g. `850`, `42.5k`, `100k`, `1.2M`). */
export function formatTokenCount(tokens: number): string {
  if (tokens < 1_000) return String(Math.round(tokens));
  if (tokens < 1_000_000) {
    const scaled = (tokens / 1_000).toFixed(1).replace(/\.0$/, '');
    return `${scaled}k`;
  }
  const scaled = (tokens / 1_000_000).toFixed(1).replace(/\.0$/, '');
  return `${scaled}M`;
}

/**
 * Computes the percentage, semantic threshold level, and tooltip label for the
 * context gauge. Returns `undefined` when token usage or budget is unavailable.
 */
export function computeContextGauge(
  t: Translate,
  inputTokens: number | undefined,
  tokenBudget: number | undefined = DEFAULT_CONTEXT_TOKEN_BUDGET,
): ContextGaugeState | undefined {
  if (
    inputTokens === undefined ||
    !Number.isFinite(inputTokens) ||
    inputTokens < 0
  ) {
    return undefined;
  }
  const budget =
    tokenBudget !== undefined && Number.isFinite(tokenBudget) && tokenBudget > 0
      ? tokenBudget
      : DEFAULT_CONTEXT_TOKEN_BUDGET;

  const rawPercent = Math.round((inputTokens / budget) * 100);
  const percent = Math.min(100, Math.max(0, rawPercent));
  let level: ContextGaugeLevel = 'normal';
  if (percent >= CRITICAL_THRESHOLD) {
    level = 'critical';
  } else if (percent >= WARNING_THRESHOLD) {
    level = 'warning';
  }

  const summary = `${formatTokenCount(inputTokens)} / ${formatTokenCount(
    budget,
  )} tokens (${percent}%)`;
  const label =
    level === 'critical'
      ? t('contextGauge.critical', { usage: summary })
      : summary;

  return { inputTokens, tokenBudget: budget, percent, level, label };
}
