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
  SUMMARY_PROMPT,
  UNTRUSTED_OUTPUT_NOTICE,
  buildSummaryInput,
  modelInputOfRecord,
  type PromptOverrides,
} from '../domain/modelInput';
import {
  PAGE_SNAPSHOT_NOTICE,
  REFERENCES_NOTICE,
  SUMMARY_NOTICE,
} from '../domain/modelInput/notices';
import { kit, RecordingModelInputs } from '../testing/fixture';
import { say } from '../testing/ScriptedModel';
import { CONTEXT_NOTICE } from './steps/contextProviders';
import { UPDATE_PLAN_TOOL_ID } from './steps/plan';

describe('PromptOverrides and SUMMARY_PROMPT defaults', () => {
  it('instructs the built-in SUMMARY_PROMPT to keep the user original language without translating', () => {
    expect(SUMMARY_PROMPT).toMatch(/original language/i);
    expect(SUMMARY_PROMPT).toMatch(/NEVER translate/i);
  });

  it('applies custom prompt and notice overrides end-to-end and keeps defaults when omitted', async () => {
    const prompts: PromptOverrides = {
      summary: 'CUSTOM SUMMARY SYSTEM PROMPT',
      summaryNotice: 'CUSTOM SUMMARY NOTICE',
      referencesNotice: 'CUSTOM REFERENCES NOTICE',
      pageNotice: 'CUSTOM PAGE NOTICE',
      toolResultNotice: 'CUSTOM TOOL RESULT NOTICE',
      contextProvidersNotice: 'CUSTOM CONTEXT PROVIDERS NOTICE',
      skillToolNotice: 'CUSTOM SKILL TOOL NOTICE',
    };

    const log = [
      { kind: 'user_message' as const, text: 'Old question.' },
      { kind: 'agent_message' as const, text: 'Old answer.' },
      {
        kind: 'summary' as const,
        coversUpToSeq: 2,
        text: 'Earlier summary text.',
      },
      {
        kind: 'user_message' as const,
        text: 'Check this service.',
        page: {
          path: '/catalog/default/component/orders',
          snapshot: 'Visible page snapshot',
        },
        references: [
          {
            kind: 'text' as const,
            text: 'Attached snippet',
          },
        ],
      },
    ];

    const extensions = {
      contextProviders: [{ id: 'custom-ctx', provide: () => 'Extra data' }],
      skills: [
        {
          id: 'runbook',
          description: 'Service runbook.',
          load: () => 'Steps here.',
        },
      ],
    };

    // With overrides configured.
    const recordedInputs = new RecordingModelInputs();
    const withOverrides = await kit({
      script: [[say('Done')]],
      log,
      extensions,
      prompts,
      modelInputs: recordedInputs,
    });
    expect((await withOverrides.execute()).outcome).toMatchObject({
      status: 'completed',
    });

    const overriddenInput = withOverrides.model.inputs[0];
    expect(overriddenInput.system).toContain('CUSTOM TOOL RESULT NOTICE');
    expect(overriddenInput.system).not.toContain(UNTRUSTED_OUTPUT_NOTICE);
    expect(overriddenInput.system).toContain('CUSTOM SKILL TOOL NOTICE');
    expect(overriddenInput.messages[0]).toEqual({
      role: 'user',
      content: 'CUSTOM SUMMARY NOTICE\nEarlier summary text.',
    });
    expect(overriddenInput.messages[1].content).toContain('CUSTOM PAGE NOTICE');
    expect(overriddenInput.messages[1].content).toContain(
      'CUSTOM REFERENCES NOTICE',
    );
    expect(overriddenInput.messages[1].content).not.toContain(
      PAGE_SNAPSHOT_NOTICE,
    );
    expect(overriddenInput.messages[1].content).not.toContain(
      REFERENCES_NOTICE,
    );
    const trailingOverridden = overriddenInput.messages.at(-1)!.content;
    expect(trailingOverridden).toContain('CUSTOM CONTEXT PROVIDERS NOTICE');
    expect(trailingOverridden).not.toContain(CONTEXT_NOTICE);

    // Rebuilding from the recorded ModelInputRecord with the same overrides reproduces the input.
    const storedLog = await withOverrides.items.read('session-1');
    const rebuilt = modelInputOfRecord(
      storedLog,
      recordedInputs.records[0].input,
      prompts,
    );
    expect(rebuilt).toEqual(overriddenInput);

    // Without overrides, built-in notices remain unchanged.
    const withDefaults = await kit({
      script: [[say('Done')]],
      log,
      extensions,
    });
    expect((await withDefaults.execute()).outcome).toMatchObject({
      status: 'completed',
    });

    const defaultInput = withDefaults.model.inputs[0];
    expect(defaultInput.system).toContain(UNTRUSTED_OUTPUT_NOTICE);
    expect(defaultInput.messages[0]).toEqual({
      role: 'user',
      content: `${SUMMARY_NOTICE}\nEarlier summary text.`,
    });
    expect(defaultInput.messages[1].content).toContain(PAGE_SNAPSHOT_NOTICE);
    expect(defaultInput.messages[1].content).toContain(REFERENCES_NOTICE);
    expect(defaultInput.messages.at(-1)!.content).toContain(CONTEXT_NOTICE);
  });

  it('uses custom summary prompt in buildSummaryInput and during AdvanceRun summarization', async () => {
    const plan = {
      coversUpToSeq: 2,
      items: [
        {
          sessionId: 'session-1',
          seq: 1,
          createdAt: '2026-01-01T00:00:00.000Z',
          kind: 'user_message' as const,
          text: '請幫我查付款服務',
        },
        {
          sessionId: 'session-1',
          seq: 2,
          createdAt: '2026-01-01T00:00:01.000Z',
          kind: 'agent_message' as const,
          text: '好的',
        },
      ],
    };
    const budget = { tokenBudget: 2000, keepRecentSteps: 1 };

    expect(buildSummaryInput(plan, budget).system).toBe(SUMMARY_PROMPT);
    expect(
      buildSummaryInput(plan, budget, {
        summary: 'CUSTOM SUMMARY PROMPT',
      }).system,
    ).toBe('CUSTOM SUMMARY PROMPT');

    // Trigger summarization inside AdvanceRun: big old turn, small kept recent turn.
    const filler = 'x'.repeat(2400);
    const t = await kit({
      policy: { byTool: { [UPDATE_PLAN_TOOL_ID]: 'deny' } },
      script: [[say('Custom summarized text.')], [say('Final answer.')]],
      log: [
        { kind: 'user_message', text: `Old question 1 ${filler}` },
        { kind: 'agent_message', text: `Old answer 1 ${filler}` },
        { kind: 'user_message', text: 'Recent question' },
        { kind: 'agent_message', text: 'Recent answer' },
        { kind: 'user_message', text: 'New question' },
      ],
      budget: { tokenBudget: 700, keepRecentSteps: 1 },
      prompts: {
        summary: 'CUSTOM SUMMARY SYSTEM PROMPT',
        summaryNotice: 'CUSTOM SUMMARY NOTICE',
      },
    });
    expect((await t.execute()).outcome).toMatchObject({ status: 'completed' });
    expect(t.model.inputs).toHaveLength(2);
    expect(t.model.inputs[0].system).toBe('CUSTOM SUMMARY SYSTEM PROMPT');
    expect(t.model.inputs[1].messages[0]).toEqual({
      role: 'user',
      content: 'CUSTOM SUMMARY NOTICE\nCustom summarized text.',
    });
  });
});
