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

import type { AttachmentRef, Item, ItemBody } from './item';
import { tokensOfMessage } from './modelInput/tokens';
import {
  baseSystemPromptOf,
  modelInputOf,
  modelInputOfRecord,
  type ContextBudget,
  type ModelInput,
  type ModelInputExtra,
  type ModelInputLayout,
} from './modelInput';
import {
  agent,
  agentSays,
  approve,
  budget,
  call,
  inserted,
  log,
  reasons,
  result,
  started,
  summary,
  tool,
  user,
} from './__testUtils__/items';

const step = (n: number, size = 400): ItemBody[] => [
  agentSays(`step ${n}`),
  call(`c${n}`, { step: n }),
  result(`c${n}`, 'ok', { output: { text: `${n}`.repeat(size) } }),
];

const image = (id: string, size = 1000): AttachmentRef => ({
  id,
  mediaType: 'image/png',
  name: `${id}.png`,
  size,
});

const withImages = (text: string, ...refs: AttachmentRef[]): ItemBody => ({
  kind: 'user_message',
  text,
  attachments: refs,
});

/**
 * Builds the input as the loop does, then makes it again from the log (with
 * `later` items appended, which a record must not take in) and the record.
 */
function roundTrip(
  bodies: ItemBody[],
  options: {
    budget?: ContextBudget;
    extra?: Partial<ModelInputExtra>;
    instructions?: string[];
    provided?: string;
    later?: ItemBody[];
  } = {},
): { layout: ModelInputLayout; sent: ModelInput; again: unknown } {
  const items = log(...bodies);
  const instructions = options.instructions ?? [];
  const extra: ModelInputExtra = {
    instructions,
    context: options.provided !== undefined ? [options.provided] : [],
    tools: [tool()],
    ...options.extra,
  };
  const built = modelInputOf(items, agent, extra, options.budget ?? budget);
  const all: Item[] = log(...bodies, ...(options.later ?? []));
  const again = modelInputOfRecord(all, {
    system: baseSystemPromptOf(agent),
    instructions,
    ...(options.provided !== undefined && { provided: options.provided }),
    tools: extra.tools,
    layout: built.layout,
  });
  return { layout: built.layout, sent: built.input, again };
}

