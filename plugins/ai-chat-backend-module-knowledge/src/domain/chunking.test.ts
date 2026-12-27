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
  chunkMarkdownDocument,
  chunkTechDocsSearchIndex,
  estimateTokens,
} from './chunking';

describe('markdownChunker', () => {
  it('builds heading paths, ignores fenced code headings, and splits large sections into ~256-token chunks while keeping parentContent', () => {
    const longParagraphA = Array.from(
      { length: 90 },
      (_, i) => `alpha-word-${i}`,
    ).join(' ');
    const longParagraphB = Array.from(
      { length: 90 },
      (_, i) => `beta-word-${i}`,
    ).join(' ');

    const markdown = [
      '# Service A',
      '',
      'Overview text.',
      '',
      '## Deploy',
      '',
      '### Rollback',
      '',
      longParagraphA,
      '',
      longParagraphB,
      '',
      '```bash',
      '# not a heading',
      'kubectl rollout undo',
      '```',
    ].join('\n');

    const chunks = chunkMarkdownDocument({
      docRef: 'techdocs:component:default/service-a/index',
      entityRef: 'component:default/service-a',
      sourceType: 'techdocs',
      title: 'Service A',
      markdown,
      chunkTokenLimit: 256,
    });

    const rollbackChunks = chunks.filter(
      c => c.headingPath === 'Service A > Deploy > Rollback',
    );
    expect(rollbackChunks.length).toBeGreaterThanOrEqual(2);
    for (const chunk of rollbackChunks) {
      expect(chunk.content.startsWith('Service A > Deploy > Rollback')).toBe(
        true,
      );
      expect(estimateTokens(chunk.content)).toBeLessThanOrEqual(300);
      expect(chunk.parentContent).toContain('alpha-word-0');
      expect(chunk.parentContent).toContain('beta-word-89');
      expect(chunk.parentContent).toContain('kubectl rollout undo');
    }

    expect(chunks.some(c => c.headingPath.includes('not a heading'))).toBe(
      false,
    );
  });

  it('chunks MkDocs TechDocs search_index.json entries per page and section', () => {
    const chunks = chunkTechDocsSearchIndex({
      entityRef: 'component:default/payments',
      title: 'Payments Docs',
      entries: [
        {
          location: 'deploy/',
          title: 'Deploy',
          text: 'Overview of payments deployment.',
        },
        {
          location: 'deploy/#rollback',
          title: 'Rollback',
          text: 'Use kubectl rollout undo.',
        },
      ],
    });

    expect(chunks).toHaveLength(2);
    expect(chunks[0].docRef).toBe('techdocs:component:default/payments/deploy');
    expect(chunks[1].headingPath).toBe('Deploy > Rollback');
    expect(chunks[1].parentContent).toBe('Use kubectl rollout undo.');
  });

  it('takes TechDocs entries whose fields are missing or not strings', () => {
    const chunks = chunkTechDocsSearchIndex({
      entityRef: 'component:default/payments',
      title: 'Payments Docs',
      entries: [
        { location: 'deploy/', title: 'Deploy', text: 'Overview.' },
        { location: 'deploy/#empty', title: 'Empty' },
        { location: 'deploy/#untitled', title: 7, text: 'No title.' },
        { title: 'Lost', text: 'No location.' },
      ] as never,
    });

    expect(chunks.map(c => [c.docRef, c.headingPath, c.content])).toEqual([
      [
        'techdocs:component:default/payments/deploy',
        'Deploy',
        expect.stringContaining('Overview.'),
      ],
      [
        'techdocs:component:default/payments/deploy',
        'Deploy',
        expect.stringContaining('No title.'),
      ],
      [
        'techdocs:component:default/payments/index',
        'Lost',
        expect.stringContaining('No location.'),
      ],
    ]);
  });

  it('produces unique sectionIds and chunk IDs for colliding duplicate and numbered headings', () => {
    const mdOrderA = [
      '# Doc',
      '',
      '## Example',
      'First body.',
      '',
      '## Example',
      'Second body.',
      '',
      '## Example 2',
      'Third body.',
    ].join('\n');
    const chunksA = chunkMarkdownDocument({
      docRef: 'catalog:component:default/dup-a',
      entityRef: 'component:default/dup-a',
      sourceType: 'catalog',
      title: 'Doc',
      markdown: mdOrderA,
    });
    expect(new Set(chunksA.map(c => c.sectionId)).size).toBe(chunksA.length);
    expect(new Set(chunksA.map(c => c.id)).size).toBe(chunksA.length);

    const mdOrderB = [
      '# Doc',
      '',
      '## Example',
      'First body.',
      '',
      '## Example 2',
      'Second body.',
      '',
      '## Example',
      'Third body.',
    ].join('\n');
    const chunksB = chunkMarkdownDocument({
      docRef: 'catalog:component:default/dup-b',
      entityRef: 'component:default/dup-b',
      sourceType: 'catalog',
      title: 'Doc',
      markdown: mdOrderB,
    });
    expect(new Set(chunksB.map(c => c.sectionId)).size).toBe(chunksB.length);
    expect(new Set(chunksB.map(c => c.id)).size).toBe(chunksB.length);

    const techdocsChunks = chunkTechDocsSearchIndex({
      entityRef: 'component:default/dup-td',
      title: 'Guide',
      entries: [
        { location: 'guide/', title: 'Guide', text: 'Intro' },
        { location: 'guide/#ex-1', title: 'Example', text: 'First' },
        { location: 'guide/#ex-2', title: 'Example', text: 'Second' },
        { location: 'guide/#ex-3', title: 'Example 2', text: 'Third' },
      ],
    });
    expect(new Set(techdocsChunks.map(c => c.sectionId)).size).toBe(
      techdocsChunks.length,
    );
    expect(new Set(techdocsChunks.map(c => c.id)).size).toBe(
      techdocsChunks.length,
    );
  });

  it('keeps long CJK paragraphs within chunkTokenLimit', () => {
    const longCjk = '系統架構設計與部署維運手冊說明。'.repeat(125); // 2,000 CJK chars
    const chunks = chunkMarkdownDocument({
      docRef: 'techdocs:component:default/cjk/index',
      entityRef: 'component:default/cjk',
      sourceType: 'techdocs',
      title: '手冊',
      markdown: `# 總覽\n\n${longCjk}`,
      chunkTokenLimit: 256,
    });

    expect(chunks.length).toBeGreaterThanOrEqual(8);
    for (const chunk of chunks) {
      expect(estimateTokens(chunk.content)).toBeLessThanOrEqual(256);
    }
    const reassembled = chunks
      .map(c => c.content.replace(/^總覽\n\n/, ''))
      .join('');
    expect(reassembled).toContain(longCjk.slice(0, 100));
    expect(reassembled).toContain(longCjk.slice(-100));
  });

  it('includes chunkTokenLimit in contentHash so changing the limit triggers re-chunking', () => {
    const md = '# Service\n\nSome content for chunking.';
    const a = chunkMarkdownDocument({
      docRef: 'catalog:component:default/svc',
      entityRef: 'component:default/svc',
      sourceType: 'catalog',
      title: 'Service',
      markdown: md,
      chunkTokenLimit: 256,
    });
    const b = chunkMarkdownDocument({
      docRef: 'catalog:component:default/svc',
      entityRef: 'component:default/svc',
      sourceType: 'catalog',
      title: 'Service',
      markdown: md,
      chunkTokenLimit: 128,
    });
    expect(a[0].contentHash).not.toBe(b[0].contentHash);

    const tdA = chunkTechDocsSearchIndex({
      entityRef: 'component:default/svc',
      title: 'Service',
      entries: [{ location: 'index/', title: 'Index', text: 'Body text.' }],
      chunkTokenLimit: 256,
    });
    const tdB = chunkTechDocsSearchIndex({
      entityRef: 'component:default/svc',
      title: 'Service',
      entries: [{ location: 'index/', title: 'Index', text: 'Body text.' }],
      chunkTokenLimit: 128,
    });
    expect(tdA[0].contentHash).not.toBe(tdB[0].contentHash);
  });

  it('caps chunk IDs at 512 characters deterministically without collisions', () => {
    const longDocRef = `techdocs:component:default/${'service-'.repeat(
      40,
    )}page`;
    const headingA = `Section ${'alpha-'.repeat(50)}one`;
    const headingB = `Section ${'alpha-'.repeat(50)}two`;

    const chunks = chunkMarkdownDocument({
      docRef: longDocRef,
      entityRef: 'component:default/long-svc',
      sourceType: 'techdocs',
      title: 'Long Doc',
      markdown: `# ${headingA}\n\nFirst body.\n\n# ${headingB}\n\nSecond body.`,
    });

    expect(chunks).toHaveLength(2);
    for (const chunk of chunks) {
      expect(chunk.id.length).toBeLessThanOrEqual(512);
    }
    expect(chunks[0].id).not.toBe(chunks[1].id);

    // Deterministic across runs.
    const repeat = chunkMarkdownDocument({
      docRef: longDocRef,
      entityRef: 'component:default/long-svc',
      sourceType: 'techdocs',
      title: 'Long Doc',
      markdown: `# ${headingA}\n\nFirst body.\n\n# ${headingB}\n\nSecond body.`,
    });
    expect(repeat.map(c => c.id)).toEqual(chunks.map(c => c.id));
  });

  it('does not split a UTF-16 surrogate pair at the 512-char truncation boundary', () => {
    // For chunkIndex 0, suffix is `~<32 hex>#0` (35 code units), so
    // prefixBudget is 512 - 35 = 477. Placing a non-BMP character (length 2)
    // starting at index 476 puts its high surrogate at index 476 and its low
    // surrogate at index 477.
    const prefix = 'a'.repeat(476);
    const nonBmpDocRef = `${prefix}🚀${'b'.repeat(60)}`;
    const chunks = chunkMarkdownDocument({
      docRef: nonBmpDocRef,
      entityRef: 'component:default/emoji-svc',
      sourceType: 'techdocs',
      title: 'Emoji Doc',
      markdown: '# Overview\n\nBody text.',
    });

    expect(chunks).toHaveLength(1);
    const { id } = chunks[0];
    expect(id).toContain('~');
    expect(id.length).toBeLessThanOrEqual(512);
    // Must be well-formed UTF-16 with no lone high or low surrogates.
    expect(Buffer.from(id, 'utf8').toString('utf8')).toBe(id);
    for (let i = 0; i < id.length; i += 1) {
      const code = id.charCodeAt(i);
      expect(code >= 0xd800 && code <= 0xdfff).toBe(false);
    }
  });
});
