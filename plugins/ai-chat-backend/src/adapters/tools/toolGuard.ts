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
import {
  DESCRIBE_PORTAL_TOOL_ID,
  LOAD_SKILL_TOOL_ID,
  LOAD_TOOLS_TOOL_ID,
  READ_CURRENT_PAGE_TOOL_ID,
  UPDATE_PLAN_TOOL_ID,
  decidePolicy,
  needsApproval,
  type Clock,
  type CallContext,
  type JsonObject,
  type JsonValue,
  type ToolCallItem,
  type ToolDescriptor,
  type ToolOutput,
  type ValidationResult,
} from '@kwkevinchan/ai-chat-harness';
import Ajv, { type ValidateFunction } from 'ajv';
import type { AgentCatalog } from '../../application/ports/AgentCatalog';
import type { WriteQuota } from '../../application/ports/WriteQuota';
import {
  redactFields,
  toolOutputLimits,
  type ToolOutputLimits,
  type ToolOutputRule,
} from '../../domain/toolOutput';
import { withoutUnsafePatterns } from './safePattern';
import {
  closeMarker,
  openMarker,
  wrapUntrustedOutput,
} from './untrustedBoundary';
import {
  defaultToolsetIds,
  enabledTools,
  unsafeAllows,
} from '../../domain/toolset';

const MAX_MESSAGE_CHARS = 2000;

/** The result of an output that could not be checked for fields to hide. */
export const REDACTION_FAILED_MESSAGE =
  'The output could not be checked for redaction, so it is not kept.';

/**
 * What `list` and `execute` need in order to apply the same checks to every
 * kind of tool: toolsets, policy, the input schema, the output rules and the
 * write quota.
 */
export type GuardSettings = {
  catalog: Pick<AgentCatalog, 'toolsets' | 'policy'>;
  logger: LoggerService;
  /**
   * The toolsets whose tools the session of the call offers now: switched on,
   * named by the agent and usable by the user (T-08). `undefined` means the
   * default toolsets.
   */
  enabledToolsets: (ctx: CallContext) => Promise<readonly string[] | undefined>;
  /** Most characters of one tool output that are kept. */
  maxOutputChars: number;
  /** Lower limits and fields to hide, by tool id pattern (T-09). */
  toolOutput?: readonly ToolOutputRule[];
  /** The changes one user may make per minute (T-10). No limit when absent. */
  writeQuota?: { quota: WriteQuota; perMinute: number; clock: Clock };
};

/** Most compiled schemas one checker keeps. The least recently used goes first. */
const MAX_COMPILED_SCHEMAS = 256;

/**
 * Checks an input against a tool schema and caches the compiled schema (T-05).
 * With `untrustedSchemas` the schema comes from an outside server: a `pattern`
 * that could backtrack without bound is not run (the server still checks it),
 * and a schema nested too deep cannot be checked.
 */
export class SchemaChecker {
  constructor(private readonly options: { untrustedSchemas?: boolean } = {}) {}

  private readonly ajv = new Ajv({
    strict: false,
    validateFormats: false,
    allErrors: false,
    // The same `$id` in a second schema must not make `compile` throw.
    addUsedSchema: false,
  });
  private readonly validators = new Map<
    string,
    { validate: ValidateFunction; schema: JsonObject }
  >();

  check(tool: ToolDescriptor, input: JsonObject): ValidationResult {
    let entry = this.validators.get(tool.schemaHash);
    if (entry) {
      // Move it to the end: the map is ordered by last use.
      this.validators.delete(tool.schemaHash);
    } else {
      try {
        const schema = this.options.untrustedSchemas
          ? (withoutUnsafePatterns(tool.inputSchema) as JsonObject | undefined)
          : tool.inputSchema;
        if (schema === undefined) throw new Error('too deep');
        entry = { validate: this.ajv.compile(schema), schema };
      } catch {
        return {
          valid: false,
          message: `The input schema of ${tool.id} cannot be checked.`,
        };
      }
      while (this.validators.size >= MAX_COMPILED_SCHEMAS) {
        const oldest = this.validators.entries().next();
        if (oldest.done) break;
        this.validators.delete(oldest.value[0]);
        // Ajv keeps every schema it compiled until it is told to forget it.
        this.ajv.removeSchema(oldest.value[1].schema);
      }
    }
    this.validators.set(tool.schemaHash, entry);
    const { validate } = entry;
    if (validate(input)) return { valid: true };
    return {
      valid: false,
      message: cut(this.ajv.errorsText(validate.errors, { dataVar: 'input' })),
    };
  }
}

