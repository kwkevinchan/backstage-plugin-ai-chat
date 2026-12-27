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
import { InputError } from '@backstage/errors';
import { readMcpConfig } from './mcp';

const read = (aiChat: Record<string, unknown> = {}) =>
  readMcpConfig(
    mockServices.rootConfig({
      data: {
        aiChat: {
          llm: { baseUrl: 'https://llm.test/v1', model: 'm' },
          ...aiChat,
        },
      },
    }),
  );

function rejected(aiChat: Record<string, unknown>): string {
  try {
    read(aiChat);
  } catch (error) {
    expect(error).toBeInstanceOf(InputError);
    return error instanceof Error ? error.message : '';
  }
  throw new Error('expected the configuration to be rejected');
}

describe('readMcpConfig', () => {
  it('reads no servers when the block is absent', () => {
    expect(read()).toEqual({ boundarySecret: undefined, servers: [] });
  });

  it('reads a Streamable HTTP server and a stdio server and applies the defaults', () => {
    const config = read({
      mcp: { boundarySecret: 'installed-secret' },
      mcpServers: {
        k8s: {
          url: 'https://mcp.example.com/mcp',
          headers: { Authorization: 'Bearer token' },
          allowTools: ['get_*'],
          denyTools: ['delete_*'],
          readOnlyTools: ['get_*'],
        },
        local: {
          command: 'server',
          args: ['--stdio'],
          env: { TOKEN: 'value' },
        },
      },
    });
    expect(config.boundarySecret).toBe('installed-secret');
    expect(config.servers).toEqual([
      {
        id: 'k8s',
        transport: {
          kind: 'http',
          url: 'https://mcp.example.com/mcp',
          headers: { Authorization: 'Bearer token' },
        },
        timeoutMs: 30000,
        prefix: 'k8s',
        allowTools: ['get_*'],
        denyTools: ['delete_*'],
        readOnlyTools: ['get_*'],
        untrustedResults: true,
        onToolChange: 'block',
      },
      {
        id: 'local',
        transport: {
          kind: 'stdio',
          command: 'server',
          args: ['--stdio'],
          env: { TOKEN: 'value' },
        },
        timeoutMs: 30000,
        prefix: 'local',
        denyTools: [],
        readOnlyTools: [],
        untrustedResults: true,
        onToolChange: 'block',
      },
    ]);
  });

  it('treats a blank boundary secret as unset and keeps an explicit prefix and timeout', () => {
    const config = read({
      mcp: { boundarySecret: '' },
      mcpServers: {
        k8s: {
          url: 'http://127.0.0.1/mcp',
          prefix: 'cluster',
          timeoutSeconds: 15,
          untrustedResults: false,
          allowTools: [],
        },
      },
    });
    expect(config.boundarySecret).toBeUndefined();
    expect(config.servers[0]).toMatchObject({
      prefix: 'cluster',
      timeoutMs: 15000,
      untrustedResults: false,
      allowTools: [],
    });
  });

  it('reads pinned tool hashes with or without the sha256 prefix and lowercases them', () => {
    const hash = 'A'.repeat(64);
    const [server] = read({
      mcpServers: {
        k8s: {
          url: 'https://mcp.example.com/mcp',
          toolHashes: { 'get.pods': `sha256:${hash}`, list: 'b'.repeat(64) },
          onToolChange: 'warn',
        },
      },
    }).servers;
    expect(server.toolHashes).toEqual(
      new Map([
        ['get.pods', 'a'.repeat(64)],
        ['list', 'b'.repeat(64)],
      ]),
    );
    expect(server.onToolChange).toBe('warn');
  });

  it('keeps an empty toolHashes as a pin list that offers nothing', () => {
    const [server] = read({
      mcpServers: {
        k8s: { url: 'https://mcp.example.com/mcp', toolHashes: {} },
      },
    }).servers;
    expect(server.toolHashes).toEqual(new Map());
  });

  it('rejects a tool hash that is not a SHA-256, and an unknown onToolChange', () => {
    const url = 'https://mcp.example.com/mcp';
    expect(
      rejected({ mcpServers: { k8s: { url, toolHashes: { get: 'abc' } } } }),
    ).toContain('toolHashes.get');
    expect(
      rejected({
        mcpServers: { k8s: { url, toolHashes: { get: 'z'.repeat(64) } } },
      }),
    ).toContain('SHA-256');
    expect(
      rejected({ mcpServers: { k8s: { url, toolHashes: ['a'.repeat(64)] } } }),
    ).toContain('toolHashes');
    expect(
      rejected({ mcpServers: { k8s: { url, onToolChange: 'ignore' } } }),
    ).toContain('onToolChange');
  });

  it('rejects a server with both a url and a command', () => {
    expect(
      rejected({
        mcpServers: {
          k8s: { url: 'https://mcp.example.com', command: 'server' },
        },
      }),
    ).toContain('not both');
  });

  it('rejects a server with neither a url nor a command', () => {
    expect(rejected({ mcpServers: { k8s: {} } })).toContain(
      'must set url or command',
    );
  });

  it('rejects a url that is not http or https', () => {
    expect(
      rejected({ mcpServers: { k8s: { url: 'ftp://mcp.example.com/mcp' } } }),
    ).toContain('http or https');
  });

  it('rejects headers, args and env on the wrong transport', () => {
    expect(
      rejected({
        mcpServers: {
          k8s: { url: 'https://mcp.example.com/mcp', args: ['x'] },
        },
      }),
    ).toContain('args or env');
    expect(
      rejected({
        mcpServers: { local: { command: 'server', headers: { A: 'b' } } },
      }),
    ).toContain('headers');
  });

  it('rejects an empty tool pattern', () => {
    expect(
      rejected({
        mcpServers: {
          k8s: { url: 'https://mcp.example.com/mcp', allowTools: [''] },
        },
      }),
    ).toContain('invalid pattern');
  });

  it('rejects a timeout outside 1 to 600 seconds', () => {
    expect(
      rejected({
        mcpServers: {
          k8s: { url: 'https://mcp.example.com/mcp', timeoutSeconds: 0 },
        },
      }),
    ).toContain('timeoutSeconds');
    expect(
      rejected({
        mcpServers: {
          k8s: { url: 'https://mcp.example.com/mcp', timeoutSeconds: 1.5 },
        },
      }),
    ).toContain('timeoutSeconds');
  });

  it('reads the connection pool settings and leaves unset ones absent', () => {
    expect(read({ mcp: {} })).not.toHaveProperty('maxEndpoints');
    expect(read({ mcp: {} })).not.toHaveProperty('endpointIdleMs');
    expect(
      read({ mcp: { maxEndpoints: 8, endpointIdleMs: 60_000 } }),
    ).toMatchObject({ maxEndpoints: 8, endpointIdleMs: 60_000 });
  });

  it.each([
    ['maxEndpoints', 0],
    ['maxEndpoints', 1001],
    ['maxEndpoints', 1.5],
    ['endpointIdleMs', 999],
    ['endpointIdleMs', 86_400_001],
  ])('rejects aiChat.mcp.%s of %d', (key, value) => {
    expect(rejected({ mcp: { [key]: value } })).toContain(`aiChat.mcp.${key}`);
  });

  it('rejects a duplicate prefix', () => {
    expect(
      rejected({
        mcpServers: {
          one: { url: 'https://one.example.com/mcp', prefix: 'shared' },
          two: { url: 'https://two.example.com/mcp', prefix: 'shared' },
        },
      }),
    ).toContain('duplicates');
  });

  it('rejects a header value with a line break', () => {
    expect(
      rejected({
        mcpServers: {
          k8s: {
            url: 'https://mcp.example.com/mcp',
            headers: { Authorization: 'Bearer\r\ninjected' },
          },
        },
      }),
    ).toContain('line break');
  });

  it('rejects a server id that is not a toolset id', () => {
    expect(
      rejected({
        mcpServers: { '1bad': { url: 'https://mcp.example.com/mcp' } },
      }),
    ).toContain('must start with a letter');
  });

  it('rejects an environment variable name that is not a shell name', () => {
    expect(
      rejected({
        mcpServers: { local: { command: 'server', env: { '1TOKEN': 'x' } } },
      }),
    ).toContain('environment variable name');
  });

  it('rejects a command that is empty or contains a NUL character', () => {
    expect(rejected({ mcpServers: { local: { command: '   ' } } })).toContain(
      'command',
    );
    expect(
      rejected({ mcpServers: { local: { command: 'ser\0ver' } } }),
    ).toContain('command');
  });

  it('reads OAuth 2.1 global and per-server settings with defaults', () => {
    const validKey = Buffer.alloc(32, 9).toString('base64');
    const cfg = readMcpConfig(
      mockServices.rootConfig({
        data: {
          app: { baseUrl: 'https://app.example.com/' },
          backend: { baseUrl: 'https://api.example.com/' },
          aiChat: {
            mcp: {
              oauth: {
                encryptionKey: validKey,
              },
            },
            mcpServers: {
              kc: {
                url: 'https://mcp.example.com/mcp',
                auth: {
                  mode: 'oauth',
                  clientId: 'backstage-mcp',
                  clientSecret: 'test-val',
                  expectedIssuer: 'https://idp.example.com/realms/platform',
                  scopes: ['openid', 'mcp-audience'],
                  authorizationUrl:
                    'https://idp.example.com/realms/platform/protocol/openid-connect/auth',
                  tokenUrl:
                    'https://idp.example.com/realms/platform/protocol/openid-connect/token',
                },
              },
              cimd: {
                url: 'https://saas.example.com/mcp',
                auth: {
                  mode: 'oauth',
                  clientMetadataUrl:
                    'https://app.example.com/.well-known/oauth-client.json',
                },
              },
              dcr: {
                url: 'https://dcr.example.com/mcp',
                auth: {
                  mode: 'oauth',
                  allowDynamicRegistration: true,
                },
              },
            },
          },
        },
      }),
    );

    expect(cfg.oauth?.encryptionKey.length).toBe(32);
    expect(cfg.oauth?.redirectUri).toBe(
      'https://api.example.com/api/ai-chat/mcp/oauth/callback',
    );
    expect(cfg.oauth?.frontendReturnBaseUrl).toBe('https://app.example.com');
    expect(cfg.servers.find(s => s.id === 'kc')?.auth).toMatchObject({
      mode: 'oauth',
      clientId: 'backstage-mcp',
      expectedIssuer: 'https://idp.example.com/realms/platform',
      scopes: ['openid', 'mcp-audience'],
      allowDynamicRegistration: false,
      allowHttp: false,
      allowPrivateNetwork: false,
    });
    expect(cfg.servers.find(s => s.id === 'cimd')?.auth).toMatchObject({
      mode: 'oauth',
      clientMetadataUrl:
        'https://app.example.com/.well-known/oauth-client.json',
      allowDynamicRegistration: false,
    });
    expect(cfg.servers.find(s => s.id === 'dcr')?.auth).toMatchObject({
      mode: 'oauth',
      allowDynamicRegistration: true,
    });
  });

  it('fails fast when OAuth MCP server config is missing encryptionKey, redirectUri, or client strategy', () => {
    const validKey = Buffer.alloc(32, 9).toString('base64');

    expect(
      rejected({
        mcpServers: {
          kc: {
            url: 'https://mcp.example.com/mcp',
            auth: { mode: 'oauth', clientId: 'cid' },
          },
        },
      }),
    ).toContain('encryptionKey');

    expect(
      rejected({
        mcp: { oauth: { encryptionKey: validKey } },
        mcpServers: {
          kc: {
            url: 'https://mcp.example.com/mcp',
            auth: { mode: 'oauth', clientId: 'cid' },
          },
        },
      }),
    ).toContain('redirectUri');

    expect(
      rejected({
        mcp: {
          oauth: {
            encryptionKey: validKey,
            redirectUri:
              'https://api.example.com/api/ai-chat/mcp/oauth/callback',
          },
        },
        mcpServers: {
          local: {
            command: 'node',
            auth: { mode: 'oauth', clientId: 'cid' },
          },
        },
      }),
    ).toContain('HTTP MCP servers');

    expect(
      rejected({
        mcp: {
          oauth: {
            encryptionKey: validKey,
            redirectUri:
              'https://api.example.com/api/ai-chat/mcp/oauth/callback',
          },
        },
        mcpServers: {
          kc: {
            url: 'https://mcp.example.com/mcp',
            auth: { mode: 'oauth' },
          },
        },
      }),
    ).toContain('clientId, clientMetadataUrl, or allowDynamicRegistration');

    expect(
      rejected({
        mcp: {
          oauth: {
            encryptionKey: validKey,
            redirectUri:
              'https://api.example.com/api/ai-chat/mcp/oauth/callback',
          },
        },
        mcpServers: {
          kc: {
            url: 'https://mcp.example.com/mcp',
            auth: {
              mode: 'oauth',
              clientSecret: 'demo-val',
              allowDynamicRegistration: true,
            },
          },
        },
      }),
    ).toContain('requires');

    expect(
      rejected({
        mcp: {
          oauth: {
            encryptionKey: validKey,
            redirectUri:
              'https://api.example.com/api/ai-chat/mcp/oauth/callback',
          },
        },
        mcpServers: {
          kc: {
            url: 'https://mcp.example.com/mcp',
            auth: {
              mode: 'oauth',
              clientMetadataUrl: 'http://app.example.com/client.json',
            },
          },
        },
      }),
    ).toContain('HTTPS URL');
  });
});
