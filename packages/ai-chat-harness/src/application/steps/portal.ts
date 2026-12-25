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
import type { ValidationResult } from '../ports/ToolGateway';

/**
 * Built-in tool id with which the model asks what this portal has: its
 * plugins, pages and entity tabs.
 *
 * @public
 */
export const DESCRIBE_PORTAL_TOOL_ID = 'describe_portal';

const DESCRIBE_PORTAL_SCHEMA_HASH = 'builtin:describe_portal:v1';

/**
 * The `ToolDescriptor` of the built-in `describe_portal` tool. It only reads,
 * so it is marked `readOnly: true` and the default policy runs it with
 * `allow`. It is offered only when the request has `describePortal`. It is
 * not one of the tools that always stay loaded.
 *
 * @public
 */
export function describePortalDescriptor(): ToolDescriptor {
  return {
    id: DESCRIBE_PORTAL_TOOL_ID,
    title: 'Describe this portal',
    description:
      'List the plugins, the pages with their paths and the entity tabs of this developer portal. Call it before you name a page or give a link inside the portal.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    schemaHash: DESCRIBE_PORTAL_SCHEMA_HASH,
    readOnly: true,
  };
}

/** Checks the input of `describe_portal`: it takes none. */
export function validateDescribePortalInput(
  input: JsonObject,
): ValidationResult {
  const [key] = Object.keys(input);
  return key === undefined
    ? { valid: true }
    : {
        valid: false,
        message: `Unexpected property '${key}' in describe_portal input.`,
      };
}
