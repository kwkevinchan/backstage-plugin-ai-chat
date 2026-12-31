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

import { mockServices } from '@backstage/backend-test-utils';
import { ResponseError } from '@backstage/errors';
import {
  LOAD_TOOLS_TOOL_ID,
  type ToolDescriptor,
} from '@kwkevinchan/ai-chat-harness';
import { schemaHashOf } from './schemaHash';
import {
  SchemaChecker,
  limitToolResult,
  toolErrorMessage,
  toolOutputLimitsOf,
  warnUnsafeAllows,
} from './toolGuard';

function tool(id: string, inputSchema: object): ToolDescriptor {
  return {
    id,
    description: id,
    inputSchema: inputSchema as ToolDescriptor['inputSchema'],
    schemaHash: schemaHashOf(inputSchema as never),
    readOnly: true,
  };
}

describe('SchemaChecker with schemas from an outside server', () => {
  const evil = tool('mcp:evil', {
    type: 'object',
    properties: { text: { type: 'string', pattern: '^(a+)+$' } },
  });

  it('does not run a pattern that backtracks without bound', () => {
    const checker = new SchemaChecker({ untrustedSchemas: true });
    const started = Date.now();
    // 40 `a` and a `!`: the pattern would need about 2^40 steps.
    const result = checker.check(evil, { text: `${'a'.repeat(40)}!` });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(result).toEqual({ valid: true });
  });

  it('still enforces a safe pattern and the rest of the schema', () => {
    const checker = new SchemaChecker({ untrustedSchemas: true });
    const safe = tool('mcp:safe', {
      type: 'object',
      properties: { id: { type: 'string', pattern: '^[a-z]+$' } },
      required: ['id'],
    });
    expect(checker.check(safe, { id: 'abc' })).toEqual({ valid: true });
    expect(checker.check(safe, { id: 'ABC' }).valid).toBe(false);
    expect(checker.check(safe, {}).valid).toBe(false);
  });

  it('cannot check a schema nested far too deep', () => {
    let deep: Record<string, unknown> = { type: 'string' };
    for (let i = 0; i < 80; i += 1) deep = { items: deep };
    const checker = new SchemaChecker({ untrustedSchemas: true });
    expect(
      checker.check(
        tool('mcp:deep', { type: 'object', properties: { deep } }),
        {},
      ).valid,
    ).toBe(false);
  });

  it('keeps at most 256 compiled schemas and compiles an evicted one again', () => {
    const checker = new SchemaChecker({ untrustedSchemas: true });
    const tools = Array.from({ length: 300 }, (_, index) =>
      tool(`mcp:t${index}`, {
        type: 'object',
        properties: { [`p${index}`]: { type: 'string' } },
        required: [`p${index}`],
      }),
    );
    for (const item of tools) checker.check(item, {});
    const cache = (checker as unknown as { validators: Map<string, unknown> })
      .validators;
    expect(cache.size).toBe(256);
    expect(checker.check(tools[0], {}).valid).toBe(false);
    expect(checker.check(tools[0], { p0: 'x' })).toEqual({ valid: true });
  });
});

describe('limitToolResult', () => {
  it('leaves a short output and an output with no untrusted marker as before', () => {
    const short = { status: 'ok' as const, output: { a: 1 } };
    expect(limitToolResult(short, { maxChars: 100, redact: [] })).toBe(short);
    const cut = limitToolResult(
      { status: 'ok', output: 'x'.repeat(500) },
      { maxChars: 100, redact: [] },
    );
    expect(cut.truncated).toBe(true);
    expect(JSON.stringify(cut.output).length).toBeLessThanOrEqual(100);
  });

  it('keeps the installation limit and no redaction for built-in load_tools', () => {
    expect(
      toolOutputLimitsOf(
        LOAD_TOOLS_TOOL_ID,
        [{ pattern: '*', maxOutputChars: 500, redact: ['secret'] }],
        20000,
      ),
    ).toEqual({ maxChars: 20000, redact: [] });
  });
});

