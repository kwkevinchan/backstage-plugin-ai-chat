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
} from './markdownChunker';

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
});
