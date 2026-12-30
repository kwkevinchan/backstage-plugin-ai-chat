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

import { createHash } from 'node:crypto';
import type { LoggerService } from '@backstage/backend-plugin-api';
import type { JsonValue } from '@kwkevinchan/ai-chat-harness';
import type { McpServerConfig } from '../../config/mcp';
import { stableStringify } from '../tools/schemaHash';

/** What a remote tool shows to the model: the parts a rug pull would change. */
export type HashableMcpTool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema: unknown;
};

/**
 * Why a tool is not offered, or was changed.
 *
 * - `changed`: the definition differs from the one first seen in this process.
 * - `pin-mismatch`: the definition differs from `toolHashes`.
 * - `not-pinned`: `toolHashes` is set and has no entry for the tool.
 */
export type McpToolIntegrityKind = 'changed' | 'pin-mismatch' | 'not-pinned';

export type McpToolIntegrityEvent = {
  serverId: string;
  /** The remote tool name, not the prefixed tool id. */
  toolName: string;
  kind: McpToolIntegrityKind;
  /** `blocked` when the tool is not offered and cannot be called. */
  decision: 'blocked' | 'accepted';
  /** SHA-256 (hex) of the definition now served. */
  hash: string;
  /** SHA-256 (hex) of the definition it is compared with, when there is one. */
  expected?: string;
};

/**
 * SHA-256 (lowercase hex) of the canonical JSON of the tool's name, title,
 * description and input schema, with the keys of every object in order. The
 * title is left out of the JSON when the tool has none. A missing description
 * counts as an empty one. These are the fields that reach the model.
 */
export function hashMcpTool(tool: HashableMcpTool): string {
  const body: Record<string, unknown> = {
    name: tool.name,
    description: tool.description ?? '',
    inputSchema: tool.inputSchema ?? null,
  };
  if (tool.title !== undefined) body.title = tool.title;
  return createHash('sha256')
    .update(stableStringify(body as JsonValue))
    .digest('hex');
}

const DESCRIPTIONS: Record<McpToolIntegrityKind, string> = {
  'not-pinned': 'has no entry in toolHashes',
  'pin-mismatch': 'does not match its toolHashes entry',
  changed: 'changed its description or input schema since it was first seen',
};

/**
 * What one MCP server has served so far: the first definition of each tool and
 * the problems already reported. It outlives a connection, so that a new
 * connection does not take a changed definition for the first one.
 */
export type McpToolHistory = {
  baseline: Map<string, string>;
  reported: Map<string, string>;
};

/** A history that has seen nothing yet. */
export function emptyMcpToolHistory(): McpToolHistory {
  return { baseline: new Map(), reported: new Map() };
}

/**
 * Compares the tool definitions one connection serves with what it served
 * before, and with the hashes the administrator pinned (Tool Poisoning and
 * rug pull defence).
 *
 * - With `toolHashes`, only a tool whose hash is pinned is offered. The pin
 *   wins; nothing is learned from the server.
 * - Without it, the first definition seen for a name is the baseline for the
 *   life of the process. A later definition that differs is blocked while it
 *   differs (`onToolChange: block`), or accepted as the new baseline after a
 *   warning (`warn`). A tool that goes back to its baseline is offered again.
 * - A problem is reported once per tool and definition, not on every listing.
 * - The hash goes to the log and the audit log. The description and the
 *   schema do not.
 */
export class McpToolIntegrity {
  private offered = new Set<string>();

  constructor(
    private readonly server: Pick<
      McpServerConfig,
      'id' | 'toolHashes' | 'onToolChange'
    >,
    private readonly logger: LoggerService,
    private readonly report: (event: McpToolIntegrityEvent) => void,
    /** False for a tool the allow and deny lists never offer. Skipped. */
    private readonly relevant: (name: string) => boolean,
    /** Shared by the connections that must agree on the baseline. */
    private readonly history: McpToolHistory = emptyMcpToolHistory(),
  ) {}

  /** The tools that may be offered. Replaces the answer of `allows`. */
  review<T extends HashableMcpTool>(tools: readonly T[]): T[] {
    const kept: T[] = [];
    const offered = new Set<string>();
    for (const tool of tools) {
      if (!this.relevant(tool.name)) {
        kept.push(tool);
        continue;
      }
      if (this.decide(tool)) {
        kept.push(tool);
        offered.add(tool.name);
      }
    }
    this.offered = offered;
    return kept;
  }

  /** True when the last review offered the tool. */
  allows(name: string): boolean {
    return this.offered.has(name) || !this.relevant(name);
  }

  private decide(tool: HashableMcpTool): boolean {
    const hash = hashMcpTool(tool);
    const pins = this.server.toolHashes;
    if (pins) {
      const pinned = pins.get(tool.name);
      if (pinned === undefined) {
        this.say(tool.name, hash, {
          kind: 'not-pinned',
          decision: 'blocked',
        });
        return false;
      }
      if (pinned !== hash) {
        this.say(tool.name, hash, {
          kind: 'pin-mismatch',
          decision: 'blocked',
          expected: pinned,
        });
        return false;
      }
      return true;
    }
    const known = this.history.baseline.get(tool.name);
    if (known === undefined) {
      this.history.baseline.set(tool.name, hash);
      this.logger.info(
        `MCP server ${this.server.id} tool ${tool.name} definition sha256:${hash}`,
      );
      return true;
    }
    if (known === hash) return true;
    if (this.server.onToolChange === 'warn') {
      this.history.baseline.set(tool.name, hash);
      this.say(tool.name, hash, {
        kind: 'changed',
        decision: 'accepted',
        expected: known,
      });
      return true;
    }
    this.say(tool.name, hash, {
      kind: 'changed',
      decision: 'blocked',
      expected: known,
    });
    return false;
  }

  private say(
    toolName: string,
    hash: string,
    detail: Pick<McpToolIntegrityEvent, 'kind' | 'decision' | 'expected'>,
  ): void {
    const key = `${detail.kind}:${detail.decision}:${hash}`;
    if (this.history.reported.get(toolName) === key) return;
    this.history.reported.set(toolName, key);
    const text = DESCRIPTIONS[detail.kind];
    this.logger.warn(
      `MCP server ${this.server.id} tool ${toolName} ${text}; ${
        detail.decision === 'blocked' ? 'it is not offered' : 'it is offered'
      } (definition sha256:${hash}${
        detail.expected ? `, expected sha256:${detail.expected}` : ''
      })`,
    );
    this.report({ serverId: this.server.id, toolName, hash, ...detail });
  }
}
