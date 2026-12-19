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

import Ajv from 'ajv';
import {
  decidePolicy,
  type Clock,
  type IdGenerator,
  type ItemLog,
  type JsonObject,
  type ToolCallItem,
  type ToolGateway,
} from '@kwkevinchan/ai-chat-harness';
import {
  isAsyncTaskSnapshot,
  type AsyncTaskSnapshot,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { DirectStartRejected, type Principal } from '../../domain';
import type { RunSupervisor } from '../RunSupervisor';
import type { DispatchAuthStore } from '../dispatchContext';
import { assertNotChildSession, assertOwnerCanRead } from '../sessionRead';
import type { RunSettings } from '../buildRunRequest';
import type {
  AccessControl,
  AgentCatalog,
  Logger,
  RunRepository,
  SessionRepository,
} from '../ports';

export type StartAsyncTaskResult = {
  callId: string;
  runId: string;
  task?: AsyncTaskSnapshot;
  error?: string;
};

/** A plain object. Values the harness JSON type rejects are dropped later. */
type PlainObject = { [key: string]: unknown };

/**
 * The source fields a direct start reads. The config reader fills the rest;
 * this use case does not import it.
 */
export type DirectStartSource = {
  id: string;
  dispatchActions: readonly string[];
  envelopeKey: string;
  grantKey?: string;
  argumentsPointer?: string;
  directStart?: {
    title?: string;
    inputSchema: PlainObject;
    defaults?: PlainObject;
    dispatchAction?: string;
  };
  humanIdentity?: {
    /** JSON pointer of the task id in the start input. */
    taskIdPath?: string;
  };
};

/**
 * Starts one dispatch from the direct-start button. A short leased run holds
 * a tool call and an approval by the user, then the same gateway that a model
 * dispatch uses runs the call. There is no approval prompt. The run is
 * completed when the result is stored, or failed when it cannot be stored, so
 * it is not left running.
 */
export class StartAsyncTask {
  constructor(
    private readonly deps: {
      sessions: SessionRepository;
      access: Pick<AccessControl, 'canReadSession'>;
      runs: RunRepository;
      items: ItemLog;
      tools: ToolGateway;
      agents: AgentCatalog;
      sources: readonly DirectStartSource[];
      dispatchAuth: DispatchAuthStore;
      /** Removes a model-supplied envelope, grant, and ticket from the input. */
      cleanInput: (
        source: Pick<
          DirectStartSource,
          'envelopeKey' | 'grantKey' | 'argumentsPointer'
        >,
        input: JsonObject,
      ) => JsonObject;
      clock: Clock;
      ids: IdGenerator;
      /** Gives the direct start a place among the runs of this backend. */
      supervisor: Pick<RunSupervisor, 'reserve'>;
      logger: Logger;
      settings: RunSettings;
    },
  ) {}

  async execute(input: {
    principal: Principal;
    sessionId: string;
    sourceId: string;
    input: PlainObject;
  }): Promise<StartAsyncTaskResult> {
    const session = await this.deps.sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, input.principal);
    assertNotChildSession(session);
    const source = this.deps.sources.find(item => item.id === input.sourceId);
    if (!source?.directStart) {
      throw new DirectStartRejected('This source cannot be started directly');
    }
    const actionId = directStartActionId(source);
    if (!actionId) {
      throw new DirectStartRejected('This source has no dispatch action');
    }
    const merged = withGeneratedTaskId(
      mergeDefaults(
        source.directStart.defaults &&
          asHarnessJson(source.directStart.defaults),
        asHarnessJson(input.input),
      ),
      source.humanIdentity?.taskIdPath,
      input.sessionId,
    );
    assertSchema(
      asHarnessJson(source.directStart.inputSchema),
      merged,
      source.id,
    );
    const policy = decidePolicy(
      await this.toolOf(input, actionId),
      await this.deps.agents.policy(),
    );
    if (policy === 'deny') {
      throw new DirectStartRejected('The dispatch action is not allowed', 403);
    }
    let cleaned = this.deps.cleanInput(source, merged);
    // Same check a model dispatch gets in `validate`: a credential in the
    // input is refused before anything is written to the session log.
    const validation = await this.deps.tools.validate(actionId, cleaned, {
      sessionId: input.sessionId,
      runId: 'direct-start',
      principal: input.principal,
    });
    if (!validation.valid) {
      throw new DirectStartRejected(validation.message);
    }
    if (validation.input) cleaned = validation.input;
    // Counted like a message: a place on this backend (BackendBusy or
    // ShuttingDown refuses before anything is written), and runs.start
    // applies the per-user run limit.
    const slot = this.deps.supervisor.reserve();
    let run: Awaited<ReturnType<RunRepository['start']>>;
    try {
      run = await this.deps.runs.start(input.sessionId);
    } catch (error) {
      slot.release();
      throw error;
    }
    const callId = this.deps.ids.next();
    try {
      const tool = await this.toolOf(
        { ...input, sessionId: input.sessionId },
        actionId,
        run.id,
      );
      const [stored] = await this.deps.items.append(
        input.sessionId,
        [
          {
            kind: 'tool_call',
            callId,
            toolId: actionId,
            input: cleaned,
            schemaHash: tool.schemaHash,
            policy: 'ask',
            readOnly: false,
            step: 0,
            position: 0,
          },
          {
            kind: 'approval',
            callId,
            decision: 'allow',
            decidedBy: input.principal.userRef,
          },
        ],
        run.fence,
      );
      await this.deps.items.append(
        input.sessionId,
        [{ kind: 'tool_started', callId }],
        run.fence,
      );
      const seconds = this.deps.settings.limits.toolTimeoutSeconds;
      const signal = AbortSignal.timeout(Math.max(1, seconds) * 1000);
      const parent = this.deps.dispatchAuth.current();
      const output = await this.deps.dispatchAuth.run(
        {
          idpToken: parent?.idpToken,
          trigger: 'user',
          runId: run.id,
          leaseOwner: run.fence.leaseOwner,
          sessionId: input.sessionId,
          userRef: input.principal.userRef,
        },
        () =>
          this.deps.tools.execute(
            stored as ToolCallItem,
            {
              sessionId: input.sessionId,
              runId: run.id,
              principal: input.principal,
            },
            { signal },
          ),
      );
      await this.deps.items.append(
        input.sessionId,
        [
          {
            kind: 'tool_result',
            callId,
            status: output.status,
            ...(output.output !== undefined ? { output: output.output } : {}),
            ...(output.message ? { message: output.message } : {}),
            ...(output.truncated ? { truncated: true } : {}),
          },
        ],
        run.fence,
      );
      await this.deps.runs.transition(run.id, 'completed', {
        leaseOwner: run.fence.leaseOwner,
      });
      const task =
        output.status === 'ok' && isAsyncTaskSnapshot(output.output)
          ? output.output
          : undefined;
      return {
        callId,
        runId: run.id,
        ...(task ? { task } : {}),
        ...(output.status !== 'ok'
          ? { error: output.message ?? 'The task was not dispatched.' }
          : {}),
      };
    } catch (error) {
      await this.fail(
        input.sessionId,
        run.id,
        run.fence.leaseOwner,
        callId,
        error,
      );
      throw error;
    } finally {
      slot.release();
    }
  }

  private async toolOf(
    input: { principal: Principal; sessionId: string },
    actionId: string,
    runId = 'direct-start',
  ) {
    const tools = await this.deps.tools.list({
      sessionId: input.sessionId,
      runId,
      principal: input.principal,
    });
    const tool = tools.find(item => item.id === actionId);
    if (!tool) {
      throw new DirectStartRejected('The dispatch action is not available');
    }
    return tool;
  }

  private async fail(
    sessionId: string,
    runId: string,
    leaseOwner: string,
    callId: string,
    error: unknown,
  ): Promise<void> {
    const message =
      error instanceof Error ? error.message : 'The task was not dispatched.';
    try {
      await this.deps.items.append(
        sessionId,
        [
          {
            kind: 'tool_result',
            callId,
            status: 'error',
            message: message.slice(0, 500),
          },
        ],
        { runId, leaseOwner },
      );
    } catch {
      this.deps.logger.warn('direct start could not store an error result');
    }
    try {
      await this.deps.runs.transition(runId, 'failed', {
        leaseOwner,
        endReason: 'direct-start',
      });
    } catch {
      this.deps.logger.warn('direct start could not end its run');
    }
  }
}

