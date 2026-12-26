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
import { LOAD_TOOLS_TOOL_ID } from '@kwkevinchan/ai-chat-harness';
import { ConfigAgentCatalog } from '../adapters/backstage/ConfigAgentCatalog';
import { PROPOSE_DELEGATION_TOOL_ID } from '../application/delegation/ProposeDelegationToolGateway';
import { readAiChatConfig } from '.';
import { disabledPromptNotices } from './prompts';
import { ToolLoadingMissWarner } from '../adapters/tools/ToolLoadingMissWarner';
import {
  DEFAULT_MAX_LOAD_TOOLS_OUTPUT_CHARS,
  DEFAULT_MAX_LOADED_TOOLS,
  DEFAULT_TOOL_LOADING_SETTINGS,
  resolveToolLoadingOptions,
} from '../application/toolLoading';
import {
  readModelToolLoadingOverride,
  readToolLoadingSettings,
} from './toolLoading';

function rootConfig(aiChat: Record<string, unknown>) {
  return mockServices.rootConfig({
    data: {
      aiChat: {
        llm: {
          baseUrl: 'http://127.0.0.1:4010/v1',
          model: 'test-model',
        },
        ...aiChat,
      },
    },
  });
}

describe('toolLoadingConfig', () => {
  it('uses sensible defaults when aiChat.toolLoading is omitted', () => {
    const parsed = readAiChatConfig(rootConfig({}));
    expect(parsed.toolLoading).toEqual({
      alwaysLoad: [],
      hints: {},
      maxLoadedTools: DEFAULT_MAX_LOADED_TOOLS,
    });
    expect(parsed.llm.toolLoading).toBeUndefined();
  });

  it('reads global alwaysLoad, colon-keyed hints, maxLoadedTools, and per-model overrides', () => {
    const parsed = readAiChatConfig(
      rootConfig({
        llm: {
          baseUrl: 'http://127.0.0.1:4010/v1',
          model: 'default-model',
          toolLoading: {
            alwaysLoad: ['catalog:get-catalog-entity'],
            maxLoadedTools: 30,
          },
        },
        models: {
          small: {
            baseUrl: 'http://127.0.0.1:4010/v1',
            model: 'small-model',
            toolLoading: {
              alwaysLoad: ['*'],
              maxLoadedTools: 20,
            },
          },
        },
        toolLoading: {
          alwaysLoad: ['temporal:*'],
          hints: {
            acme: 'Internal deployment platform',
            'acme:op_17': 'Restart service in target environment',
          },
          maxLoadedTools: 50,
        },
      }),
    );

    expect(parsed.toolLoading).toEqual({
      alwaysLoad: ['temporal:*'],
      hints: {
        acme: 'Internal deployment platform',
        'acme:op_17': 'Restart service in target environment',
      },
      maxLoadedTools: 50,
    });
    expect(parsed.llm.toolLoading).toEqual({
      alwaysLoad: ['catalog:get-catalog-entity'],
      maxLoadedTools: 30,
    });
    expect(parsed.models.get('small')?.toolLoading).toEqual({
      alwaysLoad: ['*'],
      maxLoadedTools: 20,
    });
  });

  it('rejects invalid alwaysLoad, hints, maxLoadedTools, and unknown keys', () => {
    expect(() =>
      readToolLoadingSettings(
        mockServices.rootConfig({
          data: { toolLoading: { maxLoadedTools: 0 } },
        }),
      ),
    ).toThrow(/1 to 200/);

    expect(() =>
      readToolLoadingSettings(
        mockServices.rootConfig({
          data: { toolLoading: { maxLoadedTools: 201 } },
        }),
      ),
    ).toThrow(/1 to 200/);

    expect(() =>
      readToolLoadingSettings(
        mockServices.rootConfig({
          data: { toolLoading: { hints: { acme: 'x'.repeat(101) } } },
        }),
      ),
    ).toThrow(/at most 100/);

    expect(() =>
      readToolLoadingSettings(
        mockServices.rootConfig({
          data: { toolLoading: { alwaysLoad: [''] } },
        }),
      ),
    ).toThrow(/non-empty string/);

    expect(() =>
      readToolLoadingSettings(
        mockServices.rootConfig({
          data: { toolLoading: { unknownKey: true } },
        }),
      ),
    ).toThrow(/is not a setting/);

    expect(() =>
      readModelToolLoadingOverride(
        mockServices.rootConfig({
          data: { llm: { toolLoading: { hints: { a: 'b' } } } },
        }),
        'llm',
      ),
    ).toThrow(/use alwaysLoad or maxLoadedTools/);
  });

  it('reads aiChat.prompts.toolDirectoryUsage and toolDirectoryNotice and rejects invalid types', () => {
    const ok = readAiChatConfig(
      rootConfig({
        prompts: {
          toolDirectoryUsage: 'Use load_tools to activate tools.',
          toolDirectoryNotice: false,
        },
      }),
    );
    expect(ok.prompts?.toolDirectoryUsage).toBe(
      'Use load_tools to activate tools.',
    );
    expect(ok.prompts?.toolDirectoryNotice).toBe(false);
    expect(disabledPromptNotices(ok.prompts)).toContain(
      'prompts.toolDirectoryNotice',
    );

    // Boolean on toolDirectoryUsage is rejected at startup.
    expect(() =>
      readAiChatConfig(
        rootConfig({
          prompts: { toolDirectoryUsage: false },
        }),
      ),
    ).toThrow();

    // String 'false' on toolDirectoryNotice is rejected at startup.
    expect(() =>
      readAiChatConfig(
        rootConfig({
          prompts: { toolDirectoryNotice: 'false' },
        }),
      ),
    ).toThrow(/must be a boolean/);
  });

  it('replaces global alwaysLoad on per-model override, pins propose_delegation, and falls back when load_tools is denied', () => {
    const global = {
      alwaysLoad: ['catalog:*'],
      hints: { acme: 'Deploy' },
      maxLoadedTools: 40,
    };

    const withOverride = resolveToolLoadingOptions({
      global,
      modelOverride: { alwaysLoad: ['github:*'], maxLoadedTools: 15 },
      policy: {},
      maxToolOutputChars: 12_000,
    });
    expect(withOverride.isAlwaysLoaded('catalog:get')).toBe(false);
    expect(withOverride.isAlwaysLoaded('github:list_issues')).toBe(true);
    expect(withOverride.isAlwaysLoaded(PROPOSE_DELEGATION_TOOL_ID)).toBe(true);
    expect(withOverride.maxLoadedTools).toBe(15);
    expect(withOverride.maxLoadToolsOutputChars).toBe(
      DEFAULT_MAX_LOAD_TOOLS_OUTPUT_CHARS,
    );

    const denied = resolveToolLoadingOptions({
      global: DEFAULT_TOOL_LOADING_SETTINGS,
      policy: { byTool: { [LOAD_TOOLS_TOOL_ID]: 'deny' } },
    });
    expect(denied.isAlwaysLoaded('anything:at-all')).toBe(true);
  });

  it('warns and ignores aiChat.policy.load_tools set to ask', async () => {
    const logger = mockServices.logger.mock();
    const catalog = new ConfigAgentCatalog(
      rootConfig({
        policy: {
          [LOAD_TOOLS_TOOL_ID]: 'ask',
          'demo:write': 'ask',
        },
      }),
      logger,
    );
    const policy = await catalog.policy();
    expect(policy.byTool?.[LOAD_TOOLS_TOOL_ID]).toBeUndefined();
    expect(policy.byTool?.['demo:write']).toBe('ask');
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('aiChat.policy.load_tools'),
    );
  });

  it('warns once per process for unmatched alwaysLoad and hints before filtering, and skips failed MCP prefixes', () => {
    const logger = mockServices.logger.mock();
    const warner = new ToolLoadingMissWarner({
      global: {
        alwaysLoad: [
          'catalog:get',
          'downmcp:*',
          'downmcp:op',
          'downmcp:create_*',
          '*_issue',
          'missing:tool',
          'catalog_other*',
        ],
        hints: {
          catalog: 'Catalog source hint',
          'downmcp:op': 'Down server hint',
          'ghost:op': 'Missing tool hint',
        },
        maxLoadedTools: 40,
      },
      expectMcp: true,
      logger,
    });

    // Actions alone do not warn yet while MCP has not reported.
    warner.reportActions(['catalog:get', 'catalog:list']);
    expect(logger.warn).not.toHaveBeenCalled();

    // MCP reports with downmcp failed: all patterns that could match downmcp
    // (downmcp:*, exact downmcp:op, partial downmcp:create_*, cross-colon *_issue)
    // and downmcp hints are skipped; unrelated unmatched entries warn once.
    warner.reportMcp(['upmcp:ping'], new Set(['downmcp']));
    expect(logger.warn).toHaveBeenCalledTimes(3);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('missing:tool'),
    );
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('catalog_other*'),
    );
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('ghost:op'),
    );
    expect(logger.warn).not.toHaveBeenCalledWith(
      expect.stringContaining('downmcp'),
    );
    expect(logger.warn).not.toHaveBeenCalledWith(
      expect.stringContaining('*_issue'),
    );

    // Repeating reports does not duplicate warnings.
    warner.reportActions(['catalog:get', 'catalog:list']);
    warner.reportMcp(['upmcp:ping'], new Set(['downmcp']));
    expect(logger.warn).toHaveBeenCalledTimes(3);

    // Once downmcp recovers without matching tools, all skipped downmcp entries
    // and *_issue warn once each.
    warner.reportMcp(['upmcp:ping', 'other:tool'], new Set());
    expect(logger.warn).toHaveBeenCalledTimes(8);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('downmcp:*'),
    );
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('"downmcp:op"'),
    );
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('downmcp:create_*'),
    );
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('*_issue'),
    );
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('hints key "downmcp:op"'),
    );
  });
});
