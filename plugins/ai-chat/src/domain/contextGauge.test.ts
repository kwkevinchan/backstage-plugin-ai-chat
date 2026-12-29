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
import { t } from '../__testUtils__/translation';
import {
  computeContextGauge,
  DEFAULT_CONTEXT_TOKEN_BUDGET,
  formatTokenCount,
  latestContextInputTokens,
} from './contextGauge';

function makeRun(
  id: string,
  usage?: ChatRun['usage'],
  status: ChatRun['status'] = 'completed',
): ChatRun {
  return {
    id,
    sessionId: 's1',
    status,
    cancelRequested: false,
    startedAt: '2026-01-01T00:00:00.000Z',
    ...(usage ? { usage } : {}),
  };
}

describe('contextGauge domain helpers', () => {
  describe('formatTokenCount', () => {
    it('formats values below 1k, in k, and in M cleanly', () => {
      expect(formatTokenCount(0)).toBe('0');
      expect(formatTokenCount(850)).toBe('850');
      expect(formatTokenCount(1_000)).toBe('1k');
      expect(formatTokenCount(42_500)).toBe('42.5k');
      expect(formatTokenCount(100_000)).toBe('100k');
      expect(formatTokenCount(1_000_000)).toBe('1M');
      expect(formatTokenCount(1_250_000)).toBe('1.3M');
    });
  });

  describe('latestContextInputTokens', () => {
    it('returns undefined when runs are absent or have no usage', () => {
      expect(latestContextInputTokens(undefined)).toBeUndefined();
      expect(latestContextInputTokens([])).toBeUndefined();
      expect(latestContextInputTokens([makeRun('r1')])).toBeUndefined();
    });

    it('prefers lastInputTokens over cumulative inputTokens on multi-step runs', () => {
      const runs = [
        makeRun('r1', {
          steps: 3,
          toolCalls: 2,
          elapsedSeconds: 4,
          inputTokens: 180_000,
          outputTokens: 2_000,
          lastInputTokens: 65_000,
        }),
      ];
      expect(latestContextInputTokens(runs)).toBe(65_000);
    });

    it('uses the most recent run that reported token usage', () => {
      const runs = [
        makeRun('r1', {
          steps: 1,
          toolCalls: 0,
          elapsedSeconds: 1,
          inputTokens: 12_000,
          lastInputTokens: 12_000,
        }),
        makeRun('r2', {
          steps: 2,
          toolCalls: 1,
          elapsedSeconds: 2,
          inputTokens: 70_000,
          lastInputTokens: 42_500,
        }),
        makeRun('r3', {
          steps: 1,
          toolCalls: 0,
          elapsedSeconds: 0.5,
        }),
      ];
      expect(latestContextInputTokens(runs)).toBe(42_500);
    });

    it('falls back to inputTokens only for legacy single-step runs without lastInputTokens', () => {
      const singleStep = [
        makeRun('r1', {
          steps: 1,
          toolCalls: 0,
          elapsedSeconds: 1,
          inputTokens: 9_000,
        }),
      ];
      expect(latestContextInputTokens(singleStep)).toBe(9_000);

      const multiStep = [
        makeRun('r2', {
          steps: 4,
          toolCalls: 3,
          elapsedSeconds: 5,
          inputTokens: 160_000,
        }),
      ];
      expect(latestContextInputTokens(multiStep)).toBeUndefined();
    });
  });

  describe('computeContextGauge', () => {
    it('returns undefined when inputTokens is absent or invalid', () => {
      expect(computeContextGauge(t, undefined, 100_000)).toBeUndefined();
      expect(computeContextGauge(t, -1, 100_000)).toBeUndefined();
      expect(computeContextGauge(t, Number.NaN, 100_000)).toBeUndefined();
    });

    it('computes normal (<70%), warning (70%-89%), and critical (>=90%) levels', () => {
      const normal = computeContextGauge(t, 42_500, 100_000);
      expect(normal).toEqual({
        inputTokens: 42_500,
        tokenBudget: 100_000,
        percent: 43,
        level: 'normal',
        label: '42.5k / 100k tokens (43%)',
      });

      const warning = computeContextGauge(t, 70_000, 100_000);
      expect(warning?.percent).toBe(70);
      expect(warning?.level).toBe('warning');
      expect(warning?.label).toBe('70k / 100k tokens (70%)');

      const upperWarning = computeContextGauge(t, 89_000, 100_000);
      expect(upperWarning?.percent).toBe(89);
      expect(upperWarning?.level).toBe('warning');

      const critical = computeContextGauge(t, 90_000, 100_000);
      expect(critical?.percent).toBe(90);
      expect(critical?.level).toBe('critical');
      expect(critical?.label).toContain('Approaching context limit');
    });

    it('clamps percentages above 100% and defaults invalid budgets', () => {
      const over = computeContextGauge(t, 150_000, 100_000);
      expect(over?.percent).toBe(100);
      expect(over?.level).toBe('critical');
      expect(over?.label).toContain('150k / 100k tokens (100%)');

      const fallback = computeContextGauge(t, 50_000, 0);
      expect(fallback?.tokenBudget).toBe(DEFAULT_CONTEXT_TOKEN_BUDGET);
      expect(fallback?.percent).toBe(50);
    });
  });
});