/** Drops values the harness JSON type does not allow, such as `undefined`. */
function asHarnessJson(value: PlainObject): JsonObject {
  return JSON.parse(JSON.stringify(value)) as JsonObject;
}

/**
 * When the form leaves the task id empty (missing or blank) and the source
 * names a task id path, writes a generated one: the session id and a random
 * suffix. A task id the user typed, or one from the defaults, is kept.
 */
function withGeneratedTaskId(
  input: JsonObject,
  taskIdPath: string | undefined,
  sessionId: string,
): JsonObject {
  if (!taskIdPath) return input;
  const current = readPointer(input, taskIdPath);
  if (typeof current === 'string' && current.trim().length > 0) return input;
  if (current !== undefined && typeof current !== 'string') return input;
  const written = writePointer(
    input,
    taskIdPath,
    `${sessionId}-${crypto.randomUUID().slice(0, 8)}`,
  );
  return written.ok ? (written.value as JsonObject) : input;
}

/** The exact action a direct start uses, when the source offers one. */
function directStartActionId(source: DirectStartSource): string | undefined {
  const direct = source.directStart;
  if (!direct) return undefined;
  if (direct.dispatchAction) return direct.dispatchAction;
  return source.dispatchActions.find(action => !action.includes('*'));
}

function pointerSegments(pointer: string): string[] {
  return pointer
    .split('/')
    .slice(1)
    .map(segment => segment.replace(/~1/g, '/').replace(/~0/g, '~'));
}