/**
 * The tools of one session: every descriptor `describeAll` returns, then only
 * those in a toolset the session has switched on. Warns once when the policy
 * says `allow` for a tool that still asks (D-06).
 */
export async function listWithToolsets(
  settings: GuardSettings,
  ctx: CallContext,
  describeAll: (ctx: CallContext) => Promise<ToolDescriptor[]>,
  warned: Set<string>,
  kind: 'action' | 'tool',
): Promise<ToolDescriptor[]> {
  const toolsets = await settings.catalog.toolsets();
  const all = await describeAll(ctx);
  await warnUnsafeAllows(all, settings, warned, kind);
  const choice =
    (await settings.enabledToolsets(ctx)) ?? defaultToolsetIds(toolsets);
  return enabledTools(all, toolsets, choice);
}

/**
 * Runs one stored call after the checks that apply at execute time (T-06),
 * then the write quota (T-10) and the output rules (T-09). `invoke` runs only
 * after those checks. `finish` sees the output after redaction and truncation.
 */
export async function runGuardedExecute(args: {
  settings: GuardSettings;
  checker: SchemaChecker;
  call: ToolCallItem;
  ctx: CallContext;
  signal: AbortSignal;
  tools: () => Promise<readonly ToolDescriptor[]>;
  invoke: () => Promise<ToolOutput>;
  finish?: (result: ToolOutput) => ToolOutput;
}): Promise<ToolOutput> {
  const { signal, call } = args;
  throwIfAborted(signal);
  const tool = (await args.tools()).find(item => item.id === call.toolId);
  // `list` takes time; do not start the tool after an abort.
  throwIfAborted(signal);
  if (!tool) {
    return toolError(`The tool ${call.toolId} is not available.`);
  }
  if (call.readOnly === true && tool.readOnly !== true) {
    return toolError(
      `The tool ${call.toolId} is no longer read-only, so the stored call does not run.`,
    );
  }
  if (tool.schemaHash !== call.schemaHash) {
    const result = args.checker.check(tool, call.input);
    if (!result.valid) {
      return toolError(
        `The schema of ${call.toolId} changed and the stored input no longer fits it: ${result.message}`,
      );
    }
  }

  // The policy decides at the time of the call and again before the run.
  const policy = decidePolicy(tool, await args.settings.catalog.policy());
  if (policy === 'deny') {
    return toolError(`The policy no longer allows ${call.toolId}.`);
  }
  if (policy !== 'allow' && !needsApproval(call)) {
    return toolError(
      `The policy now asks for approval of ${call.toolId}, and this call was stored without it, so it does not run.`,
    );
  }
  throwIfAborted(signal);
  if (call.readOnly !== true && !(await takeWrite(args.settings, args.ctx))) {
    return toolError(
      `Not run: you reached the limit of ${args.settings.writeQuota?.perMinute} changes per minute. Try again in a minute.`,
    );
  }
  throwIfAborted(signal);

  let raw: ToolOutput;
  try {
    raw = await abortable(args.invoke(), signal);
  } catch (error) {
    if (signal.aborted) throw error;
    return toolError(error instanceof Error ? error.message : String(error));
  }
  const limited = limitToolResult(
    raw,
    toolOutputLimitsOf(
      call.toolId,
      args.settings.toolOutput ?? [],
      args.settings.maxOutputChars,
    ),
  );
  return args.finish ? args.finish(limited) : limited;
}

