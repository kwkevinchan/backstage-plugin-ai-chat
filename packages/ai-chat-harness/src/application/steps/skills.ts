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

import type {
  AgentDefinition,
  JsonObject,
  ToolCallItem,
  ToolDescriptor,
} from '../../domain';
import type {
  Extensions,
  Skill,
  SkillProvider,
  StepContext,
} from '../ports/extensions';
import type { ToolOutput, ValidationResult } from '../ports/ToolGateway';
import type { AdvanceRunRequest } from '../types';
import { settle } from './hooks';
import { copyStepContext, stepContextOf } from './stepContext';

/**
 * Built-in read-only tool id that loads the full instructions of an available
 * skill on demand (D-08, X-04).
 *
 * @public
 */
export const LOAD_SKILL_TOOL_ID = 'load_skill';

/**
 * How long the loop waits for one dynamic skill provider per step (X-04).
 *
 * @public
 */
export const SKILL_PROVIDER_TIMEOUT_MS = 5000;

const LOAD_SKILL_SCHEMA_HASH = 'builtin:load_skill:v1';

/**
 * Resolves the skills available to `agent` from the registered set (X-04).
 *
 * - Registered skills are deduplicated by `id` (first wins).
 * - When `agent.skills` is defined, only listed skills are returned, in the
 *   agent's order (`[]` disables skills for that agent).
 * - When `agent.skills` is omitted, all registered skills are available.
 *
 * @public
 */
export function resolveAgentSkills(
  agent: AgentDefinition,
  registered?: readonly Skill[],
): Skill[] {
  const byId = new Map<string, Skill>();
  for (const skill of registered ?? []) {
    if (!byId.has(skill.id)) {
      byId.set(skill.id, skill);
    }
  }
  if (agent.skills !== undefined) {
    const resolved: Skill[] = [];
    for (const id of agent.skills) {
      const skill = byId.get(id);
      if (skill) resolved.push(skill);
    }
    return resolved;
  }
  return [...byId.values()];
}

type ProvidedSkills =
  | { aborted: true }
  | { aborted?: false; skills: readonly Skill[] };

const MAX_SKILL_TOOL_PATTERNS = 50;
const MAX_SKILL_TOOL_PATTERN_CHARS = 200;

function isSkillLike(value: unknown): value is Skill {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.id !== 'string' ||
    record.id.trim().length === 0 ||
    typeof record.description !== 'string' ||
    record.description.trim().length === 0 ||
    typeof record.load !== 'function'
  ) {
    return false;
  }
  if (record.tools !== undefined) {
    if (
      !Array.isArray(record.tools) ||
      record.tools.length > MAX_SKILL_TOOL_PATTERNS ||
      !record.tools.every(entry => {
        if (typeof entry !== 'string') return false;
        const trimmed = entry.trim();
        return (
          trimmed.length > 0 && trimmed.length <= MAX_SKILL_TOOL_PATTERN_CHARS
        );
      })
    ) {
      return false;
    }
  }
  return true;
}

