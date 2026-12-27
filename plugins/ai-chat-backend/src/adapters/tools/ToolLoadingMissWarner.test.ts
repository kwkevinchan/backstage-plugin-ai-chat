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
import { ToolLoadingMissWarner } from './ToolLoadingMissWarner';

describe('ToolLoadingMissWarner', () => {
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
