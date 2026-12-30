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

import { mockServices } from '@backstage/backend-test-utils';
import type { Entity } from '@backstage/catalog-model';
import {
  LOAD_SKILL_TOOL_ID,
  LOAD_TOOLS_TOOL_ID,
  READ_CURRENT_PAGE_TOOL_ID,
  UPDATE_PLAN_TOOL_ID,
  type ToolDescriptor,
  type ToolGateway,
} from '@kwkevinchan/ai-chat-harness';
import {
  ScriptedModel,
  callTool,
  say,
} from '@kwkevinchan/ai-chat-harness/testing';
import { createCatalogSkillProvider } from '../adapters/skills/catalogSkillProvider';
import { DEFAULT_TOOL_LOADING_SETTINGS } from '../application/toolLoading';
import { createWorld, jane } from './__testUtils__';

function makeManyToolsGateway(
  count: number,
  prefix = 'mega',
): { gateway: ToolGateway; executed: string[] } {
  const executed: string[] = [];
  const tools: ToolDescriptor[] = Array.from({ length: count }, (_, idx) => {
    const num = String(idx + 1).padStart(3, '0');
    const isWrite = idx === 0;
    const id = `${prefix}:${isWrite ? 'write' : 'read'}_${num}`;
    return {
      id,
      title: isWrite ? `Write ${num}` : `Read ${num}`,
      description: `Operation ${num} in ${prefix}`,
      inputSchema: {
        type: 'object',
        properties: { target: { type: 'string' } },
      },
      schemaHash: `hash-${id}`,
      readOnly: !isWrite,
    };
  });
  const byId = new Map(tools.map(t => [t.id, t]));
  const gateway: ToolGateway = {
    list: async () => tools,
    validate: async toolId =>
      byId.has(toolId)
        ? { valid: true }
        : { valid: false, message: `Not found: ${toolId}` },
    execute: async call => {
      executed.push(call.toolId);
      return { status: 'ok', output: { ran: call.toolId } };
    },
  };
  return { gateway, executed };
}

