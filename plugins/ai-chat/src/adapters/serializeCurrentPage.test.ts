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

  it('extracts title, visible-excerpt note, open dialogs, alerts, headings, tables, logs, and main content', () => {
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
    expect(result.snapshot).toContain(
      '[Visible page excerpt only; unselected tabs or collapsed panels may not appear.]',
    );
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

  it('gives each section an independent quota so huge tables do not starve logs or content, and rolls over unused budget', () => {
    const tableRows = Array.from(
      { length: 120 },
      (_, i) => `<tr><td>service-${i}</td><td>${'detail '.repeat(8)}</td></tr>`,
    ).join('');
    document.body.innerHTML = `
      <main>
        <h1>Deployment Overview</h1>
        <table><tbody>${tableRows}</tbody></table>
        <pre>ERROR: pod crash loop detected on payments-api</pre>
        <p>Runbook owner: platform-sre. Escalate to #payments-oncall.</p>
      </main>
    `;

    const budgeted = serializeCurrentPage({ maxChars: 2400 });
    expect(budgeted.snapshot).toBeDefined();
    expect(budgeted.snapshot!.length).toBeLessThanOrEqual(2400);
    expect(budgeted.snapshot).toContain('## Tables');
    expect(budgeted.snapshot).toContain('## Logs & Code');
    expect(budgeted.snapshot).toContain(
      'ERROR: pod crash loop detected on payments-api',
    );
    expect(budgeted.snapshot).toContain('## Content');
    expect(budgeted.snapshot).toContain('Runbook owner: platform-sre');

    // Rollover test: when only Content exists, unused quotas from empty sections
    // roll over so a 4,200-char article fits completely inside maxChars=6000.
    const longArticle = `${'Paragraph content about release procedure. '.repeat(
      90,
    )}END_MARKER`;
    document.body.innerHTML = `<main><p>${longArticle}</p></main>`;
    const rolled = serializeCurrentPage({ maxChars: 6000 });
    expect(rolled.snapshot).toContain('END_MARKER');
    expect(rolled.snapshot).not.toContain('[truncated]');
  });

  it('preserves safe relative and http(s) link URLs as markdown and drops unsafe, anchor, duplicate, or overlong URLs', () => {
    const longUrl = `https://docs.example.com/${'a'.repeat(210)}`;
    document.body.innerHTML = `
      <main>
        <p>See <a href="/catalog/default/component/orders">Orders Service</a> and
           <a href="https://docs.example.com/runbooks/orders">Runbook</a> and
           <a href="http://status.internal/health">Health</a>.</p>
        <p>Unsafe:
           <a href="#top">Back to top</a>
           <a href="javascript:alert(1)">Click JS</a>
           <a href="data:text/html,hi">Data Link</a>
           <a href="mailto:ops@example.com">Email Ops</a>
           <a href="//evil.example/phish">Proto Relative</a>
           <a href="${longUrl}">Overlong Link</a>
           <a href="https://example.com/same">https://example.com/same</a>
        </p>
      </main>
    `;

    const result = serializeCurrentPage({ maxChars: 6000 });
    expect(result.snapshot).toContain(
      '[Orders Service](/catalog/default/component/orders)',
    );
    expect(result.snapshot).toContain(
      '[Runbook](https://docs.example.com/runbooks/orders)',
    );
    expect(result.snapshot).toContain(
      '[Health](http://status.internal/health)',
    );
    // Unsafe / anchor / overlong links keep visible text only without URLs
    expect(result.snapshot).toContain('Back to top');
    expect(result.snapshot).not.toContain('(#top)');
    expect(result.snapshot).toContain('Click JS');
    expect(result.snapshot).not.toMatch(/javascript:/i);
    expect(result.snapshot).toContain('Data Link');
    expect(result.snapshot).not.toContain('data:text/html');
    expect(result.snapshot).toContain('Email Ops');
    expect(result.snapshot).not.toContain('mailto:');
    expect(result.snapshot).toContain('Proto Relative');
    expect(result.snapshot).not.toContain('//evil.example');
    expect(result.snapshot).toContain('Overlong Link');
    expect(result.snapshot).not.toContain(longUrl);
    // Duplicate URL matching link text is not repeated as [url](url)
    expect(result.snapshot).toContain('https://example.com/same');
    expect(result.snapshot).not.toContain(
      '[https://example.com/same](https://example.com/same)',
    );
  });

  it('recursively traverses open Shadow DOM (e.g. TechDocs) while respecting exclusion rules', () => {
    document.body.innerHTML = `
      <main>
        <div id="techdocs-host"></div>
        <div id="ignored-host" data-ai-chat-ignore="true"></div>
        <div id="chat-host" data-ai-chat-root="true"></div>
      </main>
    `;

    const host = document.getElementById('techdocs-host')!;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <article>
        <h1>TechDocs API Guide</h1>
        <div role="alert">Deprecated v1 endpoint</div>
        <p>Read the <a href="/docs/default/component/orders/auth">Auth Guide</a>.</p>
        <input type="password" value="shadow-password-secret" />
        <div data-ai-chat-ignore="true">Ignored inside shadow</div>
      </article>
    `;

    const ignoredHost = document.getElementById('ignored-host')!;
    ignoredHost.attachShadow({ mode: 'open' }).innerHTML =
      '<p>Must never appear from ignored host shadow</p>';

    const chatHost = document.getElementById('chat-host')!;
    chatHost.attachShadow({ mode: 'open' }).innerHTML =
      '<p>Must never appear from ai-chat root shadow</p>';

    const result = serializeCurrentPage({ maxChars: 6000 });
    expect(result.snapshot).toContain('## Headings');
    expect(result.snapshot).toContain('- h1: TechDocs API Guide');
    expect(result.snapshot).toContain('## Alerts & Errors');
    expect(result.snapshot).toContain('Deprecated v1 endpoint');
    expect(result.snapshot).toContain(
      '[Auth Guide](/docs/default/component/orders/auth)',
    );
    expect(result.snapshot).not.toContain('shadow-password-secret');
    expect(result.snapshot).not.toContain('Ignored inside shadow');
    expect(result.snapshot).not.toContain('ignored host shadow');
    expect(result.snapshot).not.toContain('ai-chat root shadow');
  });

  it('captures alertdialog, aria-modal, and non-navigation MUI drawers while excluding AI Chat and ignored drawers', () => {
    document.body.innerHTML = `
      <main><p>Main workflow summary</p></main>
      <div role="alertdialog"><p>Confirm destructive retry</p></div>
      <div aria-modal="true"><p>Modal payload inspector</p></div>
      <div class="MuiDrawer-paper"><p>Workflow event drawer details</p></div>
      <nav><div class="MuiDrawer-paper"><p>Sidebar nav links should not be dialog</p></div></nav>
      <div data-ai-chat-root="true">
        <div class="MuiDrawer-paper"><p>AI chat drawer must stay excluded</p></div>
      </div>
      <div data-ai-chat-ignore="true">
        <div role="alertdialog"><p>Ignored alert dialog</p></div>
      </div>
    `;

    const result = serializeCurrentPage({ maxChars: 6000 });
    expect(result.snapshot).toContain('## Open Dialogs');
    expect(result.snapshot).toContain('Confirm destructive retry');
    expect(result.snapshot).toContain('Modal payload inspector');
    expect(result.snapshot).toContain('Workflow event drawer details');
    expect(result.snapshot).not.toContain(
      'Sidebar nav links should not be dialog',
    );
    expect(result.snapshot).not.toContain('AI chat drawer must stay excluded');
    expect(result.snapshot).not.toContain('Ignored alert dialog');
  });

  it('captures Backstage LogViewer containers and preserves error-keyword lines and tail lines when logs exceed quota', () => {
    const infoLines = Array.from(
      { length: 80 },
      (_, i) =>
        `<div>2026-12-25T10:00:${String(i).padStart(
          2,
          '0',
        )}Z [INFO] processing batch step ${i} with normal status</div>`,
    );
    const allLines = [
      ...infoLines.slice(0, 35),
      '<div>2026-12-25T10:00:35Z [ERROR] upstream payment gateway returned 503</div>',
      ...infoLines.slice(35, 70),
      '<div>2026-12-25T10:01:10Z TimeoutError: activity chargeCard timed out after 30s</div>',
      '<div>    at HttpClient.send (/app/src/http.ts:42)</div>',
      '<div>    at processTicksAndRejections (node:internal/process/task_queues:95)</div>',
      '<div>Process exited with code 1 (FATAL)</div>',
    ].join('');

    document.body.innerHTML = `
      <main>
        <h1>Build Log</h1>
        <div class="BackstageLogViewer-root" data-testid="log-viewer">${allLines}</div>
        <p>Build footer note</p>
      </main>
    `;

    const result = serializeCurrentPage({ maxChars: 900 });
    expect(result.snapshot).toBeDefined();
    expect(result.snapshot!.length).toBeLessThanOrEqual(900);
    expect(result.snapshot).toContain('## Logs & Code');
    // Preserves mid-log ERROR and tail TimeoutError + FATAL exit rather than only early INFO lines
    expect(result.snapshot).toContain('upstream payment gateway returned 503');
    expect(result.snapshot).toContain('TimeoutError: activity chargeCard');
    expect(result.snapshot).toContain('Process exited with code 1 (FATAL)');
    expect(result.snapshot).toContain('[... omitted ...]');
    expect(result.snapshot).not.toContain('processing batch step 0');
  });

  it('does not leak unslotted light DOM into empty named slots and respects hidden/ignored slots', () => {
    document.body.innerHTML = `<main><div id="shadow-slot-host"></div></main>`;
    const host = document.getElementById('shadow-slot-host')!;
    host.innerHTML = `
      <span slot="visible">Assigned visible text</span>
      <span slot="ignored">Secret inside ignored slot</span>
      <span slot="hidden">Secret inside hidden slot</span>
      <span class="unslotted">Unslotted invisible light DOM</span>
    `;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <section>
        <h2>Shadow Slot Card</h2>
        <p><slot name="visible"></slot></p>
        <p><slot name="empty-badge"></slot></p>
        <p><slot name="ignored" data-ai-chat-ignore="true"></slot></p>
        <p><slot name="hidden" hidden></slot></p>
      </section>
    `;

    const result = serializeCurrentPage({ maxChars: 2000 });
    expect(result.snapshot).toBeDefined();
    expect(result.snapshot).toContain('Shadow Slot Card');
    expect(result.snapshot).toContain('Assigned visible text');
    // Assigned visible text must appear once, not duplicated by empty-badge slot.
    expect(result.snapshot!.split('Assigned visible text').length - 1).toBe(1);
    // Unslotted light DOM and hidden/ignored slot contents must not leak.
    expect(result.snapshot).not.toContain('Unslotted invisible light DOM');
    expect(result.snapshot).not.toContain('Secret inside ignored slot');
    expect(result.snapshot).not.toContain('Secret inside hidden slot');
  });

  it('stops scanning tail log lines early instead of pulling unrelated short top lines into the tail', () => {
    const lines = [
      'TOP_SHORT',
      ...Array.from(
        { length: 400 },
        (_, i) =>
          `2026-12-25T10:00:00Z [INFO] worker heartbeat tick=${String(
            i,
          ).padStart(4, '0')} ok=true`,
      ),
    ];
    document.body.innerHTML = `<main><pre>${lines.join('\n')}</pre></main>`;

    const result = serializeCurrentPage({ maxChars: 500 });
    expect(result.snapshot).toBeDefined();
    expect(result.snapshot!.length).toBeLessThanOrEqual(500);
    expect(result.snapshot).toContain('tick=0399');
    expect(result.snapshot).not.toContain('TOP_SHORT');
  });

  it('preserves the tail of the latest error line when every single log line exceeds the log budget', () => {
    const pad = 'x'.repeat(550);
    const lines = [
      `{"level":"INFO","msg":"startup_first_line","pad":"${pad}"}`,
      `{"level":"INFO","msg":"middle_line","pad":"${pad}"}`,
      `{"level":"ERROR","pad":"${pad}","msg":"fatal_final_error_detail"}`,
    ];
    document.body.innerHTML = `<main><pre>${lines.join('\n')}</pre></main>`;

    const result = serializeCurrentPage({ maxChars: 420 });
    expect(result.snapshot).toBeDefined();
    expect(result.snapshot!.length).toBeLessThanOrEqual(420);
    expect(result.snapshot).toContain('[... omitted ...]');
    expect(result.snapshot).toContain('fatal_final_error_detail');
    expect(result.snapshot).not.toContain('startup_first_line');
  });

  it('captures only title, alerts, and open dialogs in lightweight mode without scanning main content', () => {
    document.title = 'Payments — Catalog';
    document.body.innerHTML = `
      <main>
        <h1>Payments Service</h1>
        <div role="alert">Deployment degraded in us-east-1</div>
        <div role="alert">Deployment degraded in us-east-1</div>
        <table><tr><th>Key</th><td>Secret table body</td></tr></table>
        <pre>Long log output that must not be serialized</pre>
        <p>Detailed paragraph content that lightweight mode skips.</p>
      </main>
      <div role="dialog">Confirm restart modal</div>
      <aside data-ai-chat-root="true">
        <div role="alert">Chat panel internal warning</div>
      </aside>
    `;

    const result = serializeCurrentPage({ mode: 'lightweight' });
    expect(result.title).toBe('Payments — Catalog');
    expect(result.snapshot).toBeUndefined();
    expect(result.alerts).toEqual(['Deployment degraded in us-east-1']);
    expect(result.dialogs).toEqual(['Confirm restart modal']);
  });

  it('returns the alerts and the open dialogs next to the snapshot in full mode', () => {
    document.body.innerHTML = `
      <main>
        <div role="alert">Deployment degraded in us-east-1</div>
      </main>
      <div role="dialog">Confirm restart modal</div>
    `;

    const result = serializeCurrentPage();

    expect(result.snapshot).toContain('Deployment degraded in us-east-1');
    expect(result.alerts).toEqual(['Deployment degraded in us-east-1']);
    expect(result.dialogs).toEqual(['Confirm restart modal']);
  });
});
