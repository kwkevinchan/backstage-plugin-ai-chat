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

import { draftOrgDocument } from './draftOrgDoc';

describe('draftOrgDocument', () => {
  it('drafts an ADR with Superseded by instructions and PR/MR spec', () => {
    const draft = draftOrgDocument({
      kind: 'adr',
      entityRef: 'component:default/payments',
      title: 'Switch Queue to Temporal',
      context: 'Legacy cron jobs lack durable retry semantics.',
      decisionOrSummary: 'Adopt Temporal workflows for billing jobs.',
      consequencesOrActions: 'Requires Temporal worker deployment.',
      owner: 'group:default/team-payments',
      sourceLocation: 'url:https://github.com/org/payments/tree/main/',
      supersedesDocRef: 'techdocs:component:default/payments/adr/adr-001',
      date: '2026-12-15',
    });

    expect(draft.suggestedPath).toBe(
      'docs/adr/ADR-20261215-switch-queue-to-temporal.md',
    );
    expect(draft.markdown).toContain('# ADR: Switch Queue to Temporal');
    expect(draft.markdown).toContain('**Status**: Proposed');
    expect(draft.markdown).toContain(
      '**Supersedes**: `techdocs:component:default/payments/adr/adr-001`',
    );
    expect(draft.supersededUpdate).toEqual({
      targetDocRef: 'techdocs:component:default/payments/adr/adr-001',
      statusBanner:
        'Status: Superseded by [Switch Queue to Temporal](docs/adr/ADR-20261215-switch-queue-to-temporal.md)',
    });
    expect(draft.codeAgentSpec).toContain('CODEOWNERS');
    expect(draft.codeAgentSpec).toContain('Superseded by');
  });

  it('drafts a postmortem with standard path and sections', () => {
    const draft = draftOrgDocument({
      kind: 'postmortem',
      entityRef: 'component:default/payments',
      title: 'Checkout Latency Spike',
      context: 'p99 latency rose to 4s for 12 minutes.',
      decisionOrSummary: 'Connection pool exhaustion on primary DB.',
      date: '2026-12-15',
    });

    expect(draft.suggestedPath).toBe(
      'docs/postmortems/2026-12-15-checkout-latency-spike.md',
    );
    expect(draft.markdown).toContain('# Postmortem: Checkout Latency Spike');
    expect(draft.markdown).toContain('## Root Cause');
    expect(draft.supersededUpdate).toBeUndefined();
  });
});
