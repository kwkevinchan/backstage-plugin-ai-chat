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

import { InputError } from '@backstage/errors';
import type {
  AgentDefinition,
  PlanningMode,
} from '@kwkevinchan/ai-chat-harness';
import { DEFAULT_AGENT_RUNTIME } from '@kwkevinchan/backstage-plugin-ai-chat-node';

/**
 * The same shape as a toolset id: a letter, then letters, digits, and `-` or
 * `_` between those parts. Agents, skills, models and context providers share
 * it (X-01).
 */
const EXTENSION_ID = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/i;

const AGENT_FIELDS = new Set([
  'id',
  'title',
  'systemPrompt',
  'toolsets',
  'skills',
  'model',
  'allowedModels',
  'planning',
  'runtime',
  'runtimeOptions',
]);

/** The fields of an agent, before the catalog decides the system prompt. */
export type AgentBody = {
  title?: string;
  systemPrompt?: string;
  toolsets?: readonly string[];
  skills?: readonly string[];
  model?: string;
  allowedModels?: readonly string[];
  planning?: PlanningMode;
  runtime?: string;
  runtimeOptions?: Readonly<Record<string, unknown>>;
};

/**
 * The longest id of an agent. A session stores it in `agent_id`, a
 * `varchar(64)`, and PostgreSQL refuses a longer value on the first session.
 */
export const MAX_AGENT_ID_LENGTH = 64;

/**
 * `assertExtensionId`, and the id is at most {@link MAX_AGENT_ID_LENGTH}
 * characters, so the backend does not start with an agent that no session can
 * use.
 */
export function assertAgentId(id: string, path: string): void {
  assertExtensionId(id, path);
  if (id.length > MAX_AGENT_ID_LENGTH) {
    throw new InputError(
      `${path}: the id of an agent may have at most ${MAX_AGENT_ID_LENGTH} characters`,
    );
  }
}

/** `path` is where the id is written, so the error can name it. */
export function assertExtensionId(id: string, path: string): void {
  if (!EXTENSION_ID.test(id)) {
    throw new InputError(
      `${path}: the id must start with a letter and may only have letters, digits, - and _ between them`,
    );
  }
}

/**
 * Checks the fields of one agent. `systemPrompt` may be omitted: the catalog
 * then uses the installation prompt for a configured agent, and refuses an
 * extension agent. Ids of toolsets are not checked against the installation
 * here; the catalog does that, because a module does not know the toolsets.
 */
export function readAgentBody(value: unknown, path: string): AgentBody {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new InputError(`${path} must be an object`);
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!AGENT_FIELDS.has(key)) {
      throw new InputError(`${path}.${key} is not a field of an agent`);
    }
  }

  const body: AgentBody = {};
  if ('title' in record) body.title = readString(record.title, `${path}.title`);
  if ('systemPrompt' in record) {
    body.systemPrompt = readString(record.systemPrompt, `${path}.systemPrompt`);
  }
  if ('toolsets' in record) {
    body.toolsets = readIdList(record.toolsets, `${path}.toolsets`, 'toolset');
  }
  if ('skills' in record) {
    body.skills = readIdList(record.skills, `${path}.skills`, 'skill');
  }
  if ('model' in record) {
    if (typeof record.model !== 'string') {
      throw new InputError(`${path}.model must be an id`);
    }
    assertExtensionId(record.model, `${path}.model`);
    body.model = record.model;
  }
  if ('allowedModels' in record) {
    const list = readIdList(
      record.allowedModels,
      `${path}.allowedModels`,
      'model',
    );
    if (list.length === 0) {
      throw new InputError(`${path}.allowedModels must not be empty`);
    }
    body.allowedModels = list;
  }
  if ('planning' in record) {
    if (record.planning !== 'required') {
      throw new InputError(`${path}.planning must be required`);
    }
    body.planning = 'required';
  }
  if ('runtime' in record) {
    if (typeof record.runtime !== 'string') {
      throw new InputError(`${path}.runtime must be an id`);
    }
    assertExtensionId(record.runtime, `${path}.runtime`);
    body.runtime = record.runtime;
  }
  if ('runtimeOptions' in record) {
    if (
      typeof record.runtimeOptions !== 'object' ||
      record.runtimeOptions === null ||
      Array.isArray(record.runtimeOptions)
    ) {
      throw new InputError(`${path}.runtimeOptions must be an object`);
    }
    body.runtimeOptions = record.runtimeOptions as Record<string, unknown>;
  }
  return body;
}

/** An agent a module registered. Non-empty `systemPrompt` replaces the built-in rules in full; whitespace falls back to the built-in rules. */
export function readExtensionAgent(value: unknown): AgentDefinition {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new InputError('agent must be an object');
  }
  const id = (value as { id?: unknown }).id;
  if (typeof id !== 'string')
    throw new InputError('agent: id must be a string');
  assertAgentId(id, `agent ${id}`);
  const body = readAgentBody(value, `agent ${id}`);
  const isExternal =
    body.runtime !== undefined && body.runtime !== DEFAULT_AGENT_RUNTIME;
  if (!isExternal && typeof body.systemPrompt !== 'string') {
    throw new InputError(`agent ${id}: systemPrompt must be a string`);
  }
  return definitionFrom(id, body, body.systemPrompt ?? '');
}

