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

import fc from 'fast-check';
import type { Item } from '@kwkevinchan/ai-chat-harness';
import { updatedShareScope, type Share } from './share';
import { NOT_SHARED_OUTPUT, visibleItems } from './visibility';

const SEED = 20261209;
const NOW = '2026-01-02T00:00:00.000Z';

function buildItem(seq: number, kindIdx: number): Item {
  const base = {
    seq,
    sessionId: 'sess-prop',
    createdAt: `2026-01-01T00:00:${String(seq % 60).padStart(2, '0')}.000Z`,
  };
  switch (kindIdx % 6) {
    case 0:
      return { ...base, kind: 'user_message', text: `u-${seq}` };
    case 1:
      return { ...base, kind: 'agent_message', text: `a-${seq}` };
    case 2:
      return {
        ...base,
        kind: 'tool_result',
        callId: `c-${seq}`,
        status: 'ok',
        output: { secret: `tool-secret-${seq}` },
        message: `detail-${seq}`,
      };
    case 3:
      return { ...base, kind: 'note', text: `note-secret-${seq}` };
    case 4:
      return {
        ...base,
        kind: 'summary',
        coversUpToSeq: Math.max(1, seq - 1),
        text: `summary-secret-${seq}`,
      };
    default:
      return { ...base, kind: 'reasoning', text: `private-reasoning-${seq}` };
  }
}

describe('share visibility & scope patch property-based invariants', () => {
  it('never leaks reasoning, notes, summaries, or tool outputs past outputsUpToSeq/upToSeq', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 5 }), {
          minLength: 1,
          maxLength: 30,
        }),
        fc.integer({ min: 0, max: 35 }),
        fc.option(fc.integer({ min: 0, max: 35 }), { nil: undefined }),
        (kinds, outputsUpToSeq, upToSeq) => {
          const items: Item[] = kinds.map((k, idx) => buildItem(idx + 1, k));
          const share: Share = {
            id: 'sh-1',
            sessionId: 'sess-prop',
            subjectRef: 'user:default/bob',
            createdBy: 'user:default/alice',
            createdAt: '2026-01-01T00:00:00.000Z',
            outputsUpToSeq,
            ...(upToSeq !== undefined ? { upToSeq } : {}),
          };

          const visible = visibleItems(items, { isOwner: false, share }, NOW);

          const violations: string[] = [];
          for (const item of visible) {
            if (item.kind === 'reasoning') {
              violations.push(`seq ${item.seq}: leaked reasoning item`);
            }
            if (upToSeq !== undefined && item.seq > upToSeq) {
              violations.push(`seq ${item.seq} > upToSeq ${upToSeq}`);
            }
            if (
              (item.kind === 'note' || item.kind === 'summary') &&
              item.seq > outputsUpToSeq
            ) {
              violations.push(
                `seq ${item.seq} (${item.kind}) > outputsUpToSeq ${outputsUpToSeq}`,
              );
            }
            if (item.kind === 'tool_result' && item.seq > outputsUpToSeq) {
              if (item.output !== NOT_SHARED_OUTPUT) {
                violations.push(`seq ${item.seq}: tool_result output leaked`);
              }
              if (item.message !== undefined) {
                violations.push(`seq ${item.seq}: tool_result message leaked`);
              }
            }
          }
          expect(violations).toEqual([]);
        },
      ),
      { seed: SEED, numRuns: 150 },
    );
  });

  it('never widens outputsUpToSeq when disabling includeLaterToolOutputs across repeated PATCHes', () => {
    fc.assert(
      fc.property(
        fc.option(fc.integer({ min: 0, max: 100 }), { nil: undefined }),
        fc.array(fc.integer({ min: 0, max: 200 }), {
          minLength: 1,
          maxLength: 10,
        }),
        (initialBound, patchSeqs) => {
          let current = {
            ...(initialBound !== undefined
              ? { outputsUpToSeq: initialBound }
              : {}),
          };
          for (const atSeq of patchSeqs) {
            const prevBound =
              current.outputsUpToSeq ?? Number.POSITIVE_INFINITY;
            const next = updatedShareScope(
              current,
              { includeLaterToolOutputs: false },
              atSeq,
            );
            const nextBound = next.outputsUpToSeq ?? Number.POSITIVE_INFINITY;
            expect(nextBound).toBeLessThanOrEqual(prevBound);
            expect(nextBound).toBeLessThanOrEqual(atSeq);
            current = next;
          }
        },
      ),
      { seed: SEED, numRuns: 150 },
    );
  });
});