describe('warnUnsafeAllows', () => {
  it('explains the actual reason for non-read-only, egress, and combined tools, once per id', async () => {
    const logger = mockServices.logger.mock();
    const tools: ToolDescriptor[] = [
      { ...tool('svc:restart', {}), readOnly: false },
      { ...tool('web:fetch', {}), readOnly: true, egress: true },
      { ...tool('web:post', {}), readOnly: false, egress: true },
    ];
    const settings = {
      catalog: {
        toolsets: async () => [],
        policy: async () => ({
          byTool: {
            'svc:restart': 'allow' as const,
            'web:fetch': 'allow' as const,
            'web:post': 'allow' as const,
          },
        }),
      },
      logger,
      enabledToolsets: async () => undefined,
      maxOutputChars: 1000,
    };
    const warned = new Set<string>();

    await warnUnsafeAllows(tools, settings, warned, 'action');
    await warnUnsafeAllows(tools, settings, warned, 'action');

    expect(logger.warn).toHaveBeenCalledTimes(3);
    expect(logger.warn).toHaveBeenNthCalledWith(
      1,
      'aiChat.policy sets svc:restart to allow, but the action is not marked read-only; it still asks for approval',
    );
    expect(logger.warn).toHaveBeenNthCalledWith(
      2,
      'aiChat.policy sets web:fetch to allow, but the action is in an egress toolset; it still asks for approval',
    );
    expect(logger.warn).toHaveBeenNthCalledWith(
      3,
      'aiChat.policy sets web:post to allow, but the action is not marked read-only and is in an egress toolset; it still asks for approval',
    );
  });
});

describe('toolErrorMessage', () => {
  it('unwraps body.error.message from a structured 4xx ResponseError', async () => {
    const error = await ResponseError.fromResponse(
      new Response(
        JSON.stringify({
          error: {
            name: 'NotAllowedError',
            message:
              'Connect OpenProject on the entity OpenProject tab and try again.',
          },
          response: { statusCode: 403 },
        }),
        {
          status: 403,
          statusText: 'Forbidden',
          headers: { 'content-type': 'application/json' },
        },
      ),
    );
    expect(toolErrorMessage(error)).toBe(
      'Connect OpenProject on the entity OpenProject tab and try again.',
    );
  });

  it('unwraps a named custom 5xx ResponseError', async () => {
    const error = await ResponseError.fromResponse(
      new Response(
        JSON.stringify({
          error: {
            name: 'UpstreamUnavailableError',
            message: 'Upstream service could not be read',
          },
          response: { statusCode: 502 },
        }),
        {
          status: 502,
          statusText: 'Bad Gateway',
          headers: { 'content-type': 'application/json' },
        },
      ),
    );
    expect(toolErrorMessage(error)).toBe('Upstream service could not be read');
  });

  it('keeps the status line for a generic 500 Error and for a non-JSON HTML body', async () => {
    const generic500 = await ResponseError.fromResponse(
      new Response(
        JSON.stringify({
          error: { name: 'Error', message: 'internal SQL details' },
          response: { statusCode: 500 },
        }),
        {
          status: 500,
          statusText: 'Internal Server Error',
          headers: { 'content-type': 'application/json' },
        },
      ),
    );
    expect(toolErrorMessage(generic500)).toBe(
      'Request failed with 500 Internal Server Error',
    );

    const html403 = await ResponseError.fromResponse(
      new Response('<html><body>nginx 403</body></html>', {
        status: 403,
        statusText: 'Forbidden',
        headers: { 'content-type': 'text/html' },
      }),
    );
    expect(toolErrorMessage(html403)).toBe('Request failed with 403 Forbidden');
  });

  it('falls back to error.message when body.error.message is blank, and handles plain values', async () => {
    const blank = await ResponseError.fromResponse(
      new Response(
        JSON.stringify({
          error: { name: 'NotAllowedError', message: '   ' },
          response: { statusCode: 403 },
        }),
        {
          status: 403,
          statusText: 'Forbidden',
          headers: { 'content-type': 'application/json' },
        },
      ),
    );
    expect(toolErrorMessage(blank)).toBe('Request failed with 403 Forbidden');
    expect(toolErrorMessage(new Error('plain failure'))).toBe('plain failure');
    expect(toolErrorMessage('raw string')).toBe('raw string');
  });
});