/** Warns once per tool id. `kind` keeps the existing wording for actions. */
export async function warnUnsafeAllows(
  tools: readonly ToolDescriptor[],
  settings: GuardSettings,
  warned: Set<string>,
  kind: 'action' | 'tool',
): Promise<void> {
  const policy = await settings.catalog.policy();
  const noun = kind === 'action' ? 'action' : 'tool';
  const byId = new Map(tools.map(tool => [tool.id, tool]));
  for (const id of unsafeAllows(tools, policy)) {
    if (warned.has(id)) continue;
    warned.add(id);
    const tool = byId.get(id);
    const readOnly = tool?.readOnly === true;
    const egress = tool?.egress === true;
    let reason: string;
    if (!readOnly && egress) {
      reason = `the ${noun} is not marked read-only and is in an egress toolset`;
    } else if (egress) {
      reason = `the ${noun} is in an egress toolset`;
    } else {
      reason = `the ${noun} is not marked read-only`;
    }
    settings.logger.warn(
      `aiChat.policy sets ${id} to allow, but ${reason}; it still asks for approval`,
    );
  }
}

/** An object schema with `$schema` removed. Anything else is an empty object. */
export function normalizeInputSchema(schema: unknown): JsonObject {
  if (
    typeof schema !== 'object' ||
    schema === null ||
    (schema as { type?: unknown }).type !== 'object'
  ) {
    return { type: 'object', properties: {} };
  }
  // Some servers refuse the `$schema` keyword, and ajv knows only draft-07.
  const { $schema: _ignored, ...rest } = schema as JsonObject;
  return rest;
}

/** SHA-256 of the schema with object keys in order, so equal schemas match. */
export function schemaHashOf(value: JsonValue): string {
  return createHash('sha256').update(stableStringify(value)).digest('hex');
}

/** JSON with the keys of every object in order, so equal values hash equal. */
export function stableStringify(value: JsonValue | undefined): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.keys(value)
      .sort()
      .filter(key => value[key] !== undefined)
      .map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function toolError(message: string): ToolOutput {
  return { status: 'error', message: cut(message) };
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw signal.reason instanceof Error
      ? signal.reason
      : new Error('The call was aborted.');
  }
}

/** Settles with `promise`, or rejects as soon as the signal aborts. */
export function abortable<T>(
  promise: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      try {
        throwIfAborted(signal);
      } catch (error) {
        reject(error);
      }
    };
    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    promise.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', onAbort);
    });
  });
}

/**
 * The limits of a tool: the built-in tools of the core keep the limit of the
 * installation and hide nothing; `toolOutput` is for actions and MCP tools.
 */
export function toolOutputLimitsOf(
  toolId: string,
  rules: readonly ToolOutputRule[],
  maxChars: number,
): ToolOutputLimits {
  if (
    toolId === UPDATE_PLAN_TOOL_ID ||
    toolId === LOAD_SKILL_TOOL_ID ||
    toolId === LOAD_TOOLS_TOOL_ID ||
    toolId === DESCRIBE_PORTAL_TOOL_ID ||
    toolId === READ_CURRENT_PAGE_TOOL_ID
  ) {
    return { maxChars, redact: [] };
  }
  return toolOutputLimits(toolId, rules, maxChars);
}

/**
 * `result` without the fields to hide, then with its output cut to the limit,
 * as `execute` treats the output of an action. A result whose output cannot
 * be checked becomes an `error` result without output. A result that needs
 * neither is returned as it is.
 */
export function limitToolResult(
  result: ToolOutput,
  limits: ToolOutputLimits,
): ToolOutput {
  if (result.output === undefined) return result;
  const wrapped = splitUntrusted(result.output);
  if (wrapped) return limitWrapped(result, wrapped, limits.maxChars);
  let redacted: JsonValue;
  try {
    redacted = redactFields(result.output, limits.redact);
  } catch {
    return { status: 'error', message: REDACTION_FAILED_MESSAGE };
  }
  const limited = limit(redacted, limits.maxChars);
  if (!limited.truncated) {
    return redacted === result.output
      ? result
      : { ...result, output: redacted };
  }
  return {
    ...result,
    output: limited.output,
    truncated: true,
    message: limited.message,
  };
}