/** Puts the present optional fields on the definition and leaves the rest off. */
export function definitionFrom(
  id: string,
  body: AgentBody,
  systemPrompt: string,
): AgentDefinition {
  return {
    id,
    systemPrompt,
    ...(body.title !== undefined && { title: body.title }),
    ...(body.toolsets !== undefined && { toolsets: body.toolsets }),
    ...(body.skills !== undefined && { skills: body.skills }),
    ...(body.model !== undefined && { model: body.model }),
    ...(body.allowedModels !== undefined && {
      allowedModels: body.allowedModels,
    }),
    ...(body.planning !== undefined && { planning: body.planning }),
    ...(body.runtime !== undefined && { runtime: body.runtime }),
    ...(body.runtimeOptions !== undefined && {
      runtimeOptions: body.runtimeOptions,
    }),
  };
}

/**
 * Fail-fast validation for agents targeting an external runtime:
 * - `runtime` must exist in `knownRuntimes` when runtime validation is active.
 * - Harness-only fields (`toolsets`, `skills`, `model`, `allowedModels`,
 *   `planning`) are refused so administrators are not misled into thinking
 *   local tools or models still apply.
 */
export function assertExternalRuntime(
  body: Pick<
    AgentBody,
    'runtime' | 'toolsets' | 'skills' | 'model' | 'allowedModels' | 'planning'
  >,
  knownRuntimes: ReadonlySet<string> | undefined,
  path: string,
): void {
  if (body.runtime === undefined || body.runtime === DEFAULT_AGENT_RUNTIME) {
    return;
  }
  const forbidden: string[] = [];
  if (body.toolsets !== undefined) forbidden.push('toolsets');
  if (body.skills !== undefined) forbidden.push('skills');
  if (body.model !== undefined) forbidden.push('model');
  if (body.allowedModels !== undefined) forbidden.push('allowedModels');
  if (body.planning !== undefined) forbidden.push('planning');
  if (forbidden.length > 0) {
    throw new InputError(
      `${path}: external runtime ${
        body.runtime
      } cannot be combined with ${forbidden.join(', ')}`,
    );
  }
  if (knownRuntimes && !knownRuntimes.has(body.runtime)) {
    throw new InputError(`${path}.runtime: unknown runtime ${body.runtime}`);
  }
}

/**
 * Every toolset an agent names has to be one the installation defined. With
 * no `aiChat.toolsets`, the only id is the implicit `default` toolset.
 */
export function assertKnownToolsets(
  toolsets: readonly string[] | undefined,
  known: ReadonlySet<string>,
  path: string,
): void {
  for (const id of toolsets ?? []) {
    if (!known.has(id)) {
      throw new InputError(`${path}.toolsets: unknown toolset ${id}`);
    }
  }
}

/**
 * Every skill an agent names must exist in the merged set of directory and
 * extension skills when skill validation is active.
 */
export function assertKnownSkills(
  skills: readonly string[] | undefined,
  known: ReadonlySet<string>,
  path: string,
): void {
  for (const id of skills ?? []) {
    if (!known.has(id)) {
      throw new InputError(`${path}.skills: unknown skill ${id}`);
    }
  }
}

/**
 * The model an agent names must be a model of the installation: `default`,
 * a key of `aiChat.models`, or a client a module added (X-09).
 */
export function assertKnownModel(
  model: string | undefined,
  known: ReadonlySet<string>,
  path: string,
): void {
  if (model !== undefined && !known.has(model)) {
    throw new InputError(`${path}.model: unknown model ${model}`);
  }
}

/**
 * Every model in `allowedModels` must exist in the installation, and when the
 * agent also sets `model`, that default model must be in `allowedModels`.
 */
export function assertKnownAllowedModels(
  allowedModels: readonly string[] | undefined,
  model: string | undefined,
  known: ReadonlySet<string> | undefined,
  path: string,
): void {
  if (!allowedModels) return;
  if (known) {
    for (const id of allowedModels) {
      if (!known.has(id)) {
        throw new InputError(`${path}.allowedModels: unknown model ${id}`);
      }
    }
  }
  if (model !== undefined && !allowedModels.includes(model)) {
    throw new InputError(
      `${path}.model: default model ${model} must be included in allowedModels`,
    );
  }
}

function readString(value: unknown, path: string): string {
  if (typeof value !== 'string') {
    throw new InputError(`${path} must be a string`);
  }
  return value;
}

function readIdList(
  value: unknown,
  path: string,
  label: string,
): readonly string[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
    throw new InputError(`${path} must be an array of ${label} ids`);
  }
  const seen = new Set<string>();
  for (const id of value) {
    assertExtensionId(id, path);
    if (seen.has(id)) {
      throw new InputError(`${path}: ${label} ${id} is repeated`);
    }
    seen.add(id);
  }
  return value;
}