describe('modelInputOfRecord (D-34)', () => {
  it('makes the same input for a short log, with the context and the tools', () => {
    const { layout, sent, again } = roundTrip(
      [user('Q'), ...step(1, 10), agentSays('done')],
      {
        instructions: ['Skills: none'],
        provided: 'Context from "user": jane',
        later: [user('next question')],
      },
    );
    expect(layout).toEqual({
      items: [[1, 5]],
      omitted: [],
      earlierOmitted: false,
      shortened: [],
      imagesLeftOut: [],
      images: false,
    });
    expect(again).toEqual(sent);
  });

  it('shortens the same outputs and leaves out the same steps under a small budget', () => {
    const bodies = [user('first'), ...[1, 2, 3, 4, 5].flatMap(n => step(n))];
    const { layout, sent, again } = roundTrip(
      [user('old'), agentSays('old answer'), ...bodies, agentSays('done')],
      { budget: { tokenBudget: 1, keepRecentSteps: 2 } },
    );
    expect(layout.shortened.length).toBeGreaterThan(0);
    expect(layout.omitted.length).toBeGreaterThan(0);
    expect(layout.stepsNoticeAfterSeq).toBe(3);
    expect(again).toEqual(sent);
  });

  it('says the earlier part was left out when there is no summary', () => {
    const { layout, sent, again } = roundTrip(
      [
        user('old one'),
        ...step(1, 2000),
        user('old two'),
        ...step(2, 2000),
        user('new'),
        agentSays('done'),
      ],
      { budget: { tokenBudget: 1, keepRecentSteps: 1 } },
    );
    expect(layout.earlierOmitted).toBe(true);
    expect(again).toEqual(sent);
  });

  it('starts with the same summary and leaves out what it covers', () => {
    const { layout, sent, again } = roundTrip([
      user('old'),
      ...step(1),
      summary(4),
      user('new'),
      agentSays('done'),
    ]);
    expect(layout.summarySeq).toBe(5);
    expect(layout.items).toEqual([[6, 7]]);
    expect(again).toEqual(sent);
  });

  it('puts the same images, and the same lines for those left out or not sent', () => {
    const bodies = [
      withImages('old with image', image('a', 5000)),
      agentSays('seen'),
      withImages('new with image', image('b', 5000)),
      agentSays('done'),
    ];
    const leftOut = roundTrip(bodies, {
      extra: { images: true },
      budget: { ...budget, maxImageBytesPerInput: 6000 },
    });
    expect(leftOut.layout.imagesLeftOut).toEqual([[1, 1]]);
    expect(leftOut.again).toEqual(leftOut.sent);

    const byTokens = roundTrip(bodies, {
      extra: { images: true },
      budget: { tokenBudget: 2000, keepRecentSteps: 1, tokensPerImage: 1500 },
    });
    expect(byTokens.layout.imagesLeftOut).toEqual([[1, 1]]);
    expect(byTokens.again).toEqual(byTokens.sent);

    const notSent = roundTrip(bodies);
    expect(notSent.layout.images).toBe(false);
    expect(notSent.again).toEqual(notSent.sent);
  });

  it('keeps the place of an inserted message and leaves out one the model never read', () => {
    const { layout, sent, again } = roundTrip(
      [
        user('Q'),
        agentSays('looking', 1),
        call('c1', { step: 1, readUpToSeq: 1, policy: 'ask' }),
        inserted('while it ran'),
        approve('c1'),
        started('c1'),
        result('c1'),
        agentSays('done', 7),
        inserted('too late'),
        user('next'),
      ],
      { later: [agentSays('another answer', 11)] },
    );
    expect(layout.items).toEqual([
      [1, 8],
      [10, 10],
    ]);
    expect(again).toEqual(sent);
  });

  it('gives the answer of a call whatever happened to it', () => {
    const { sent, again } = roundTrip([
      user('Q'),
      call('denied', { policy: 'ask' }),
      approve('denied', 'deny'),
      call('lost', { step: 2, policy: 'ask' }),
      approve('lost'),
      started('lost'),
      call('never', { step: 3, policy: 'ask' }),
    ]);
    expect(again).toEqual(sent);
  });

  it('keeps same-turn reasoning and providerMetadata even after a later user turn is appended', () => {
    const { sent, again } = roundTrip(
      [
        user('Q'),
        reasons('step thought', 1, { anthropic: { signature: 'sig-1' } }),
        ...step(1, 10),
      ],
      { later: [agentSays('done'), user('next turn')] },
    );
    expect(again).toEqual(sent);
  });

  it('keeps the providerMetadata of the calls of the turn, outside the size of the input', () => {
    const signed = step(1, 10).map(body =>
      body.kind === 'tool_call'
        ? { ...body, providerMetadata: { google: { sig: 'x'.repeat(4000) } } }
        : body,
    );
    const { sent, again } = roundTrip([user('Q'), ...signed], {
      later: [agentSays('done'), user('next turn')],
    });
    expect(JSON.stringify(sent)).toContain('providerMetadata');
    expect(again).toEqual(sent);
    const tokens = (messages: ModelInput['messages']) =>
      messages.reduce((sum, m) => sum + tokensOfMessage(m, 0), 0);
    const plain = roundTrip([user('Q'), ...step(1, 10)]).sent;
    expect(tokens(sent.messages)).toBe(tokens(plain.messages));
  });

  it('reconstructs page snapshot boundaryNonce identically and stays compatible with legacy records lacking boundaryNonce', () => {
    const bodies: ItemBody[] = [
      {
        kind: 'user_message',
        text: 'Explain this page',
        page: {
          path: '/catalog/default/component/payments',
          label: 'Payments',
          snapshot: '# Payments\nHealthy',
        },
      },
    ];
    const items = log(...bodies);
    const built = modelInputOf(
      items,
      agent,
      {
        instructions: [],
        context: [],
        tools: [tool()],
        boundaryNonce: 'abc123def456',
      },
      budget,
    );
    const withNonce = modelInputOfRecord(items, {
      system: baseSystemPromptOf(agent),
      instructions: [],
      tools: [tool()],
      layout: built.layout,
      boundaryNonce: 'abc123def456',
    });
    expect(withNonce).toEqual(built.input);
    expect(withNonce.messages[0].content).toContain(
      '<current_page_card nonce="abc123def456">',
    );
    expect(withNonce.messages[0].content).toContain(
      '</current_page_card nonce="abc123def456">',
    );

    const legacy = modelInputOfRecord(items, {
      system: baseSystemPromptOf(agent),
      instructions: [],
      tools: [tool()],
      layout: built.layout,
    });
    expect(legacy.messages[0].content).toContain('<current_page_card>');
    expect(legacy.messages[0].content).not.toContain('nonce=');
  });
});