/** Reads a JSON pointer. The application layer does not import adapters. */
function readPointer(value: unknown, pointer: string): unknown {
  let current = value;
  for (const segment of pointerSegments(pointer)) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

type PointerWrite = { ok: true; value: unknown } | { ok: false };

/**
 * A deep copy of an object with a string at a JSON pointer. A missing object
 * along the path is created; a value of another shape is an error.
 */
function writePointer(
  root: JsonObject,
  pointer: string,
  value: string,
): PointerWrite {
  const segments = pointerSegments(pointer);
  if (segments.length === 0 || segments.some(s => s === '__proto__')) {
    return { ok: false };
  }
  const clone = JSON.parse(JSON.stringify(root)) as Record<string, unknown>;
  let parent = clone;
  for (const segment of segments.slice(0, -1)) {
    const next = parent[segment];
    if (next === undefined) {
      parent[segment] = {};
    } else if (
      typeof next !== 'object' ||
      next === null ||
      Array.isArray(next)
    ) {
      return { ok: false };
    }
    parent = parent[segment] as Record<string, unknown>;
  }
  parent[segments[segments.length - 1]] = value;
  return { ok: true, value: clone };
}

function mergeDefaults(
  defaults: JsonObject | undefined,
  input: JsonObject,
): JsonObject {
  return { ...(defaults ?? {}), ...input };
}

function assertSchema(
  schema: JsonObject,
  input: JsonObject,
  sourceId: string,
): void {
  const validate = new Ajv({ strict: false, allErrors: true }).compile(schema);
  if (!validate(input)) {
    throw new DirectStartRejected(
      `The input does not match the form for ${sourceId}`,
    );
  }
}
