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

// This test reads the stylesheet; it runs in Node, never in a browser.
// eslint-disable-next-line no-restricted-imports
import { readFileSync } from 'fs';
// eslint-disable-next-line no-restricted-imports
import { resolve } from 'path';

describe('chat.module.css layout invariants', () => {
  const css = readFileSync(resolve(__dirname, './chat.module.css'), 'utf8');

  it('aligns composer card width with the centered message column by compensating for dock horizontal padding', () => {
    expect(css).toMatch(
      /\.chat-composer-dock\s*\{[^}]*max-width:\s*calc\(\s*var\(--chat-column-max-width,\s*820px\)\s*\+\s*2\s*\*\s*var\(--bui-space-4\)\s*\)/s,
    );
    expect(css).toMatch(
      /\.panel-body\s+\.chat-composer-dock\s*\{[^}]*max-width:\s*calc\(\s*var\(--chat-column-max-width,\s*820px\)\s*\+\s*2\s*\*\s*var\(--bui-space-3\)\s*\)/s,
    );
  });

  it('keeps conversation row actions visible on touch devices without hover', () => {
    expect(css).toMatch(
      /@media\s*\(hover:\s*none\)\s*\{\s*\.chat-conversation-actions\s*\{[^}]*opacity:\s*1\s*;/s,
    );
  });

  it('anchors the Share button at the top-right of the session toolbar when Toolsets expands', () => {
    expect(css).toMatch(
      /\.session-toolbar\s*\{[^}]*align-items:\s*flex-start\s*;/s,
    );
    expect(css).toMatch(
      /\.session-toolbar-actions\s*\{[^}]*margin-left:\s*auto\s*;[^}]*flex-shrink:\s*0\s*;/s,
    );
  });

  it('scopes absolute sr-only elements inside .chat-timeline so long conversations do not create an outer scrollbar', () => {
    expect(css).toMatch(
      /\.chat-timeline\s*\{[^}]*position:\s*relative\s*;[^}]*overflow-y:\s*auto\s*;/s,
    );
  });

  it('caps .delegation-region height with independent scrolling and pins card action buttons to the bottom', () => {
    expect(css).toMatch(
      /\.delegation-region\s*\{[^}]*max-height:\s*min\(32vh,\s*360px\)\s*;[^}]*overflow-y:\s*auto\s*;/s,
    );
    expect(css).toMatch(
      /\.delegation-card\s*>\s*\.delegation-card-actions\s*\{[^}]*position:\s*sticky\s*;[^}]*bottom:\s*0\s*;/s,
    );
  });

  it('scrolls only the conversation lists of the sidebar, not the whole sidebar', () => {
    expect(css).toMatch(/\n\.chat-sidebar\s*\{[^}]*overflow:\s*hidden\s*;/s);
    expect(css).toMatch(
      /\.chat-sidebar-body\s*\{[^}]*flex:\s*1\s*;[^}]*min-height:\s*0\s*;[^}]*overflow-y:\s*auto\s*;/s,
    );
    expect(css).toMatch(/\.chat-sidebar-list\s*\{[^}]*flex-shrink:\s*0\s*;/s);
  });

  it('exposes the message typography as --ai-chat-* custom properties', () => {
    expect(css).toMatch(
      /font-size:\s*var\(--ai-chat-message-font-size,\s*var\(--bui-font-size-3\)\)/,
    );
    expect(css).toMatch(
      /line-height:\s*var\(--ai-chat-message-line-height,\s*1\.75\)/,
    );
    expect(css).toMatch(
      /line-height:\s*var\(--ai-chat-message-line-height,\s*1\.55\)/,
    );
    expect(css).toMatch(
      /letter-spacing:\s*var\(--ai-chat-message-letter-spacing,\s*normal\)/,
    );
    expect(css).toMatch(
      /margin:\s*var\(--ai-chat-markdown-paragraph-gap,\s*0\.8em\)\s+0/,
    );
    expect(css).toMatch(
      /font-size:\s*var\(--ai-chat-markdown-inline-code-font-size,\s*0\.88em\)/,
    );
  });

  it('keeps fenced code blocks free of the inline code styles', () => {
    expect(css).toMatch(
      /\.chat-markdown pre code\s*\{\s*padding:\s*0;\s*border:\s*0;\s*background:\s*transparent;\s*font-size:\s*inherit;\s*\}/,
    );
  });
});
