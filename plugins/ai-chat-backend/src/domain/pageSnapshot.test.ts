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

  it('redacts secrets and caps alerts, dialogs, params, label, and data', () => {
    const token = ['sk', '1234567890abcdefghijklmnop'].join('-');
    const sanitized = sanitizePageContext(
      {
        path: '/acme/deploys/42',
        label: `Deploy with ${token}`,
        params: { env: 'prod', note: `api_key=super_secret_12345` },
        actions: ['acme:get-deploy', 'acme:get-deploy', 'acme:get-logs'],
        alerts: [
          `Failed with ${token}`,
          `Failed with ${token}`,
          ...Array.from({ length: 15 }, (_, i) => `Alert ${i}`),
        ],
        dialogs: [
          `Confirm password="my-secret-password"`,
          ...Array.from({ length: 8 }, (_, i) => `Dialog ${i}`),
        ],
        data: { nested: { secret: token }, ok: true },
      },
      { enabled: true, maxChars: 6000 },
    );

    expect(sanitized?.label).toBe(`Deploy with ${REDACTED}`);
    expect(sanitized?.params?.env).toBe('prod');
    expect(sanitized?.params?.note).toContain(REDACTED);
    expect(sanitized?.params?.note).not.toContain('super_secret_12345');
    expect(sanitized?.actions).toEqual(['acme:get-deploy', 'acme:get-logs']);
    expect(sanitized?.alerts?.length).toBe(10);
    expect(sanitized?.alerts?.[0]).toBe(`Failed with ${REDACTED}`);
    expect(sanitized?.dialogs?.length).toBe(5);
    expect(sanitized?.dialogs?.[0]).toContain(REDACTED);
    expect(sanitized?.dialogs?.[0]).not.toContain('my-secret-password');
    expect(sanitized?.data).toEqual({
      nested: { secret: REDACTED },
      ok: true,
    });
  });

  it('strips alerts, dialogs, and data when pageSnapshot is disabled', () => {
    const sanitized = sanitizePageContext(
      {
        path: '/acme/deploys/42',
        title: 'Deploy 42',
        alerts: ['Error banner'],
        dialogs: ['Confirm modal'],
        data: { draft: 'secret' },
      },
      { enabled: false, maxChars: 6000 },
    );

    expect(sanitized).toEqual({ path: '/acme/deploys/42' });
  });

  it('redacts values under sensitive key names in data and params and constructs objects safely', () => {
    const keySecret = ['sk', '9876543210abcdefghijklmnop'].join('-');
    const rawData = JSON.parse(
      '{"password":"dummy-password-1","apiKey":"dummy-api-key-1","clientSecret":"dummy-client-secret-1","nested":{"accessToken":"dummy-token-1","authorization":"Basic ZHVtbXk=","safeField":"keep-me"},"__proto__":{"polluted":true}}',
    );
    const sanitized = sanitizePageContext(
      {
        path: '/custom/wizard',
        params: {
          password: 'dummy-param-password',
          apiKey: 'dummy-param-key',
          stage: 'canary',
        },
        data: Object.assign(rawData, { [`key-${keySecret}`]: 'visible' }),
      },
      { enabled: true, maxChars: 6000 },
    );

    expect(sanitized?.params).toEqual({
      password: REDACTED,
      apiKey: REDACTED,
      stage: 'canary',
    });
    expect(sanitized?.data).toMatchObject({
      password: REDACTED,
      apiKey: REDACTED,
      clientSecret: REDACTED,
      nested: {
        accessToken: REDACTED,
        authorization: REDACTED,
        safeField: 'keep-me',
      },
      [`key-${REDACTED}`]: 'visible',
    });
    expect(
      Object.getPrototypeOf(sanitized?.data as Record<string, unknown>),
    ).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
