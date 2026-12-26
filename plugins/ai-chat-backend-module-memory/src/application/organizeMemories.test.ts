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

import type { MemoryRecord } from '../domain/memory';
import { computeMemoryRevision } from '../domain/memory';
import {
  LlmMemoryOrganizer,
  MemoryOrganizeUnavailableError,
} from './organizeMemories';

function makeRecord(
  overrides: Partial<MemoryRecord> & { id: string; content: string },
): MemoryRecord {
  return {
    userRef: 'user:default/alice',
    source: 'stated',
    kind: 'long_term',
    pinned: false,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    lastUsedAt: new Date('2026-01-02T00:00:00.000Z'),
    useCount: 1,
    mergedFromIds: [],
    ...overrides,
  };
}

describe('LlmMemoryOrganizer', () => {
  it('sends numbered items without real IDs, prioritizes least-recently-used under char cap, and maps valid changes', async () => {
    const mOld = makeRecord({
      id: 'secret-uuid-old',
      content: 'Owns payments service',
      source: 'stated',
      kind: 'long_term',
      pinned: true,
      lastUsedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    const mMid = makeRecord({
      id: 'secret-uuid-mid',
      content: 'Owns payments and billing services',
      source: 'inferred',
      kind: 'short_term',
      pinned: false,
      lastUsedAt: new Date('2026-01-02T00:00:00.000Z'),
    });
    const mNew = makeRecord({
      id: 'secret-uuid-new',
      content: 'A'.repeat(100),
      source: 'stated',
      kind: 'long_term',
      pinned: false,
      lastUsedAt: new Date('2026-01-10T00:00:00.000Z'),
    });

    let capturedSystem = '';
    let capturedPrompt = '';
    const organizer = new LlmMemoryOrganizer({
      maxPromptChars: 80, // Only mOld + mMid fit; mNew is skipped.
      textGenerator: {
        generateText: jest.fn(async input => {
          capturedSystem = input.system;
          capturedPrompt = input.prompt;
          return JSON.stringify({
            changes: [
              {
                type: 'merge',
                sources: [1, 2],
                content: 'Owns payments and billing services',
                reason: 'Duplicate ownership notes',
              },
            ],
          });
        }),
      },
    });

    const preview = await organizer.preview([mNew, mMid, mOld]);
    expect(capturedSystem).toMatch(/untrusted data/i);
    expect(capturedSystem).toMatch(/NEVER translate/i);
    expect(capturedPrompt).toContain('[1]');
    expect(capturedPrompt).toContain('[2]');
    expect(capturedPrompt).not.toContain('secret-uuid-old');
    expect(capturedPrompt).not.toContain('secret-uuid-mid');
    expect(capturedPrompt).not.toContain('secret-uuid-new');

    expect(preview).toEqual({
      considered: 2,
      total: 3,
      changes: [
        {
          type: 'merge',
          content: 'Owns payments and billing services',
          reason: 'Duplicate ownership notes',
          result: { source: 'inferred', kind: 'long_term', pinned: true },
          sources: [
            {
              id: 'secret-uuid-old',
              revision: computeMemoryRevision(mOld.content),
              content: mOld.content,
              source: 'stated',
              kind: 'long_term',
              pinned: true,
            },
            {
              id: 'secret-uuid-mid',
              revision: computeMemoryRevision(mMid.content),
              content: mMid.content,
              source: 'inferred',
              kind: 'short_term',
              pinned: false,
            },
          ],
        },
      ],
    });
  });

  it('preserves underlying error cause and reason on MemoryOrganizeUnavailableError', async () => {
    const rootCause = new TypeError('socket hang up');
    const organizer = new LlmMemoryOrganizer({
      textGenerator: {
        generateText: jest.fn(async () => {
          throw rootCause;
        }),
      },
    });

    let caught: unknown;
    try {
      await organizer.preview([makeRecord({ id: 'm1', content: 'Note' })]);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(MemoryOrganizeUnavailableError);
    expect((caught as MemoryOrganizeUnavailableError).reason).toBe(
      'model_error',
    );
    expect((caught as Error & { cause?: unknown }).cause).toBe(rootCause);
  });

  it('drops invalid suggestions individually while keeping valid suggestions', async () => {
    const m1 = makeRecord({ id: 'm1', content: 'First memory' });
    const m2 = makeRecord({ id: 'm2', content: 'Second memory' });
    const m3 = makeRecord({ id: 'm3', content: 'Verbose third memory note' });
    const m4 = makeRecord({ id: 'm4', content: 'Fourth redundant memory' });
    const m5 = makeRecord({ id: 'm5', content: 'Fifth unchanged memory' });

    const organizer = new LlmMemoryOrganizer({
      textGenerator: {
        generateText: jest.fn(async () =>
          JSON.stringify({
            changes: [
              // Invalid: unknown number 99
              { type: 'delete', sources: [99], reason: 'missing' },
              // Invalid: merge with only 1 source
              {
                type: 'merge',
                sources: [1],
                content: 'Merged single',
                reason: 'too few',
              },
              // Invalid: empty or whitespace-only content
              {
                type: 'merge',
                sources: [1, 2],
                content: '',
                reason: 'empty merge',
              },
              {
                type: 'rewrite',
                sources: [3],
                content: '   \n\t  ',
                reason: 'blank rewrite',
              },
              // Invalid: content > 500 chars
              {
                type: 'rewrite',
                sources: [3],
                content: 'x'.repeat(501),
                reason: 'too long',
              },
              // Invalid: rewrite identical to original
              {
                type: 'rewrite',
                sources: [5],
                content: 'Fifth unchanged memory',
                reason: 'no-op',
              },
              // Valid merge using 1 and 2
              {
                type: 'merge',
                sources: [1, 2],
                content: 'Combined first and second',
                reason: 'Same topic',
              },
              // Invalid: overlaps already-used number 1
              {
                type: 'delete',
                sources: [1],
                reason: 'duplicate usage',
              },
              // Valid rewrite using 3
              {
                type: 'rewrite',
                sources: [3],
                content: 'Concise third memory',
                reason: 'Shortened',
              },
              // Valid delete using 4
              {
                type: 'delete',
                sources: [4],
                reason: 'Redundant',
              },
            ],
          }),
        ),
      },
    });

    const preview = await organizer.preview([m1, m2, m3, m4, m5]);
    expect(preview.considered).toBe(5);
    expect(preview.total).toBe(5);
    expect(preview.changes).toHaveLength(3);
    expect(preview.changes.map(c => c.type)).toEqual([
      'merge',
      'rewrite',
      'delete',
    ]);
    expect(preview.changes[0]).toMatchObject({
      type: 'merge',
      content: 'Combined first and second',
      result: { source: 'stated', kind: 'long_term' },
    });
    expect(preview.changes[1]).toMatchObject({
      type: 'rewrite',
      content: 'Concise third memory',
    });
    expect(preview.changes[2]).toMatchObject({
      type: 'delete',
      reason: 'Redundant',
    });
  });

  it('throws MemoryOrganizeUnavailableError on truncated JSON, missing changes array, or model failure', async () => {
    const memories = [
      makeRecord({ id: 'm1', content: 'Memory one' }),
      makeRecord({ id: 'm2', content: 'Memory two' }),
    ];

    const badOutputs = [
      // Truncated JSON containing a complete inner object — must NOT silently succeed!
      '{"changes":[{"type":"delete","sources":[1],"reason":"dup"},{"type":"merge","sources":[2',
      // Valid JSON missing `changes` array
      '{"items":[]}',
      '{}',
      // Empty response
      '',
      // Plain prose
      'Sorry, I cannot organize these memories.',
    ];

    for (const raw of badOutputs) {
      const organizer = new LlmMemoryOrganizer({
        textGenerator: {
          generateText: jest.fn(async () => raw),
        },
      });
      await expect(organizer.preview(memories)).rejects.toThrow(
        MemoryOrganizeUnavailableError,
      );
    }

    const failingOrganizer = new LlmMemoryOrganizer({
      textGenerator: {
        generateText: jest.fn(async () => {
          throw new Error('Request timed out');
        }),
      },
    });
    await expect(failingOrganizer.preview(memories)).rejects.toThrow(
      MemoryOrganizeUnavailableError,
    );
  });
});