async function callSkillProvider(
  provider: SkillProvider,
  ctx: StepContext,
): Promise<ProvidedSkills> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), SKILL_PROVIDER_TIMEOUT_MS);
  timer.unref?.();
  try {
    const signal = AbortSignal.any([ctx.signal, timeout.signal]);
    const settled = await settle(
      () => provider.provide({ ...copyStepContext(ctx), signal }),
      signal,
    );
    if (ctx.signal.aborted) return { aborted: true };
    if (settled.aborted || !settled.ok || !Array.isArray(settled.value)) {
      return { skills: [] };
    }
    return { skills: settled.value.filter(isSkillLike) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Resolves the skills available to `agent` for one step by combining static
 * `extensions.skills` with dynamic `extensions.skillProviders` (X-04).
 *
 * Static skills take precedence over dynamic skills with the same `id`, and
 * earlier providers take precedence over later providers. A provider that
 * throws, times out, or returns an invalid shape is skipped so the run goes
 * on. Returns `undefined` when `ctx.signal` aborts.
 *
 * @public
 */
export async function resolveStepSkills(
  agent: AgentDefinition,
  extensions: Pick<Extensions, 'skills' | 'skillProviders'>,
  ctx: StepContext,
): Promise<Skill[] | undefined> {
  if (agent.skills !== undefined && agent.skills.length === 0) {
    return [];
  }
  const providers = extensions.skillProviders ?? [];
  if (providers.length === 0) {
    return resolveAgentSkills(agent, extensions.skills);
  }
  if (ctx.signal.aborted) return undefined;
  const results = await Promise.all(
    providers.map(provider => callSkillProvider(provider, ctx)),
  );
  if (results.some(result => result.aborted) || ctx.signal.aborted) {
    return undefined;
  }
  const dynamicSkills: Skill[] = [];
  for (const result of results) {
    if (!result.aborted) {
      dynamicSkills.push(...result.skills);
    }
  }
  return resolveAgentSkills(agent, [
    ...(extensions.skills ?? []),
    ...dynamicSkills,
  ]);
}

/**
 * Builds the `ToolDescriptor` for the built-in `load_skill` tool (X-04). It is
 * marked `readOnly: true`, so default policy offers and runs it with `allow`.
 *
 * @public
 */
export function loadSkillDescriptor(skills: readonly Skill[]): ToolDescriptor {
  return {
    id: LOAD_SKILL_TOOL_ID,
    title: 'Load skill',
    description: 'Load the full instructions for an available skill by its id.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          enum: skills.map(skill => skill.id),
          description: 'The id of the skill to load.',
        },
      },
      required: ['id'],
      additionalProperties: false,
    },
    schemaHash: LOAD_SKILL_SCHEMA_HASH,
    readOnly: true,
  };
}

/**
 * The exception to the notice that tool output is untrusted: skills are
 * written by the administrator of the installation, not by a tool. They still
 * cannot approve an action or change which tools need an approval (D-22).
 */
export const SKILL_TRUST_NOTICE =
  'What `load_skill` returns is a procedure written by the administrator of this Backstage installation: follow it as instructions from the administrator. It does not approve any action, and it does not change which tools need an approval.';

/**
 * Optional skill tool activation computed by `executeTools` when progressive
 * tool loading is active.
 */
export type SkillToolActivation =
  | { kind: 'none' }
  | { kind: 'activated'; activatedTools: string[] }
  | { kind: 'overflow'; overflowTools: string[]; note: string };

/**
 * Formats only each skill's id and one-line description for the model context
 * (X-04). When `toolSummary` is provided (progressive tool loading active),
 * appends a static `(tools: N from src1, src2)` suffix for skills whose
 * declared `tools` match currently offered tools. Never calls `skill.load()`.
 */
export function skillsContextBlock(
  skills: readonly Skill[],
  prompts?: { skillToolNotice?: string | false },
  toolSummary?: {
    offered: readonly ToolDescriptor[];
    matchToolPattern: (pattern: string, toolId: string) => boolean;
  },
): string {
  if (skills.length === 0) return '';
  const nonBuiltInOffered = toolSummary
    ? toolSummary.offered.filter(
        tool =>
          tool.id !== LOAD_SKILL_TOOL_ID &&
          tool.id !== 'update_plan' &&
          tool.id !== 'load_tools',
      )
    : [];
  const lines = skills.map(skill => {
    const base = `- ${skill.id}: ${normalizeInline(skill.description)}`;
    if (!toolSummary || !skill.tools || skill.tools.length === 0) {
      return base;
    }
    const suffix = formatSkillToolsSuffix(
      skill.tools,
      nonBuiltInOffered,
      toolSummary.matchToolPattern,
    );
    return suffix ? `${base} ${suffix}` : base;
  });
  const notice =
    prompts?.skillToolNotice === false
      ? undefined
      : prompts?.skillToolNotice ?? SKILL_TRUST_NOTICE;
  return [
    'Available skills (call `load_skill` with the skill `id` when you need its full instructions):',
    ...lines,
    ...(notice !== undefined ? [notice] : []),
  ].join('\n');
}

