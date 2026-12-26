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

import type { Item, ItemBody } from '@kwkevinchan/ai-chat-harness';
import type { Share } from './share';
import { NOT_SHARED_OUTPUT, effectiveShare, visibleItems } from './visibility';

const NOW = '2026-06-01T00:00:00.000Z';

function at(seq: number): string {
  return `2026-01-01T00:00:${String(seq).padStart(2, '0')}.000Z`;
}

function item(seq: number, body: ItemBody, createdAt = at(seq)): Item {
  return { sessionId: 's1', seq, runId: 'r1', createdAt, ...body };
}

function share(partial: Partial<Share> = {}): Share {
  return {
    id: 'sh1',
    sessionId: 's1',
    subjectRef: 'user:default/bob',
    createdBy: 'user:default/jane',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...partial,
  };
}

const note = (seq: number, text = `n${seq}`) =>
  item(seq, { kind: 'note', text });

const result = (
  seq: number,
  output: unknown,
  extra: {
    message?: string;
    truncated?: boolean;
    status?: 'ok' | 'error';
  } = {},
) =>
  item(seq, {
    kind: 'tool_result',
    callId: `c${seq}`,
    status: extra.status ?? 'ok',
    output: output as never,
    ...(extra.message !== undefined ? { message: extra.message } : {}),
    ...(extra.truncated ? { truncated: true } : {}),
  });

function see(items: Item[], one: Share, now = NOW): Item[] {
  return visibleItems(items, { isOwner: false, share: one }, now);
}

