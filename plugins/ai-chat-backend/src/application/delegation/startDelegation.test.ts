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

import type { ExecutionPlan } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { DelegationServiceOptions } from './options';
import { parseRawExecutionPlanDraft } from './DraftExecutionPlan';
import { buildWorkflowSteps } from './startDelegation';

describe('publishPr of an agent step', () => {
  it('goes from the model answer to the workflow step', async () => {
    const draft = parseRawExecutionPlanDraft(
      JSON.stringify({
        goal: 'Fix',
        steps: [
          { title: 'Fix it', dod: 'Fixed', publishPr: true, prTitle: 'Title' },
        ],
      }),
    );
    expect(draft.steps[0]).toMatchObject({
      publishPr: true,
      prTitle: 'Title',
    });

    const steps = await buildWorkflowSteps(
      { denyEntities: [] } as unknown as DelegationServiceOptions,
      {
        steps: [{ id: 'step-1', ...draft.steps[0], role: 'coder' }],
      } as ExecutionPlan,
    );
    expect(steps[0]).toMatchObject({
      kind: 'agent',
      role: 'coder',
      publishPr: true,
      prTitle: 'Title',
    });
  });
});