describe('Progressive tool loading integration flows', () => {
  let world: Awaited<ReturnType<typeof createWorld>>;
  let b: ReturnType<typeof world.backend>;

  afterEach(async () => {
    if (b) await b.supervisor.shutdown(0);
    if (world) await world.cleanup();
  });

  it('zero-config default defers offered tools to directory, loads via load_tools, and executes natively', async () => {
    world = await createWorld();
    b = world.backend(
      [
        [callTool('c1', LOAD_TOOLS_TOOL_ID, { ids: ['demo:read'] })],
        [callTool('c2', 'demo:read', { name: 'payments' })],
        [say('Read complete.')],
      ],
      { toolLoading: DEFAULT_TOOL_LOADING_SETTINGS },
    );

    const session = await world.newSession(jane);
    const listed = await b.useCases.listSessionTools.describe({
      principal: jane,
      sessionId: session.id,
    });
    expect(listed.items.find(t => t.id === 'demo:read')?.onDemand).toBe(true);
    expect(listed.items.some(t => t.id === LOAD_TOOLS_TOOL_ID)).toBe(true);

    const { done } = await b.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'read demo',
    });
    await done;

    // Step 1: only built-ins natively; directory lists demo tools.
    const step1 = b.model.inputs[0];
    expect(step1.tools.map(t => t.id)).toEqual([
      LOAD_TOOLS_TOOL_ID,
      READ_CURRENT_PAGE_TOOL_ID,
      UPDATE_PLAN_TOOL_ID,
    ]);
    expect(step1.system).toContain('Tools you can use on demand.');
    expect(step1.system).toContain('demo:read');

    // Step 2: demo:read is now natively in tools; system prompt unchanged.
    const step2 = b.model.inputs[1];
    expect(step2.tools.map(t => t.id)).toContain('demo:read');
    expect(step2.system).toBe(step1.system);
    expect(world.actions.count('demo:read')).toBe(1);
  });

  it('reveals skill-bound tools on load_skill (both static skills and Catalog AiResource spec.tools)', async () => {
    const catalogEntity: Entity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'AiResource',
      metadata: {
        name: 'catalog-demo-ops',
        annotations: {
          'backstage.io/managed-by-location':
            'url:https://example.test/org/skill/blob/main/catalog-info.yaml',
          'backstage.io/source-location':
            'url:https://example.test/org/skill/tree/main/',
        },
      },
      spec: {
        type: 'skill',
        description: 'Catalog demo operations',
        tools: ['demo:read'],
      },
    };
    const catalogProvider = createCatalogSkillProvider({
      catalog: {
        getEntities: jest.fn().mockResolvedValue({ items: [catalogEntity] }),
      } as any,
      urlReader: {
        readUrl: jest.fn().mockResolvedValue({
          buffer: async () =>
            Buffer.from(
              '---\nname: catalog-demo-ops\ndescription: Catalog demo ops\n---\n# Follow SOP',
            ),
        }),
      } as any,
      logger: mockServices.logger.mock(),
      agents: [],
      lifecycle: [],
      cacheTtlSeconds: 60,
    });

    world = await createWorld();
    b = world.backend(
      [
        [callTool('c1', LOAD_SKILL_TOOL_ID, { id: 'catalog-demo-ops' })],
        [callTool('c2', 'demo:read', { name: 'billing' })],
        [say('Done via catalog skill.')],
      ],
      {
        toolLoading: DEFAULT_TOOL_LOADING_SETTINGS,
        extensions: {
          skillProviders: [catalogProvider],
        },
      },
    );

    const session = await world.newSession(jane);
    const { done } = await b.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'run catalog skill',
    });
    await done;

    // Step 1 shows static tool count in Available skills.
    expect(b.model.inputs[0].system).toContain('catalog-demo-ops');
    expect(b.model.inputs[0].system).toContain('(tools: 1 from demo)');
    expect(b.model.inputs[0].tools.map(t => t.id)).not.toContain('demo:read');

    // Step 2 has demo:read activated directly from load_skill.
    expect(b.model.inputs[1].tools.map(t => t.id)).toContain('demo:read');
    expect(world.actions.count('demo:read')).toBe(1);
  });

  it('handles 100-tool external source: list -> load_tools activate -> approval -> native execute, plus oversized skill overflow', async () => {
    const { gateway, executed } = makeManyToolsGateway(100, 'mega');
    world = await createWorld();
    b = world.backend(
      [
        // First, call oversized skill whose tools: ['*'] exceeds maxLoadedTools (40)
        [callTool('sk1', LOAD_SKILL_TOOL_ID, { id: 'all-mega' })],
        // Then list mega tools via load_tools(['mega'])
        [callTool('lt1', LOAD_TOOLS_TOOL_ID, { ids: ['mega'] })],
        // Activate the write tool mega:write_001
        [callTool('lt2', LOAD_TOOLS_TOOL_ID, { ids: ['mega:write_001'] })],
        // Call write tool -> triggers approval
        [callTool('w1', 'mega:write_001', { target: 'prod' })],
        // After approval -> finish
        [say('Write approved and executed.')],
      ],
      {
        toolLoading: DEFAULT_TOOL_LOADING_SETTINGS,
        tools: gateway,
        extensions: {
          skills: [
            {
              id: 'all-mega',
              description: 'Broad mega skill',
              tools: ['mega:*'],
              load: async () => '# Use carefully',
            },
          ],
        },
      },
    );

    const session = await world.newSession(jane);
    const { done } = await b.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'operate on mega',
    });
    await done;

    // Run paused waiting for approval on mega:write_001.
    const detail = await b.useCases.getSession.execute({
      principal: jane,
      sessionId: session.id,
    });
    expect(detail.run?.status).toBe('waiting_approval');

    // Verify oversized skill returned overflowTools instead of stuffing 100 tools natively.
    const skillCall = detail.items.find(
      item => item.kind === 'tool_call' && item.toolId === LOAD_SKILL_TOOL_ID,
    );
    const skillResult = detail.items.find(
      item =>
        item.kind === 'tool_result' &&
        skillCall?.kind === 'tool_call' &&
        item.callId === skillCall.callId,
    );
    expect(
      skillResult?.kind === 'tool_result' && skillResult.output,
    ).toMatchObject({
      overflowTools: expect.any(Array),
    });
    expect(
      (skillResult?.kind === 'tool_result' &&
        (skillResult.output as Record<string, unknown>).activatedTools) ||
        undefined,
    ).toBeUndefined();

    // Verify mega:write_001 entered native tools only after load_tools(['mega:write_001']).
    expect(b.model.inputs[1].tools.length).toBeLessThan(10);
    expect(b.model.inputs[3].tools.map(t => t.id)).toContain('mega:write_001');

    // Approve mega:write_001 and finish run.
    const writeCall = detail.items.find(
      item => item.kind === 'tool_call' && item.toolId === 'mega:write_001',
    );
    expect(writeCall?.kind).toBe('tool_call');
    const resume = await b.useCases.decideApproval.execute({
      principal: jane,
      sessionId: session.id,
      callId: writeCall?.kind === 'tool_call' ? writeCall.callId : '',
      decision: 'allow',
    });
    await resume.run!.done;
    expect(executed).toEqual(['mega:write_001']);
  });

  it('enforces maxLoadedTools LRU eviction and per-model overrides on model switch', async () => {
    const { gateway } = makeManyToolsGateway(5, 'mega');
    const smallModel = new ScriptedModel([[say('Small model saw all tools.')]]);
    world = await createWorld({
      agents: {
        default: {
          allowedModels: ['default', 'small'],
        },
      },
    });
    b = world.backend(
      [
        [callTool('c1', LOAD_TOOLS_TOOL_ID, { ids: ['mega:read_002'] })],
        [callTool('c2', LOAD_TOOLS_TOOL_ID, { ids: ['mega:read_003'] })],
        [callTool('c3', LOAD_TOOLS_TOOL_ID, { ids: ['mega:read_004'] })],
        [say('Eviction checked.')],
      ],
      {
        toolLoading: {
          alwaysLoad: [],
          hints: {},
          maxLoadedTools: 2,
        },
        tools: gateway,
        models: new Map([['small', smallModel]]),
        modelMetadata: new Map([
          [
            'small',
            {
              id: 'small',
              images: false,
              reasoning: false,
              toolLoading: { alwaysLoad: ['*'] },
            },
          ],
        ]),
      },
    );

    const session = await world.newSession(jane);
    const { done } = await b.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'load three tools',
    });
    await done;

    // After loading 002, 003, 004 with maxLoadedTools: 2, 002 is evicted.
    const step4Ids = b.model.inputs[3].tools.map(t => t.id);
    expect(step4Ids).not.toContain('mega:read_002');
    expect(step4Ids).toContain('mega:read_003');
    expect(step4Ids).toContain('mega:read_004');

    // Before model switch: ListSessionTools marks mega tools onDemand and lists load_tools.
    const beforeSwitch = await b.useCases.listSessionTools.describe({
      principal: jane,
      sessionId: session.id,
    });
    expect(beforeSwitch.items.some(t => t.onDemand === true)).toBe(true);
    expect(beforeSwitch.items.some(t => t.id === LOAD_TOOLS_TOOL_ID)).toBe(
      true,
    );

    // Switch session to 'small' (alwaysLoad: ['*']).
    await b.useCases.updateSession.execute({
      principal: jane,
      sessionId: session.id,
      patch: { modelId: 'small' },
    });
    const afterSwitch = await b.useCases.listSessionTools.describe({
      principal: jane,
      sessionId: session.id,
    });
    expect(afterSwitch.items.some(t => t.onDemand === true)).toBe(false);
    expect(afterSwitch.items.some(t => t.id === LOAD_TOOLS_TOOL_ID)).toBe(
      false,
    );

    // Next run on 'small' sends all 5 mega tools natively without directory.
    const nextRun = await b.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'run with small model',
    });
    await nextRun.done;
    expect(smallModel.inputs[0].tools.map(t => t.id)).toContain(
      'mega:read_002',
    );
    expect(smallModel.inputs[0].tools.map(t => t.id)).not.toContain(
      LOAD_TOOLS_TOOL_ID,
    );
  });

  it('evicts least recently revealed tools when schemas exceed the 30% context token budget cap', async () => {
    const bigDescription = 'Detailed parameter documentation. '.repeat(35);
    const heavyTools: ToolDescriptor[] = [
      'heavy:one',
      'heavy:two',
      'heavy:three',
    ].map(id => ({
      id,
      title: `Heavy ${id}`,
      description: `Heavy tool ${id}`,
      readOnly: true,
      schemaHash: `hash-${id}`,
      inputSchema: {
        type: 'object',
        properties: {
          alpha: { type: 'string', description: bigDescription },
          beta: { type: 'string', description: bigDescription },
        },
        required: ['alpha'],
      },
    }));
    const heavyGateway: ToolGateway = {
      async list() {
        return heavyTools;
      },
      async validate() {
        return { valid: true };
      },
      async execute() {
        return { status: 'ok', output: { ok: true } };
      },
    };

    // 30% of 2000 tokens = 600 tokens; each heavy tool schema is ~600+ tokens,
    // so even with maxLoadedTools: 40, older heavy tools are evicted by token budget.
    world = await createWorld({
      budget: { tokenBudget: 2000, keepRecentSteps: 6 },
    });
    b = world.backend(
      [
        [callTool('c1', LOAD_TOOLS_TOOL_ID, { ids: ['heavy:one'] })],
        [callTool('c2', LOAD_TOOLS_TOOL_ID, { ids: ['heavy:two'] })],
        [callTool('c3', LOAD_TOOLS_TOOL_ID, { ids: ['heavy:three'] })],
        [say('Budget eviction checked.')],
      ],
      {
        toolLoading: {
          alwaysLoad: [],
          hints: {},
          maxLoadedTools: 40,
        },
        tools: heavyGateway,
      },
    );

    const session = await world.newSession(jane);
    await (
      await b.useCases.sendMessage.execute({
        principal: jane,
        sessionId: session.id,
        text: 'load heavy tools',
      })
    ).done;

    const finalStepIds = b.model.inputs[3].tools.map(t => t.id);
    expect(finalStepIds).toContain('heavy:three');
    expect(finalStepIds).not.toContain('heavy:one');
  });

  it('drops revealed tools when toolset is disabled, resets on Fork, preserves on Retry and Summary, and honors alwaysLoad: ["*"] / policy deny', async () => {
    world = await createWorld({
      toolsets: {
        demo: { actions: ['demo:*'], default: true },
      },
      // Force summarization before Turn 3 so we verify revealed tools survive summary.
      budget: { tokenBudget: 2500, keepRecentSteps: 1 },
    });
    b = world.backend(
      [
        // Turn 1: reveal demo:read (long reply so Turn 1 alone exceeds budget as old history)
        [callTool('c1', LOAD_TOOLS_TOOL_ID, { ids: ['demo:read'] })],
        [say(`Revealed demo:read. ${'alpha '.repeat(2500)}`)],
        // Turn 2 (after disabling demo toolset): kept short so recent fits within budget
        [say('Toolset disabled check.')],
        // Summary call when budget overflows before Turn 3 (after re-enabling demo)
        [say('Summary of earlier turns.')],
        // Turn 3 (after summary): demo:read still revealed!
        [say('Post-summary check.')],
        // Retry of Turn 3: demo:read still revealed!
        [say('Post-retry check.')],
        // Forked session Turn 1: clean state (demo:read NOT revealed)
        [say('Forked session check.')],
      ],
      { toolLoading: DEFAULT_TOOL_LOADING_SETTINGS },
    );

    const session = await world.newSession(jane);

    // Turn 1
    await (
      await b.useCases.sendMessage.execute({
        principal: jane,
        sessionId: session.id,
        text: 'turn 1',
      })
    ).done;
    expect(b.model.inputs[1].tools.map(t => t.id)).toContain('demo:read');

    // Disable demo toolset mid-session -> demo:read disappears immediately.
    await b.useCases.updateSession.execute({
      principal: jane,
      sessionId: session.id,
      patch: { enabledToolsets: [] },
    });
    await (
      await b.useCases.sendMessage.execute({
        principal: jane,
        sessionId: session.id,
        text: 'turn 2',
      })
    ).done;
    expect(b.model.inputs[2].tools.map(t => t.id)).not.toContain('demo:read');

    // Re-enable demo toolset and trigger summary + Turn 3 -> demo:read preserved across summary!
    await b.useCases.updateSession.execute({
      principal: jane,
      sessionId: session.id,
      patch: { enabledToolsets: ['demo'] },
    });
    const turn3 = await b.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'turn 3',
    });
    await turn3.done;
    const afterTurn3 = await b.useCases.getSession.execute({
      principal: jane,
      sessionId: session.id,
    });
    expect(afterTurn3.items.some(i => i.kind === 'summary')).toBe(true);
    const turn3Input = b.model.inputs[b.model.inputs.length - 1];
    expect(turn3Input.tools.map(t => t.id)).toContain('demo:read');

    // Retry Turn 3 -> demo:read preserved across retry!
    const retryHandle = await b.useCases.retryRun.execute({
      principal: jane,
      sessionId: session.id,
      runId: turn3.runId,
    });
    await retryHandle.done;
    const retryInput = b.model.inputs[b.model.inputs.length - 1];
    expect(retryInput.tools.map(t => t.id)).toContain('demo:read');

    // Fork session -> revealed tools reset to clean state!
    const forked = await b.useCases.forkSession.execute({
      principal: jane,
      sessionId: session.id,
    });
    await (
      await b.useCases.sendMessage.execute({
        principal: jane,
        sessionId: forked.id,
        text: 'forked turn 1',
      })
    ).done;
    const forkInput = b.model.inputs[b.model.inputs.length - 1];
    expect(forkInput.tools.map(t => t.id)).not.toContain('demo:read');
    expect(forkInput.tools.map(t => t.id)).toContain(LOAD_TOOLS_TOOL_ID);
  });

  it('falls back to all native tools when policy denies load_tools', async () => {
    world = await createWorld({
      policy: { [LOAD_TOOLS_TOOL_ID]: 'deny' },
    });
    b = world.backend([[say('All native because load_tools denied.')]], {
      toolLoading: DEFAULT_TOOL_LOADING_SETTINGS,
    });

    const session = await world.newSession(jane);
    const listed = await b.useCases.listSessionTools.describe({
      principal: jane,
      sessionId: session.id,
    });
    expect(listed.items.some(t => t.onDemand === true)).toBe(false);
    expect(listed.items.some(t => t.id === LOAD_TOOLS_TOOL_ID)).toBe(false);

    await (
      await b.useCases.sendMessage.execute({
        principal: jane,
        sessionId: session.id,
        text: 'hi',
      })
    ).done;
    const input = b.model.inputs[0];
    expect(input.tools.map(t => t.id)).toContain('demo:read');
    expect(input.tools.map(t => t.id)).not.toContain(LOAD_TOOLS_TOOL_ID);
    expect(input.system).not.toContain('Tools you can use on demand.');
  });
});
