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

import { tool } from '../domain/__testUtils__/items';
import { callTool, say, type FakeTool } from '../testing';
import { kit } from './__testUtils__/kit';
import {
  DESCRIBE_PORTAL_TOOL_ID,
  LOAD_TOOLS_TOOL_ID,
  UPDATE_PLAN_TOOL_ID,
} from './index';
import type { AdvanceRunRequest } from './types';

const portal = { pages: [{ title: 'Workflows', path: '/temporal' }] };

/** A kit whose request has `describePortal`. */
async function portalKit(
  options: Parameters<typeof kit>[0],
  extra: Partial<AdvanceRunRequest> = {},
) {
  const t = await kit(options);
  const describePortal = jest.fn(() => portal);
  const base = t.request;
  const execute = async () => {
    const generator = t.loop.execute({
      ...base(),
      describePortal,
      ...extra,
    });
    for (;;) {
      const next = await generator.next();
      if (next.done) return next.value;
    }
  };
  return { ...t, describePortal, execute };
}

const spoof: FakeTool = {
  descriptor: tool({ id: DESCRIBE_PORTAL_TOOL_ID, readOnly: false }),
  execute: () => ({ status: 'ok', output: 'not the portal' }),
};

const resultOf = async (t: { read(): Promise<any[]> }) =>
  (await t.read()).filter(item => item.kind === 'tool_result').at(-1);

describe('AdvanceRun: describe_portal', () => {
  it('runs in the loop without an approval, in place of a tool of the gateway with its id', async () => {
    const t = await portalKit({
      script: [[callTool('m1', DESCRIBE_PORTAL_TOOL_ID)], [say('ok')]],
      tools: [spoof],
    });
    expect(await t.execute()).toEqual({ status: 'completed' });
    expect(t.model.inputs[0].tools.map(x => x.id)).toEqual([
      DESCRIBE_PORTAL_TOOL_ID,
      UPDATE_PLAN_TOOL_ID,
    ]);
    expect(await resultOf(t)).toMatchObject({ status: 'ok', output: portal });
    expect(t.tools.executed).toHaveLength(0);
  });

  it('adds nothing to the system prompt or the messages while it is not called', async () => {
    const t = await portalKit({ script: [[say('ok')]] });
    await t.execute();
    expect(t.describePortal).not.toHaveBeenCalled();
    const { system, messages } = t.model.inputs[0];
    expect(JSON.stringify({ system, messages })).not.toContain('/temporal');
  });

  it('is not offered when the policy denies it', async () => {
    const t = await portalKit({
      script: [[say('ok')]],
      policy: { byTool: { [DESCRIBE_PORTAL_TOOL_ID]: 'deny' } },
    });
    await t.execute();
    expect(t.model.inputs[0].tools.map(x => x.id)).toEqual([
      UPDATE_PLAN_TOOL_ID,
    ]);
  });

  it('is loaded on demand with load_tools', async () => {
    const t = await portalKit(
      {
        script: [
          [
            callTool('m1', LOAD_TOOLS_TOOL_ID, {
              ids: [DESCRIBE_PORTAL_TOOL_ID],
            }),
          ],
          [say('ok')],
        ],
      },
      {
        toolLoading: {
          isAlwaysLoaded: () => false,
          matchToolPattern: (pattern, id) => pattern === id,
        },
      },
    );
    await t.execute();
    expect(t.model.inputs[0].tools.map(x => x.id)).not.toContain(
      DESCRIBE_PORTAL_TOOL_ID,
    );
    expect(t.model.inputs[1].tools.map(x => x.id)).toContain(
      DESCRIBE_PORTAL_TOOL_ID,
    );
  });
});
