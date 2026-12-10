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

import { redactPageText, sanitizePageContext } from './pageSnapshot';
import { REDACTED } from './toolOutput';

describe('pageSnapshot domain sanitization', () => {
  it('redacts JWTs, Bearer tokens, API keys, PEM private keys, inline secrets, and principal secrets', () => {
    const bearerSecret = ['abcdefghijklm', 'nopqrstuvwxyz123456'].join('');
    const jwtHeader = ['eyJ', 'hbGciOiJIUzI1NiJ9'].join('');
    const jwtToken = [
      jwtHeader,
      ['eyJ', 'zdWIiOiJ1c2VyIn0'].join(''),
      'signature1234567890',
    ].join('.');
    const openAiKey = ['sk', '1234567890abcdefghijklmnop'].join('-');
    const githubToken = ['ghp', '1234567890abcdefghijklmnop'].join('_');
    const awsKey = ['AKIA', '1234567890ABCDEF'].join('');
    const raw = [
      `Error with Authorization: Bearer ${bearerSecret}`,
      `Token ${jwtToken}`,
      `OpenAI key ${openAiKey}`,
      `GitHub ${githubToken}`,
      `AWS ${awsKey}`,
      'password="super-secret-password"',
      'api_key=my_secret_value_123',
      [
        `${'-----BEGIN'} PRIVATE KEY-----`,
        'MIIEvQIBADANBgkqhkiG9w0',
        `${'-----END'} PRIVATE KEY-----`,
      ].join('\n'),
      'Custom principal secret: top-secret-principal-value',
    ].join('\n');

    const cleaned = redactPageText(raw, ['top-secret-principal-value']);

    expect(cleaned).not.toContain(bearerSecret);
    expect(cleaned).not.toContain(jwtHeader);
    expect(cleaned).not.toContain(openAiKey);
    expect(cleaned).not.toContain(githubToken);
    expect(cleaned).not.toContain(awsKey);
    expect(cleaned).not.toContain('super-secret-password');
    expect(cleaned).not.toContain('my_secret_value_123');
    expect(cleaned).not.toContain('MIIEvQIBADANBgkqhkiG9w0');
    expect(cleaned).not.toContain('top-secret-principal-value');
    expect(cleaned).toContain(REDACTED);
  });

  it('strips title and snapshot when pageSnapshot is disabled', () => {
    const sanitized = sanitizePageContext(
      {
        path: '/catalog/default/component/shop',
        entityRef: 'component:default/shop',
        title: 'Shop Service',
        snapshot: '## Alerts\n- CrashLoopBackOff',
      },
      { enabled: false, maxChars: 6000 },
    );

    expect(sanitized).toEqual({
      path: '/catalog/default/component/shop',
      entityRef: 'component:default/shop',
    });
  });

  it('truncates snapshot to configured maxChars with a [truncated] marker', () => {
    const sanitized = sanitizePageContext(
      {
        path: '/temporal/wf-1',
        title: 'Workflow wf-1',
        snapshot: 'A'.repeat(200),
      },
      { enabled: true, maxChars: 50 },
    );

    expect(sanitized?.title).toBe('Workflow wf-1');
    expect(sanitized?.snapshot).toBeDefined();
    expect(sanitized!.snapshot!.length).toBeLessThanOrEqual(50);
    expect(sanitized!.snapshot!.endsWith('\n[truncated]')).toBe(true);
  });
});
