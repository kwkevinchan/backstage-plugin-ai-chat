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

import type { JsonObject, ToolDescriptor } from '../../domain';
import { searchTools, tokenizeForToolSearch } from './toolSearch';

function tool(
  id: string,
  options: {
    title?: string;
    description?: string;
    summary?: string;
    inputSchema?: JsonObject;
  } = {},
): ToolDescriptor {
  return {
    id,
    ...(options.title !== undefined && { title: options.title }),
    description: options.description ?? `Runs ${id}`,
    ...(options.summary !== undefined && { summary: options.summary }),
    inputSchema: options.inputSchema ?? { type: 'object', properties: {} },
    schemaHash: `hash:${id}`,
    readOnly: true,
  };
}

describe('toolSearch', () => {
  it('tokenizes camelCase, snake_case, kebab-case, colons, and CJK unigrams/bigrams', () => {
    expect(tokenizeForToolSearch('github:createPullRequest_v2-beta')).toEqual([
      'github',
      'create',
      'pull',
      'request',
      'v2',
      'beta',
    ]);

    const cjk = tokenizeForToolSearch('部署回滾');
    expect(cjk).toEqual(['部', '部署', '署', '署回', '回', '回滾', '滾']);
  });

  it('ranks fields by weight: id > title > description > parameter name > parameter description', () => {
    const candidates = [
      tool('svc:op_param_desc', {
        title: 'Generic operation',
        description: 'Does a generic task.',
        inputSchema: {
          type: 'object',
          properties: {
            target: {
              type: 'string',
              description: 'Identifier of the rollback target.',
            },
          },
        },
      }),
      tool('svc:op_param_name', {
        title: 'Generic operation',
        description: 'Does a generic task.',
        inputSchema: {
          type: 'object',
          properties: {
            rollbackRevision: {
              type: 'string',
              description: 'Target revision.',
            },
          },
        },
      }),
      tool('svc:op_desc', {
        title: 'Generic operation',
        description: 'Triggers a rollback of the deployment.',
      }),
      tool('svc:op_title', {
        title: 'Rollback deployment',
        description: 'Updates a cluster resource.',
      }),
      tool('svc:rollback_release', {
        title: 'Release helper',
        description: 'Updates a cluster resource.',
      }),
    ];

    const ranked = searchTools('rollback', candidates, 10).map(t => t.id);
    expect(ranked).toEqual([
      'svc:rollback_release',
      'svc:op_title',
      'svc:op_desc',
      'svc:op_param_name',
      'svc:op_param_desc',
    ]);
  });

  it('matches Chinese queries across title, description, and parameter descriptions', () => {
    const candidates = [
      tool('ops:restart', {
        title: '重啟服務',
        description: '重新啟動指定環境的微服務。',
      }),
      tool('ops:audit', {
        title: '查詢稽核紀錄',
        description: '讀取資料庫變更日誌。',
        inputSchema: {
          type: 'object',
          properties: {
            env: { type: 'string', description: '目標部署環境名稱' },
          },
        },
      }),
      tool('billing:invoice', {
        title: 'List invoices',
        description: 'Lists monthly invoices.',
      }),
    ];

    const hits = searchTools('重啟微服務', candidates, 5).map(t => t.id);
    expect(hits[0]).toBe('ops:restart');
    expect(hits).not.toContain('billing:invoice');

    const paramHits = searchTools('部署環境', candidates, 5).map(t => t.id);
    expect(paramHits).toContain('ops:audit');
  });

  it('breaks equal scores deterministically by tool id and handles empty/edge inputs', () => {
    const tied = [
      tool('z:deploy_job', { description: 'Deploy job.' }),
      tool('a:deploy_job', { description: 'Deploy job.' }),
      tool('m:deploy_job', { description: 'Deploy job.' }),
    ];

    expect(searchTools('deploy', tied, 5).map(t => t.id)).toEqual([
      'a:deploy_job',
      'm:deploy_job',
      'z:deploy_job',
    ]);
    expect(searchTools('deploy', tied, 2).map(t => t.id)).toEqual([
      'a:deploy_job',
      'm:deploy_job',
    ]);
    expect(searchTools('', tied, 5)).toEqual([]);
    expect(searchTools('   ', tied, 5)).toEqual([]);
    expect(searchTools('deploy', [], 5)).toEqual([]);
    expect(searchTools('deploy', tied, 0)).toEqual([]);
    expect(searchTools('nonexistent_xyz_token', tied, 5)).toEqual([]);
  });
});