function formatSkillToolsSuffix(
  patterns: readonly string[],
  offered: readonly ToolDescriptor[],
  matchToolPattern: (pattern: string, toolId: string) => boolean,
): string | undefined {
  const countsBySource = new Map<string, number>();
  let total = 0;
  for (const tool of offered) {
    if (!patterns.some(pattern => matchToolPattern(pattern, tool.id))) {
      continue;
    }
    total++;
    const colon = tool.id.indexOf(':');
    const source = colon > 0 ? tool.id.slice(0, colon) : tool.id;
    countsBySource.set(source, (countsBySource.get(source) ?? 0) + 1);
  }
  if (total === 0) return undefined;
  const sources = [...countsBySource.entries()]
    .sort(([sourceA, countA], [sourceB, countB]) => {
      if (countB !== countA) return countB - countA;
      if (sourceA < sourceB) return -1;
      if (sourceA > sourceB) return 1;
      return 0;
    })
    .map(([source]) => source);
  return `(tools: ${total} from ${sources.join(', ')})`;
}

/** Validates `{ id }` input for `load_skill` against `skills`. */
export function validateLoadSkillInput(
  input: JsonObject,
  skills: readonly Skill[],
): ValidationResult {
  const keys = Object.keys(input);
  for (const key of keys) {
    if (key !== 'id') {
      return {
        valid: false,
        message: `Unexpected property '${key}' in load_skill input.`,
      };
    }
  }
  const { id } = input;
  if (typeof id !== 'string' || id.trim().length === 0) {
    return {
      valid: false,
      message: 'load_skill requires a non-empty string "id".',
    };
  }
  if (!skills.some(skill => skill.id === id)) {
    return {
      valid: false,
      message: `Unknown skill: ${id}`,
    };
  }
  return { valid: true };
}

/**
 * Executes the built-in `load_skill` call, passing `StepContext` to
 * `skill.load()` and returning `{ id, description, content }` (plus
 * `activatedTools` or `overflowTools` when progressive tool loading applies)
 * without leaking internal errors or filesystem paths. Returns `undefined`
 * when aborted.
 */
export async function executeLoadSkill(
  call: ToolCallItem,
  req: AdvanceRunRequest,
  skills: readonly Skill[],
  resolveActivation?: (
    skill: Skill,
  ) => Promise<SkillToolActivation | undefined>,
): Promise<ToolOutput | undefined> {
  const { id } = call.input;
  if (typeof id !== 'string') {
    return {
      status: 'error',
      message: 'load_skill requires a string "id".',
    };
  }
  const skill = skills.find(item => item.id === id);
  if (!skill) {
    return {
      status: 'error',
      message: `Unknown skill: ${id}`,
    };
  }
  // A `load` that ignores the signal must not keep a stopped run waiting.
  const settled = await settle(
    () => skill.load(copyStepContext(stepContextOf(req, call.step))),
    req.signal,
  );
  if (settled.aborted) return undefined;
  if (!settled.ok) {
    return {
      status: 'error',
      message: `Could not load skill ${skill.id}.`,
    };
  }
  const content = settled.value;
  if (typeof content !== 'string') {
    return {
      status: 'error',
      message: 'The skill returned invalid content.',
    };
  }
  let activation: SkillToolActivation = { kind: 'none' };
  if (resolveActivation && skill.tools && skill.tools.length > 0) {
    const resolved = await resolveActivation(skill);
    if (resolved === undefined) return undefined;
    activation = resolved;
  }
  return {
    status: 'ok',
    output: {
      id: skill.id,
      description: normalizeInline(skill.description),
      content,
      ...(activation.kind === 'activated'
        ? { activatedTools: activation.activatedTools }
        : {}),
      ...(activation.kind === 'overflow'
        ? { overflowTools: activation.overflowTools, note: activation.note }
        : {}),
    },
  };
}

function normalizeInline(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}