/** An output that already sits inside an untrusted boundary: the nonce and the body. */
function splitUntrusted(
  output: JsonValue,
): { nonce: string; body: string } | undefined {
  if (typeof output !== 'string') return undefined;
  const match =
    /^<<<untrusted:([0-9a-f]{32})>>>\n([\s\S]*)\n<<<\/untrusted:\1>>>$/.exec(
      output,
    );
  if (!match) return undefined;
  const [, nonce, body] = match;
  // The markers must be exactly the ones `wrapUntrustedOutput` writes, and
  // the body must hold no other marker (it neutralizes them).
  if (output !== `${openMarker(nonce)}\n${body}\n${closeMarker(nonce)}`) {
    return undefined;
  }
  return { nonce, body };
}

/**
 * Cuts the body of an output that is inside an untrusted boundary and wraps
 * the cut body again, so the closing marker is never the part that is cut.
 * Fields to hide were already applied before the output was wrapped.
 */
function limitWrapped(
  result: ToolOutput,
  wrapped: { nonce: string; body: string },
  maxChars: number,
): ToolOutput {
  const { nonce, body } = wrapped;
  const fits = (text: string) => JSON.stringify(text).length <= maxChars;
  if (fits(wrapUntrustedOutput(body, nonce))) return result;
  const wrap = (length: number) =>
    wrapUntrustedOutput(
      { text: body.slice(0, length), originalLength: body.length },
      nonce,
    );
  // The longest prefix whose wrapped, serialized form fits.
  let low = 0;
  let high = body.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(wrap(mid))) low = mid;
    else high = mid - 1;
  }
  return {
    ...result,
    output: wrap(low),
    truncated: true,
    message: `The output was cut: the stored output is at most ${maxChars} characters of ${
      JSON.stringify(wrapUntrustedOutput(body, nonce)).length
    }.`,
  };
}

/**
 * Always an object (the loop treats anything else as no result). A long output
 * becomes `{ text, originalLength }` whose serialized form is at most
 * `maxChars` characters.
 */
function limit(output: JsonValue | undefined, maxChars: number): ToolOutput {
  if (output === undefined) return { status: 'ok' };
  const json = JSON.stringify(output) ?? 'null';
  if (json.length <= maxChars) return { status: 'ok', output };
  // The longest prefix whose serialized form fits. The serialized length never
  // shrinks when the prefix grows, so a binary search finds it.
  const wrap = (length: number) => ({
    text: json.slice(0, length),
    originalLength: json.length,
  });
  const fits = (length: number) =>
    JSON.stringify(wrap(length)).length <= maxChars;
  let low = 0;
  let high = maxChars;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(mid)) low = mid;
    else high = mid - 1;
  }
  return {
    status: 'ok',
    output: wrap(low),
    truncated: true,
    message: `The output was cut: the stored output is at most ${maxChars} characters of ${json.length}.`,
  };
}

function cut(text: string): string {
  return text.length <= MAX_MESSAGE_CHARS
    ? text
    : `${text.slice(0, MAX_MESSAGE_CHARS)}...`;
}

/** Takes one change of the user of the call; `true` without a quota. */
async function takeWrite(
  settings: GuardSettings,
  ctx: CallContext,
): Promise<boolean> {
  const quota = settings.writeQuota;
  if (!quota) return true;
  const userRef = (ctx.principal as { userRef?: unknown } | undefined)?.userRef;
  if (typeof userRef !== 'string') {
    throw new Error('The call has no user.');
  }
  return quota.quota.tryTake(userRef, quota.perMinute, quota.clock.now());
}
