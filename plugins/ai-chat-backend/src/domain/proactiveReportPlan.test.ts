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
  PROACTIVE_REPORT_BUDGET,
  PROACTIVE_REPORT_DOD,
  buildProactiveReportPlan,
  matchesBoundStatusInput,
} from './proactiveReportPlan';

describe('buildProactiveReportPlan', () => {
  const plan = buildProactiveReportPlan({
    statusToolId: 'temporal:describe-workflow',
    taskId: 'wf-1',
    ttlSeconds: 3600,
    expiresAt: '2026-01-01T01:00:00.000Z',
  });

  it('has exactly one step with the fixed definition of done', () => {
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0].dod).toBe(PROACTIVE_REPORT_DOD);
  });

  it('allows only the status action and no write tools', () => {
    expect(plan.allowedTools).toEqual(['temporal:describe-workflow']);
    expect(plan.directWriteTools).toEqual([]);
  });

  it('uses the fixed budget and keeps the expiry', () => {
    expect(plan.budget).toEqual(PROACTIVE_REPORT_BUDGET);
    expect(plan.budget.maxSteps).toBe(1);
    expect(plan.expiresAt).toBe('2026-01-01T01:00:00.000Z');
    expect(plan.ttlSeconds).toBe(3600);
  });
});

describe('matchesBoundStatusInput', () => {
  const bound = { namespace: 'default', workflowId: 'wf-1', runId: 'r-1' };

  it('accepts the bound input', () => {
    expect(matchesBoundStatusInput({ ...bound }, bound)).toBe(true);
  });

  it('rejects another task id', () => {
    expect(
      matchesBoundStatusInput({ ...bound, workflowId: 'wf-2' }, bound),
    ).toBe(false);
  });

  it('rejects extra and missing keys', () => {
    expect(matchesBoundStatusInput({ ...bound, extra: 1 }, bound)).toBe(false);
    expect(
      matchesBoundStatusInput(
        { namespace: 'default', workflowId: 'wf-1' },
        bound,
      ),
    ).toBe(false);
  });
});