describe('visibleItems', () => {
  it('an owner sees every item and every tool output', () => {
    const items = [
      note(1),
      result(2, { secret: true }, { message: 'full', truncated: true }),
    ];
    expect(visibleItems(items, { isOwner: true }, NOW)).toEqual(items);
  });

  it('a snapshot omits items after up_to_seq and keeps the item at up_to_seq', () => {
    const items = [note(1), note(2), note(3)];
    expect(see(items, share({ upToSeq: 2 })).map(row => row.seq)).toEqual([
      1, 2,
    ]);
  });

  it('a live share that has not expired includes every item', () => {
    const items = [note(1), note(2), note(3)];
    const live = share({
      expiresAt: '2026-12-01T00:00:00.000Z',
      outputsUpToSeq: 3,
    });
    expect(see(items, live).map(row => row.seq)).toEqual([1, 2, 3]);
  });

  it('a tool result past outputs_up_to_seq keeps its status and replaces the output with "not shared"', () => {
    const hidden = result(
      2,
      { secret: true },
      {
        message: 'the tool said this',
        truncated: true,
        status: 'error',
      },
    );
    const [seen] = see([hidden], share({ upToSeq: 2, outputsUpToSeq: 1 }));
    expect(seen).toEqual({
      sessionId: 's1',
      seq: 2,
      runId: 'r1',
      createdAt: at(2),
      kind: 'tool_result',
      callId: 'c2',
      status: 'error',
      output: NOT_SHARED_OUTPUT,
    });
    expect(seen).not.toHaveProperty('message');
    expect(seen).not.toHaveProperty('truncated');
    expect(NOT_SHARED_OUTPUT).toBe('not shared');
  });

  it('a redacted denied tool result keeps its fixed deniedReason code', () => {
    const hidden = item(2, {
      kind: 'tool_result',
      callId: 'c2',
      status: 'denied',
      deniedReason: 'hook',
      message: 'Denied by hook: secret detail',
    });
    const [seen] = see([hidden], share({ upToSeq: 2, outputsUpToSeq: 1 }));
    expect(seen).toMatchObject({
      kind: 'tool_result',
      callId: 'c2',
      status: 'denied',
      deniedReason: 'hook',
      output: NOT_SHARED_OUTPUT,
    });
    expect(seen).not.toHaveProperty('message');
  });

  it('a tool call keeps its id and input when the output bound is behind it', () => {
    const call = item(2, {
      kind: 'tool_call',
      callId: 'c2',
      toolId: 'demo:change',
      input: { name: 'secret' },
      schemaHash: 'h',
      policy: 'ask',
      readOnly: false,
      step: 1,
      position: 0,
    });
    expect(see([call], share({ upToSeq: 2, outputsUpToSeq: 1 }))).toEqual([
      call,
    ]);
  });

  it('a null outputs_up_to_seq keeps every tool output in range', () => {
    const items = [result(1, 'one'), result(2, 'two')];
    expect(see(items, share({ upToSeq: 2 }))).toEqual(items);
  });

  it('outputs_up_to_seq 0 leaves every tool result in range as status only', () => {
    const items = [
      result(1, 'one', { message: 'm' }),
      item(2, { kind: 'agent_message', text: 'ok', readUpToSeq: 1 }),
    ];
    const seen = see(items, share({ upToSeq: 2, outputsUpToSeq: 0 }));
    expect(seen[0]).toMatchObject({
      kind: 'tool_result',
      status: 'ok',
      output: 'not shared',
    });
    expect(seen[0]).not.toHaveProperty('message');
    expect(seen[1]).toEqual(items[1]);
  });

  it('a tool result at the bound keeps its output and the next one says not shared', () => {
    const items = [result(2, 'kept'), result(3, 'hidden')];
    const seen = see(items, share({ upToSeq: 3, outputsUpToSeq: 2 }));
    expect(seen[0]).toMatchObject({ seq: 2, output: 'kept' });
    expect(seen[1]).toMatchObject({ seq: 3, output: 'not shared' });
  });

  it('a summary is omitted when its seq or coversUpToSeq is past the output bound', () => {
    const bySeq = item(3, { kind: 'summary', coversUpToSeq: 1, text: 'later' });
    const byCover = item(2, {
      kind: 'summary',
      coversUpToSeq: 4,
      text: 'covers a tool output',
    });
    const kept = item(2, { kind: 'summary', coversUpToSeq: 2, text: 'ok' });
    expect(see([bySeq], share({ upToSeq: 5, outputsUpToSeq: 2 }))).toEqual([]);
    expect(see([byCover], share({ upToSeq: 5, outputsUpToSeq: 2 }))).toEqual(
      [],
    );
    expect(see([kept], share({ upToSeq: 5, outputsUpToSeq: 2 }))).toEqual([
      kept,
    ]);
  });

  it('a reasoning item is left out for a sharee whatever the share, and kept for the owner (D-33)', () => {
    const items = [
      item(1, { kind: 'user_message', text: 'q' }),
      item(2, { kind: 'reasoning', text: 'private', readUpToSeq: 1 }),
      item(3, { kind: 'agent_message', text: 'a', readUpToSeq: 1 }),
    ];
    for (const one of [
      share(),
      share({ upToSeq: 3 }),
      share({ upToSeq: 3, outputsUpToSeq: 3 }),
    ]) {
      expect(see(items, one).map(i => i.seq)).toEqual([1, 3]);
    }
    expect(
      visibleItems(items, { isOwner: true }, NOW).map(i => i.kind),
    ).toEqual(['user_message', 'reasoning', 'agent_message']);
  });

  it('a null output bound keeps summaries in range, and 0 omits every summary', () => {
    const summary = item(1, { kind: 'summary', coversUpToSeq: 1, text: 's' });
    expect(see([summary], share({ upToSeq: 2 }))).toEqual([summary]);
    expect(see([summary], share({ upToSeq: 2, outputsUpToSeq: 0 }))).toEqual(
      [],
    );
  });

  it('user_message, agent_message, approval, tool_started and plan_update stay whole inside the seq range when tool outputs are shared', () => {
    const items: Item[] = [
      item(1, {
        kind: 'user_message',
        text: 'hi',
        page: { path: '/catalog' },
        delivery: 'direct',
        attachments: [
          { id: 'a1', mediaType: 'image/png', name: 'a.png', size: 3 },
        ],
      }),
      item(2, { kind: 'agent_message', text: 'ok', readUpToSeq: 1 }),
      item(3, {
        kind: 'approval',
        callId: 'c1',
        decision: 'allow',
        decidedBy: 'user:default/jane',
      }),
      item(4, { kind: 'tool_started', callId: 'c1' }),
      item(5, {
        kind: 'plan_update',
        plan: { items: [{ text: 'look', status: 'pending' }] },
      }),
      note(6),
    ];
    expect(see(items, share({ upToSeq: 5 }))).toEqual(items.slice(0, 5));
  });

  it('strips approval.page for share viewers so page snapshots do not leak past includeToolOutputs=false', () => {
    const approvalWithPage = item(3, {
      kind: 'approval',
      callId: 'c1',
      decision: 'allow',
      decidedBy: 'user:default/jane',
      page: {
        path: '/catalog/default/component/payments',
        snapshot: 'Private page snapshot',
        data: { secret: 'hidden' },
      },
    });
    const seen = see(
      [approvalWithPage],
      share({ upToSeq: 5, outputsUpToSeq: 0 }),
    );
    expect(seen).toHaveLength(1);
    expect(seen[0]).not.toHaveProperty('page');
    expect(JSON.stringify(seen)).not.toContain('Private page snapshot');
  });

  it('a note past outputs_up_to_seq is left out whole, and one at or before it stays', () => {
    const task = (seq: number) =>
      item(seq, {
        kind: 'note',
        text: 'ai-chat.async-task {"summary":"owner only"}',
      });
    const items = [task(1), task(2), task(3)];
    expect(see(items, share({ upToSeq: 3, outputsUpToSeq: 0 }))).toEqual([]);
    expect(
      see(items, share({ upToSeq: 3, outputsUpToSeq: 2 })).map(row => row.seq),
    ).toEqual([1, 2]);
    expect(
      see(items, share({ outputsUpToSeq: 1 })).map(row => row.seq),
    ).toEqual([1]);
    expect(see(items, share({ upToSeq: 3 })).map(row => row.seq)).toEqual([
      1, 2, 3,
    ]);
  });

  it('strips user_message.page, downgrades entity references, and omits text references past outputsUpToSeq', () => {
    const message = item(1, {
      kind: 'user_message',
      text: 'why does this fail?',
      page: {
        path: '/catalog/default/component/payments',
        entityRef: 'component:default/payments',
        title: 'Payments',
        label: 'Entity page',
        params: { kind: 'component', name: 'payments' },
        actions: ['catalog:read'],
        alerts: ['Database latency spike'],
        dialogs: ['Secret confirmation dialog'],
        snapshot: 'Private owner page snapshot',
        data: { account: 'internal-42' },
      },
      delivery: 'direct',
      references: [
        {
          kind: 'entity',
          entityRef: 'component:default/payments',
          readable: true,
          entity: {
            kind: 'Component',
            namespace: 'default',
            name: 'payments',
            description: 'read with the credentials of the owner',
            owner: 'group:default/finance',
          },
        },
        {
          kind: 'entity',
          entityRef: 'component:default/ledger',
          readable: false,
        },
        {
          kind: 'text',
          text: 'stack trace the owner pasted',
          title: 'Error',
          url: 'https://example.com/logs/1',
        },
      ],
      attachments: [
        { id: 'a1', mediaType: 'image/png', name: 'a.png', size: 3 },
      ],
    });
    const items = [message, result(2, { secret: true }, { message: 'm' })];
    for (const bound of [
      share({ upToSeq: 2, outputsUpToSeq: 0 }),
      share({ outputsUpToSeq: 0 }),
    ]) {
      const seen = see(items, bound);
      expect(seen[0]).not.toHaveProperty('page');
      expect(seen[0]).toMatchObject({
        kind: 'user_message',
        text: 'why does this fail?',
        delivery: 'direct',
        attachments: [
          { id: 'a1', mediaType: 'image/png', name: 'a.png', size: 3 },
        ],
        references: [
          {
            kind: 'entity',
            entityRef: 'component:default/payments',
            readable: false,
          },
          {
            kind: 'entity',
            entityRef: 'component:default/ledger',
            readable: false,
          },
        ],
      });
      const serialized = JSON.stringify(seen[0]);
      expect(serialized).not.toContain('Private owner page snapshot');
      expect(serialized).not.toContain('internal-42');
      expect(serialized).not.toContain('Database latency spike');
      expect(serialized).not.toContain('Secret confirmation dialog');
      expect(serialized).not.toContain(
        'read with the credentials of the owner',
      );
      expect(serialized).not.toContain('stack trace the owner pasted');
      expect(seen[1]).toMatchObject({ output: NOT_SHARED_OUTPUT });
    }
  });

  it('keeps user_message page and references at or before outputsUpToSeq and masks messages after it in a live share', () => {
    const before = item(1, {
      kind: 'user_message',
      text: 'before cutoff',
      page: {
        path: '/catalog/default/component/public',
        snapshot: 'Before cutoff snapshot',
      },
      references: [
        {
          kind: 'entity',
          entityRef: 'component:default/public',
          readable: true,
          entity: {
            kind: 'Component',
            namespace: 'default',
            name: 'public',
            description: 'visible before cutoff',
          },
        },
        { kind: 'text', text: 'visible snippet' },
      ],
    });
    const after = item(3, {
      kind: 'user_message',
      text: 'after cutoff',
      page: {
        path: '/catalog/default/component/private',
        snapshot: 'After cutoff snapshot',
      },
      references: [{ kind: 'text', text: 'hidden snippet after cutoff' }],
    });
    const seen = see(
      [before, item(2, { kind: 'agent_message', text: 'ok' }), after],
      share({ outputsUpToSeq: 2 }),
    );
    expect(seen[0]).toEqual(before);
    expect(seen[2]).not.toHaveProperty('page');
    expect(seen[2]).not.toHaveProperty('references');
    expect(JSON.stringify(seen[2])).not.toContain('After cutoff snapshot');
    expect(JSON.stringify(seen[2])).not.toContain(
      'hidden snippet after cutoff',
    );
  });

  it('after expires_at the share freezes at the last item created at or before that time', () => {
    const expiry = '2026-01-02T00:00:00.000Z';
    const items = [
      item(1, { kind: 'note', text: 'a' }, '2026-01-01T00:00:00.000Z'),
      item(2, { kind: 'note', text: 'b' }, expiry),
      item(3, { kind: 'note', text: 'c' }, '2026-01-03T00:00:00.000Z'),
    ];
    const frozen = see(
      items,
      share({ expiresAt: expiry }),
      '2026-01-02T00:00:00.001Z',
    );
    expect(frozen.map(row => row.seq)).toEqual([1, 2]);
  });

  it('an instant equal to expires_at is not expired yet', () => {
    const expiry = '2026-01-02T00:00:00.000Z';
    const items = [
      item(1, { kind: 'note', text: 'a' }, '2026-01-01T00:00:00.000Z'),
      item(2, { kind: 'note', text: 'b' }, '2026-01-03T00:00:00.000Z'),
    ];
    expect(
      see(items, share({ expiresAt: expiry }), expiry).map(row => row.seq),
    ).toEqual([1, 2]);
  });

  it('a snapshot that has also expired uses the smaller seq cap', () => {
    const expiry = '2026-01-02T00:00:00.000Z';
    const later = '2026-01-02T00:00:00.001Z';
    const items = [
      item(1, { kind: 'note', text: 'a' }, '2026-01-01T00:00:00.000Z'),
      item(2, { kind: 'note', text: 'b' }, expiry),
      item(3, { kind: 'note', text: 'c' }, '2026-01-03T00:00:00.000Z'),
      item(4, { kind: 'note', text: 'd' }, '2026-01-04T00:00:00.000Z'),
    ];
    expect(
      see(items, share({ upToSeq: 4, expiresAt: expiry }), later).map(
        row => row.seq,
      ),
    ).toEqual([1, 2]);
    expect(
      see(items, share({ upToSeq: 1, expiresAt: expiry }), later).map(
        row => row.seq,
      ),
    ).toEqual([1]);
  });

  it('tool outputs still use outputs_up_to_seq after expiry', () => {
    const expiry = '2026-01-02T00:00:00.000Z';
    const items = [
      result(1, 'kept'),
      item(
        2,
        {
          kind: 'tool_result',
          callId: 'c2',
          status: 'ok',
          output: 'hidden',
        },
        expiry,
      ),
    ];
    items[0] = item(
      1,
      { kind: 'tool_result', callId: 'c1', status: 'ok', output: 'kept' },
      '2026-01-01T00:00:00.000Z',
    );
    const seen = see(
      items,
      share({ expiresAt: expiry, outputsUpToSeq: 1 }),
      '2026-01-03T00:00:00.000Z',
    );
    expect(seen.map(row => row.seq)).toEqual([1, 2]);
    expect(seen[0]).toMatchObject({ output: 'kept' });
    expect(seen[1]).toMatchObject({ output: 'not shared' });
  });

  it('a share with no expires_at is never frozen by time', () => {
    const items = [note(1), note(2)];
    expect(see(items, share(), '2099-01-01T00:00:00.000Z')).toEqual(items);
  });

  it('does not change the items it was given', () => {
    const hidden = result(
      2,
      { secret: true },
      { message: 'full', truncated: true },
    );
    const items = [hidden];
    const before = JSON.stringify(items);
    const seen = see(items, share({ upToSeq: 2, outputsUpToSeq: 1 }));
    expect(JSON.stringify(items)).toBe(before);
    expect(seen[0]).not.toBe(items[0]);
    const owned = [note(1)];
    const ownedSeen = visibleItems(owned, { isOwner: true }, NOW);
    (ownedSeen[0] as { text: string }).text = 'changed';
    expect(owned[0]).toMatchObject({ text: 'n1' });
  });

  it('several active shares are the union of their ranges', () => {
    const items = [
      result(1, 'one'),
      result(2, 'two'),
      result(3, 'three'),
      note(4),
    ];
    const narrow = share({
      id: 'a',
      upToSeq: 2,
      outputsUpToSeq: 1,
    });
    const wider = share({ id: 'b', upToSeq: 3 });
    const revoked = share({
      id: 'c',
      upToSeq: 4,
      revokedAt: '2026-03-01T00:00:00.000Z',
    });
    const combined = effectiveShare([narrow, revoked, wider], items, NOW);
    expect(combined).toMatchObject({ upToSeq: 3, outputsUpToSeq: 3 });
    expect(combined).not.toHaveProperty('expiresAt');
    expect(combined).not.toHaveProperty('revokedAt');
    const seen = visibleItems(items, { isOwner: false, share: combined! }, NOW);
    expect(seen.map(row => row.seq)).toEqual([1, 2, 3]);
    expect(seen[2]).toMatchObject({ output: 'three' });

    const live = share({ id: 'd', outputsUpToSeq: 1 });
    const withLive = effectiveShare([narrow, live], items, NOW);
    expect(withLive).not.toHaveProperty('upToSeq');
    expect(withLive).toMatchObject({ outputsUpToSeq: 1 });
    expect(
      visibleItems(items, { isOwner: false, share: withLive! }, NOW).map(
        row => row.seq,
      ),
    ).toEqual([1, 2, 3]);

    expect(effectiveShare([revoked], items, NOW)).toBeUndefined();
  });

  it('a snapshot with no output bound and a live share do not open later outputs', () => {
    const items = [
      result(1, 'one'),
      result(2, 'two'),
      result(3, 'three'),
      result(4, 'four'),
      result(6, 'six'),
    ];
    const snapshot = share({ id: 'snap', upToSeq: 3 });
    const live = share({ id: 'live', outputsUpToSeq: 4 });
    expect(see([result(6, 'six')], snapshot)[0]).toBeUndefined();
    expect(see(items, live)[4]).toMatchObject({
      seq: 6,
      output: NOT_SHARED_OUTPUT,
    });
    const combined = effectiveShare([snapshot, live], items, NOW);
    expect(combined).not.toHaveProperty('upToSeq');
    expect(combined).toMatchObject({ outputsUpToSeq: 4 });
    const seen = visibleItems(items, { isOwner: false, share: combined! }, NOW);
    expect(seen.map(row => row.seq)).toEqual([1, 2, 3, 4, 6]);
    expect(seen[4]).toMatchObject({ seq: 6, output: NOT_SHARED_OUTPUT });
    const later = item(7, {
      kind: 'summary',
      coversUpToSeq: 6,
      text: 'later tool output',
    });
    expect(
      visibleItems(
        [...items, later],
        { isOwner: false, share: combined! },
        NOW,
      ).map(row => row.seq),
    ).toEqual([1, 2, 3, 4, 6]);
  });

  it('two snapshots with different output bounds do not open outputs past either share alone', () => {
    const items = [result(3, 'three'), result(4, 'four'), result(6, 'six')];
    const openToThree = share({ id: 'a', upToSeq: 3 });
    const closedToSix = share({ id: 'b', upToSeq: 6, outputsUpToSeq: 0 });
    const combined = effectiveShare([openToThree, closedToSix], items, NOW);
    expect(combined).toMatchObject({ upToSeq: 6, outputsUpToSeq: 3 });
    const seen = visibleItems(items, { isOwner: false, share: combined! }, NOW);
    expect(seen.map(row => row.seq)).toEqual([3, 4, 6]);
    expect(seen[0]).toMatchObject({ output: 'three' });
    expect(seen[1]).toMatchObject({ output: NOT_SHARED_OUTPUT });
    expect(seen[2]).toMatchObject({ output: NOT_SHARED_OUTPUT });
  });

  it('an expiry freezes the union and does not drop the read by itself', () => {
    const expiry = '2026-01-01T00:00:02.000Z';
    const items = [note(1), note(2), note(3), note(4)];
    const expiredLive = share({
      id: 'a',
      expiresAt: expiry,
      outputsUpToSeq: 1,
    });
    const laterSnapshot = share({ id: 'b', upToSeq: 4 });
    const combined = effectiveShare(
      [expiredLive, laterSnapshot],
      items,
      '2026-02-01T00:00:00.000Z',
    );
    expect(combined).toMatchObject({ upToSeq: 4, outputsUpToSeq: 4 });
    expect(combined).not.toHaveProperty('expiresAt');
    expect(
      visibleItems(items, { isOwner: false, share: combined! }, NOW).map(
        row => row.seq,
      ),
    ).toEqual([1, 2, 3, 4]);
  });
});
