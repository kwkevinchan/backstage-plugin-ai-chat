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
  isRepoMemoryStale,
  matchesRepoMemoryGlob,
  parseRepoMemoryFile,
} from './repoMemoryParser';

describe('repoMemoryParser', () => {
  it('parses valid frontmatter, enforces 180-day exclusive staleness, and rejects invalid files', () => {
    const today = new Date('2026-12-15T00:00:00Z');

    // Exactly 180 days before 2026-12-15 is 2026-06-18 -> NOT stale.
    expect(isRepoMemoryStale('2026-06-18', today)).toBe(false);
    // 181 days before 2026-12-15 is 2026-06-17 -> stale.
    expect(isRepoMemoryStale('2026-06-17', today)).toBe(true);

    const parsed = parseRepoMemoryFile(
      '.ai-chat/memory/payments-deploy.md',
      [
        '---',
        'title: Payments Deploy Notes',
        'paths:',
        '  - src/payments/**',
        '  - deploy/*.yaml',
        'last_verified: 2026-06-17',
        '---',
        '',
        'Always run db migrations before rolling pods.',
      ].join('\n'),
      today,
    );

    expect(parsed).toEqual({
      name: 'payments-deploy.md',
      title: 'Payments Deploy Notes',
      paths: ['src/payments/**', 'deploy/*.yaml'],
      lastVerified: '2026-06-17',
      body: 'Always run db migrations before rolling pods.',
      stale: true,
    });

    // Rejects missing last_verified or traversal path glob.
    expect(
      parseRepoMemoryFile(
        'bad.md',
        '---\npaths: ["../secret/**"]\nlast_verified: 2026-12-01\n---\nbody',
        today,
      ),
    ).toBeUndefined();
    expect(
      parseRepoMemoryFile(
        'Uppercase.md',
        '---\npaths: ["**"]\nlast_verified: 2026-12-01\n---\nbody',
        today,
      ),
    ).toBeUndefined();
  });

  it('matches simple globs (*, **, ?), trailing slash as /**, and dir/** matching dir itself', () => {
    expect(
      matchesRepoMemoryGlob('src/payments/**', 'src/payments/a/b.ts'),
    ).toBe(true);
    expect(matchesRepoMemoryGlob('src/payments/**', 'src/payments')).toBe(true);
    expect(matchesRepoMemoryGlob('src/', 'src/a.ts')).toBe(true);
    expect(matchesRepoMemoryGlob('src/', 'src')).toBe(true);
    expect(matchesRepoMemoryGlob('src/payments/**', 'src/billing/a.ts')).toBe(
      false,
    );
    expect(matchesRepoMemoryGlob('deploy/*.yaml', 'deploy/prod.yaml')).toBe(
      true,
    );
    expect(matchesRepoMemoryGlob('deploy/*.yaml', 'deploy/sub/prod.yaml')).toBe(
      false,
    );

    // Inline scalar paths + BOM stripping.
    const withBom = parseRepoMemoryFile(
      'bom.md',
      '\uFEFF---\npaths: src/\nlast_verified: 2026-12-01\n---\nBOM body',
      new Date('2026-12-15T00:00:00Z'),
    );
    expect(withBom?.paths).toEqual(['src/']);
  });
});
