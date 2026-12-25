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
  MAX_PORTAL_BYTES,
  MAX_PORTAL_NAME_LENGTH,
  MAX_PORTAL_PAGES,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { portalSummaryOf, sanitizePortalSummary } from './portal';

const page = (path: string, title = 'A page') => ({ title, path });

describe('sanitizePortalSummary', () => {
  it('leaves out what is not valid and cleans names', () => {
    expect(
      sanitizePortalSummary({
        title: 'My\u0000 portal',
        plugins: [{ id: 'a'.repeat(200) }, { title: 'no id' }, 'text'],
        pages: [
          page('/ok', 'Line\nbreak'),
          page('relative'),
          page('//other.example'),
          page('/\\other.example'),
          page('/with blank'),
          page(`/${'x'.repeat(300)}`),
          { path: '/untitled' },
        ],
        entityTabs: 'none',
      }),
    ).toEqual({
      title: 'My portal',
      plugins: [{ id: 'a'.repeat(MAX_PORTAL_NAME_LENGTH) }],
      pages: [
        { title: 'Linebreak', path: '/ok' },
        { title: '/untitled', path: '/untitled' },
      ],
      entityTabs: [],
    });
  });

  it('keeps at most the limit of entries', () => {
    const pages = Array.from({ length: 150 }, (_, i) => page(`/p${i}`));
    expect(sanitizePortalSummary({ pages })?.pages).toHaveLength(
      MAX_PORTAL_PAGES,
    );
  });

  it('gives undefined for what has nothing', () => {
    expect(sanitizePortalSummary('text')).toBeUndefined();
    expect(sanitizePortalSummary({ pages: [] })).toBeUndefined();
  });
});

describe('portalSummaryOf', () => {
  it('gives the default pages without a list of the client', () => {
    expect(portalSummaryOf(undefined, 'Configured').title).toBe('Configured');
    expect(portalSummaryOf(undefined).pages.map(p => p.path)).toEqual([
      '/catalog',
      '/docs',
      '/ai-chat',
    ]);
  });

  it('takes the title of the configuration over the one of the client', () => {
    const sent = { title: 'Client', pages: [page('/a')] };
    expect(portalSummaryOf(sent, 'Configured').title).toBe('Configured');
    expect(portalSummaryOf(sent).title).toBe('Client');
  });

  it('cuts a long list to the size limit and says so', () => {
    const pages = Array.from({ length: 100 }, (_, i) =>
      page(`/${'x'.repeat(150)}${i}`, 'y'.repeat(100)),
    );
    const summary = portalSummaryOf({ pages });
    expect(summary.truncated).toBe(true);
    expect(summary.pages.length).toBeGreaterThan(0);
    expect(
      new TextEncoder().encode(JSON.stringify(summary)).length,
    ).toBeLessThanOrEqual(MAX_PORTAL_BYTES);
  });
});
