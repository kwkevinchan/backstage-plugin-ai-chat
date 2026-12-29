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
  PAGE_SNAPSHOT_ON_DEMAND_HINT,
  REFERENCES_NOTICE,
  SUMMARY_NOTICE,
} from '../domain/modelInput/notices';
import { kit, RecordingModelInputs } from './__testUtils__/kit';
import { callTool, say } from '../testing/ScriptedModel';
import { CONTEXT_NOTICE } from './steps/contextProviders';
import { UPDATE_PLAN_TOOL_ID } from './builtInToolIds';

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
          label: 'Orders service',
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

  it('omits each notice cleanly when set to false, keeps neutral summary label, and rebuilds identically via modelInputOfRecord', async () => {
    const disabled: PromptOverrides = {
      summaryNotice: false,
      referencesNotice: false,
      pageNotice: false,
      toolResultNotice: false,
      contextProvidersNotice: false,
      skillToolNotice: false,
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
          title: 'Orders',
          label: 'Orders service',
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

    const recordedInputs = new RecordingModelInputs();
    const run = await kit({
      agent: { id: 'default', systemPrompt: 'Only my custom prompt.' },
      script: [[say('Done')]],
      log,
      extensions,
      prompts: disabled,
      modelInputs: recordedInputs,
    });
    expect((await run.execute()).outcome).toMatchObject({
      status: 'completed',
    });

    const input = run.model.inputs[0];
    // System prefix has custom prompt + skills list without toolResultNotice or skillToolNotice, no blank lines or "false".
    expect(input.system).toBe(
      [
        'Only my custom prompt.',
        'Available skills (call `load_skill` with the skill `id` when you need its full instructions):\n- runbook: Service runbook.',
      ].join('\n\n'),
    );
    expect(input.system).not.toContain(UNTRUSTED_OUTPUT_NOTICE);
    expect(input.system).not.toContain('false');

    // Summary keeps neutral heading.
    expect(input.messages[0]).toEqual({
      role: 'user',
      content:
        'Summary of the earlier part of the conversation:\nEarlier summary text.',
    });

    // Page snapshot and references have no notice lines and no stray blank lines.
    expect(input.messages[1].content).toBe(
      [
        'The user is on the page "/catalog/default/component/orders".',
        'Page title: "Orders"',
        '<current_page_card>',
        'Label: "Orders service"',
        '</current_page_card>',
        PAGE_SNAPSHOT_ON_DEMAND_HINT,
        'Reference 1: a text:\n"Attached snippet"',
        '',
        'Check this service.',
      ].join('\n'),
    );
    expect(input.messages[1].content).not.toContain(PAGE_SNAPSHOT_NOTICE);
    expect(input.messages[1].content).not.toContain(REFERENCES_NOTICE);
    expect(input.messages[1].content).not.toContain('false');

    // Context providers start directly with Context from "..." after the trailing header.
    const trailing = input.messages.at(-1)!.content;
    expect(trailing).toContain('\n\nContext from "custom-ctx":\n> Extra data');
    expect(trailing).not.toContain(CONTEXT_NOTICE);
    expect(trailing).not.toContain('\n\n\n');
    expect(trailing).not.toContain('false');

    // modelInputOfRecord reconstructs the exact sent input when all notices are false.
    const storedLog = await run.items.read('session-1');
    expect(
      modelInputOfRecord(storedLog, recordedInputs.records[0].input, disabled),
    ).toEqual(input);
  });

  it('keeps toolResultNotice when systemPrompt is customized and notices are not touched', async () => {
    const run = await kit({
      agent: { id: 'default', systemPrompt: 'Custom prompt only.' },
      script: [[say('Ok')]],
    });
    expect((await run.execute()).outcome).toMatchObject({
      status: 'completed',
    });
    expect(run.model.inputs[0].system).toBe(
      `Custom prompt only.\n\n${UNTRUSTED_OUTPUT_NOTICE}`,
    );
  });

  it('still enforces write-tool approval and deny policy when all prompt notices are disabled', async () => {
    const disabled: PromptOverrides = {
      summaryNotice: false,
      referencesNotice: false,
      pageNotice: false,
      toolResultNotice: false,
      contextProvidersNotice: false,
      skillToolNotice: false,
    };

    const writeTool = {
      id: 'deploy:restart',
      title: 'Restart',
      description: 'Restart service',
      inputSchema: { type: 'object', properties: {} },
      schemaHash: 'h-write',
      readOnly: false,
    };
    const deniedTool = {
      id: 'deploy:delete',
      title: 'Delete',
      description: 'Delete service',
      inputSchema: { type: 'object', properties: {} },
      schemaHash: 'h-deny',
      readOnly: false,
    };

    const run = await kit({
      agent: { id: 'default', systemPrompt: 'Minimal.' },
      tools: [{ descriptor: writeTool }, { descriptor: deniedTool }],
      policy: { byTool: { 'deploy:delete': 'deny' } },
      prompts: disabled,
      script: [
        [
          callTool('c1', 'deploy:restart', {}),
          callTool('c2', 'deploy:delete', {}),
        ],
      ],
    });
    const res = await run.execute();
    expect(res.outcome).toMatchObject({ status: 'waiting_approval' });
    // Denied tool is not even offered to the model.
    expect(run.model.inputs[0].tools.map(t => t.id)).toContain(
      'deploy:restart',
    );
    expect(run.model.inputs[0].tools.map(t => t.id)).not.toContain(
      'deploy:delete',
    );
    // Write tool did not run without approval.
    expect(run.tools.executed).toHaveLength(0);
  });
});
