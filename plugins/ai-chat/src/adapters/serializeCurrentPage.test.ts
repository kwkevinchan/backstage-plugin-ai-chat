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

import { serializeCurrentPage } from './serializeCurrentPage';

describe('serializeCurrentPage', () => {
  beforeEach(() => {
    document.title = '';
    document.body.innerHTML = '';
  });

  it('extracts title, open dialogs, alerts, headings, tables, logs, and main content', () => {
    document.title = 'Payments Workflow — Backstage';
    document.body.innerHTML = `
      <main>
        <h1>Workflow wf-payments-42</h1>
        <div role="alert">Activity chargeCard failed with HTTP 502</div>
        <h2>Recent Attempts</h2>
        <table>
          <thead><tr><th>Step</th><th>Status</th></tr></thead>
          <tbody><tr><td>chargeCard</td><td>Failed</td></tr></tbody>
        </table>
        <pre>Error: upstream gateway timeout after 30s</pre>
        <p>Owner team: payments-platform</p>
      </main>
      <div role="dialog">
        <h3>Stack Trace</h3>
        <p>TimeoutError at HttpClient.send</p>
      </div>
    `;

    const result = serializeCurrentPage({ maxChars: 6000 });
    expect(result.title).toBe('Payments Workflow — Backstage');
    expect(result.snapshot).toContain('## Open Dialogs');
    expect(result.snapshot).toContain('TimeoutError at HttpClient.send');
    expect(result.snapshot).toContain('## Alerts & Errors');
    expect(result.snapshot).toContain(
      'Activity chargeCard failed with HTTP 502',
    );
    expect(result.snapshot).toContain('## Headings');
    expect(result.snapshot).toContain('- h1: Workflow wf-payments-42');
    expect(result.snapshot).toContain('## Tables');
    expect(result.snapshot).toContain('| chargeCard | Failed |');
    expect(result.snapshot).toContain('## Logs & Code');
    expect(result.snapshot).toContain(
      'Error: upstream gateway timeout after 30s',
    );
    expect(result.snapshot).toContain('Owner team: payments-platform');
  });

  it('strictly excludes AI Chat containers, data-ai-chat-ignore, password inputs, hidden nodes, script, style, and svg', () => {
    document.title = 'Catalog Entity';
    document.body.innerHTML = `
      <main>
        <h1>Payments Service</h1>
        <input type="password" value="never-capture-password" />
        <div data-ai-chat-ignore="true">Internal ignored secret section</div>
        <div aria-hidden="true">Screen reader hidden text</div>
        <div hidden>HTML hidden text</div>
        <div style="display: none">CSS display none text</div>
        <script>const leak = "script-secret";</script>
        <style>.secret { content: "style-secret"; }</style>
        <svg><text>svg-vector-label</text></svg>
        <p>Visible service description</p>
      </main>
      <aside data-ai-chat-root="true">
        <div role="alert">Previous AI chat transcript must never be captured</div>
      </aside>
    `;

    const result = serializeCurrentPage({ maxChars: 6000 });
    expect(result.snapshot).toContain('Payments Service');
    expect(result.snapshot).toContain('Visible service description');
    expect(result.snapshot).not.toContain('never-capture-password');
    expect(result.snapshot).not.toContain('Internal ignored secret section');
    expect(result.snapshot).not.toContain('Screen reader hidden text');
    expect(result.snapshot).not.toContain('HTML hidden text');
    expect(result.snapshot).not.toContain('CSS display none text');
    expect(result.snapshot).not.toContain('script-secret');
    expect(result.snapshot).not.toContain('style-secret');
    expect(result.snapshot).not.toContain('svg-vector-label');
    expect(result.snapshot).not.toContain(
      'Previous AI chat transcript must never be captured',
    );
  });

  it('truncates snapshot cleanly at maxChars and appends a [truncated] marker', () => {
    document.body.innerHTML = `<main><p>${'Hello world '.repeat(
      200,
    )}</p></main>`;

    const result = serializeCurrentPage({ maxChars: 120 });
    expect(result.snapshot).toBeDefined();
    expect(result.snapshot!.length).toBeLessThanOrEqual(120);
    expect(result.snapshot!.endsWith('\n[truncated]')).toBe(true);
  });

  it('returns empty object when page only contains AI Chat root and no title', () => {
    document.body.innerHTML = `
      <div data-ai-chat-root="true">
        <h1>AI chat</h1>
        <p>Chat message</p>
      </div>
    `;

    expect(serializeCurrentPage({ maxChars: 6000 })).toEqual({});
  });
});
