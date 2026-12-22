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
import { drain, createWorld, jane } from './__testUtils__';
import { sseBody, startLlmServer, type LlmServer } from '../__testUtils__';
import { AiSdkModelClient } from '../adapters/model/AiSdkModelClient';
import { openaiCompatibleFactory } from '../adapters/model/openaiCompatible';
import { toChatModelInputList } from '../adapters/http/presenters/modelInputs';
import { toChatSessionDetail } from '../adapters/http/presenters/session';
import { TITLE_PROMPT_MARK } from '../application';

const signed = (id: string, name: string, signature?: string) => ({
  body: sseBody([
    {
      choices: [
        {
          index: 0,
          delta: {
            role: 'assistant',
            tool_calls: [
              {
                index: 0,
                id,
                type: 'function',
                function: { name, arguments: '{"name":"x"}' },
                ...(signature && {
                  extra_content: { google: { thought_signature: signature } },
                }),
              },
            ],
          },
          finish_reason: 'tool_calls',
        },
      ],
    },
  ]),
});

const text = (content: string) => ({
  body: sseBody([{ choices: [{ index: 0, delta: { content } }] }]),
});

/** The signatures of the tool calls in a request, in order. */
const signaturesOf = (body: any): (string | undefined)[] =>
  body.messages.flatMap((message: any) =>
    (message.tool_calls ?? []).map(
      (call: any) => call.extra_content?.google?.thought_signature,
    ),
  );

describe('the signature of a tool call from an OpenAI-compatible endpoint', () => {
  let world: Awaited<ReturnType<typeof createWorld>>;
  let server: LlmServer | undefined;
  let shutdown: (() => Promise<void>) | undefined;

  beforeEach(async () => {
    world = await createWorld();
  });

  afterEach(async () => {
    await shutdown?.();
    shutdown = undefined;
    await server?.close();
    server = undefined;
    await world.cleanup();
  });

  async function start(answers: { body: string }[]) {
    const steps: any[] = [];
    server = await startLlmServer(body => {
      if (JSON.stringify(body.messages[0]).includes(TITLE_PROMPT_MARK)) {
        return text('A title');
      }
      steps.push(body);
      return answers[steps.length - 1];
    });
    const model = new AiSdkModelClient(
      openaiCompatibleFactory({ model: 'm', baseUrl: server.url }),
      { images: false, timeoutMs: 5000, reportUsage: false },
    );
    const host = world.backend([], { model });
    shutdown = () => host.supervisor.shutdown(0);
    const session = await world.newSession();
    const send = async (message: string) => {
      const handle = await host.useCases.sendMessage.execute({
        principal: jane,
        sessionId: session.id,
        text: message,
      });
      const events = await drain(handle);
      return { runId: handle.runId, ended: events[events.length - 1] as any };
    };
    return { host, session, steps, send };
  }

  it('goes back in the same turn, also after an approval, and never to the browser', async () => {
    const { host, session, steps, send } = await start([
      signed('m1', 'demo_read', 'sig-read'),
      signed('m2', 'demo_write', 'sig-write'),
      text('Done.'),
      text('Hello again.'),
    ]);

    const { runId, ended } = await send('Go');
    expect(ended.outcome.status).toBe('waiting_approval');
    expect(signaturesOf(steps[1])).toEqual(['sig-read']);

    const decided = await host.useCases.decideApproval.execute({
      principal: jane,
      sessionId: session.id,
      callId: ended.outcome.pending[0].callId,
      decision: 'allow',
    });
    await drain(decided.run!);
    expect(world.actions.count('demo:write')).toBe(1);
    expect(signaturesOf(steps[2])).toEqual(['sig-read', 'sig-write']);

    // The log has it; the two answers to the browser do not.
    const log = JSON.stringify(await world.items.read(session.id));
    expect(log).toContain('sig-read');
    const detail = toChatSessionDetail(
      await host.useCases.getSession.execute({
        principal: jane,
        sessionId: session.id,
      }),
    );
    const inputs = toChatModelInputList(
      await host.useCases.listModelInputs.execute({
        principal: jane,
        sessionId: session.id,
        runId,
      }),
    );
    expect(detail.items.filter(item => item.kind === 'tool_call')).toHaveLength(
      2,
    );
    expect(
      inputs.steps[2].messages.filter(message => message.role === 'assistant'),
    ).toHaveLength(2);
    for (const answer of [detail, inputs]) {
      expect(JSON.stringify(answer)).not.toContain('sig-');
      expect(JSON.stringify(answer)).not.toContain('providerMetadata');
    }

    // The next turn sends the calls without it.
    await send('And now?');
    expect(signaturesOf(steps[3])).toEqual([undefined, undefined]);
  });

  it('sends nothing extra for an endpoint that gives no signature', async () => {
    const { session, steps, send } = await start([
      signed('m1', 'demo_read'),
      text('Done.'),
    ]);

    await send('Go');

    expect(JSON.stringify(steps[1])).not.toContain('extra_content');
    // An item written before the field existed looks the same.
    const call = (await world.items.read(session.id)).find(
      item => item.kind === 'tool_call',
    );
    expect(call).not.toHaveProperty('providerMetadata');
  });
});
