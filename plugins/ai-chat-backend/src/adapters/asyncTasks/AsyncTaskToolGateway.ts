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

import {
  asyncTaskGrantFingerprint,
  mintAsyncTaskGrant,
  publicAsyncTask,
  type AsyncTaskSnapshot,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  decidePolicy,
  type CallContext,
  type Clock,
  type ItemLog,
  type JsonObject,
  type PolicySettings,
  type ToolCallItem,
  type ToolDescriptor,
  type ToolGateway,
  type ToolOutput,
  type ValidationResult,
} from '@kwkevinchan/ai-chat-harness';
import type { AsyncTaskSourceConfig } from '../../asyncTasksConfig';
import type { AuditLog, Logger } from '../../application/ports';
import type { Principal } from '../../domain';
import { matchesActionPattern } from '../../domain/toolset';
import {
  normalizeTaskArguments,
  prepareArgumentList,
  stripEnvelopeKeys,
  stripGrantKey,
  type TaskEnvelope,
} from './envelope';
import { mapStartOutput, mapStatusOutput, statusInputOf } from './mapTask';
import { readPointer, writePointer } from './pointer';
import {
  collectSecrets,
  containsCredential,
  redactCredentials,
  scrubCredentialText,
} from './tokenGuard';

const REFUSAL =
  'The arguments contain a credential (a bearer token or a token-shaped string) and were refused.';

/**
 * Wraps the actions gateway for the dispatch actions of `aiChat.asyncTasks`.
 * A dispatch returns the mapped task reference immediately. It does not poll
 * or wait for the task. Every other tool is passed through unchanged.
 */
export class AsyncTaskToolGateway implements ToolGateway {
  constructor(
    private readonly deps: {
      inner: ToolGateway;
      sources: readonly AsyncTaskSourceConfig[];
      items: ItemLog;
      audit: AuditLog;
      clock: Clock;
      logger: Logger;
      policy: () => Promise<PolicySettings>;
    },
  ) {}

  list(
    ctx: CallContext,
    opts?: { signal: AbortSignal },
  ): Promise<ToolDescriptor[]> {
    return this.deps.inner.list(ctx, opts);
  }

  async validate(
    toolId: string,
    input: JsonObject,
    ctx: CallContext,
    opts?: { signal: AbortSignal },
  ): Promise<ValidationResult> {
    const source = this.sourceOf(toolId);
    if (!source) return this.deps.inner.validate(toolId, input, ctx, opts);
    const secrets = collectSecrets(ctx.principal);
    if (containsCredential(input, secrets)) {
      this.deps.logger.warn('async task dispatch refused a credential');
      return {
        valid: false,
        message: REFUSAL,
        input: redactCredentials(input, secrets),
      };
    }
    const normalized = normalizeTaskArguments(input, source);
    if (containsCredential(normalized, secrets)) {
      this.deps.logger.warn('async task dispatch refused a credential');
      return {
        valid: false,
        message: REFUSAL,
        input: redactCredentials(normalized, secrets),
      };
    }
    const cleaned = stripGrantKey(
      stripEnvelopeKeys(
        normalized,
        source.envelopeKey,
        source.argumentsPointer,
      ),
      source.grantKey,
      source.argumentsPointer,
    );
    // The grant is bound to a task id, and a missing one fails only after the
    // user approved the call. Refuse it now, while the model can still add it.
    if (source.humanIdentity.enabled) {
      const taskId = readPointer(
        cleaned,
        source.humanIdentity.taskIdPath ?? '',
      );
      if (typeof taskId !== 'string' || taskId.trim().length === 0) {
        return {
          valid: false,
          message: `${toolId} needs a task id at ${source.humanIdentity.taskIdPath} in its input (for the Temporal preset, workflowId), because the approval is bound to that task. Add one and call it again.`,
          input: cleaned,
        };
      }
    }
    const inner = await this.deps.inner.validate(toolId, cleaned, ctx, opts);
    if (!inner.valid) return { ...inner, input: cleaned };
    return { valid: true, input: cleaned };
  }

  async execute(
    call: ToolCallItem,
    ctx: CallContext,
    opts: { signal: AbortSignal },
  ): Promise<ToolOutput> {
    const source = this.sourceOf(call.toolId);
    if (!source) return this.deps.inner.execute(call, ctx, opts);
    const secrets = collectSecrets(ctx.principal);
    if (containsCredential(call.input, secrets)) {
      this.deps.logger.warn('async task dispatch refused a credential');
      return { status: 'error', message: REFUSAL };
    }
    const normalized = normalizeTaskArguments(call.input, source);
    if (containsCredential(normalized, secrets)) {
      this.deps.logger.warn('async task dispatch refused a credential');
      return { status: 'error', message: REFUSAL };
    }
    const principal = principalOf(ctx.principal);
    if (!principal) {
      return { status: 'error', message: 'The call has no signed-in user.' };
    }
    let input = stripGrantKey(
      stripEnvelopeKeys(
        normalized,
        source.envelopeKey,
        source.argumentsPointer,
      ),
      source.grantKey,
      source.argumentsPointer,
    );
    const approval = await this.approvalOf(ctx.sessionId, call.callId);
    const needsDecision = call.policy === 'ask' || call.readOnly !== true;
    if (needsDecision && !approval) {
      return {
        status: 'error',
        message: 'This call has no approval, so it was not dispatched.',
      };
    }
    const now = this.deps.clock.now().toISOString();
    const envelope: TaskEnvelope = {
      requestedBy: principal.userRef,
      approvedBy: approval?.decidedBy ?? principal.userRef,
      requestedAt: call.createdAt,
      approvedAt: approval?.createdAt ?? now,
      correlationId: call.callId,
      policy: approval ? 'approval' : 'allow',
    };
    const grant = await this.mintGrant(source, call, input, envelope);
    if (!grant.ok) return { status: 'error', message: grant.message };
    // The grant is bound to the task id the model gave, so read it before the
    // argument list is rearranged.
    const slots = prepareArgumentList(
      input,
      source.argumentsPointer,
      source.grantKey
        ? [source.envelopeKey, source.grantKey]
        : [source.envelopeKey],
    );
    input = slots.input;
    if (grant.token) {
      const withGrant = writePointer(
        input,
        slots.rebase(source.grantKey ?? ''),
        grant.token,
      );
      if (!withGrant.ok) return { status: 'error', message: withGrant.message };
      input = withGrant.value as JsonObject;
    }
    const withEnvelope = writePointer(
      input,
      slots.rebase(source.envelopeKey),
      envelope,
    );
    if (!withEnvelope.ok) {
      return { status: 'error', message: withEnvelope.message };
    }
    const forwarded: ToolCallItem = {
      ...call,
      input: withEnvelope.value as JsonObject,
    };
    const auditBase = {
      eventId: 'async-task-dispatch' as const,
      actorRef: principal.userRef,
      sessionId: ctx.sessionId,
      runId: ctx.runId,
      callId: call.callId,
      toolId: call.toolId,
      sourceId: source.id,
      requestedBy: envelope.requestedBy,
      approvedBy: envelope.approvedBy,
      approval: envelope.policy,
      ...(grant.meta
        ? {
            grantId: grant.meta.jti,
            grantExpiresAt: grant.meta.expiresAt,
            grantFingerprint: grant.meta.fingerprint,
          }
        : {}),
    };
    let output: ToolOutput;
    try {
      output = await this.deps.inner.execute(forwarded, ctx, opts);
    } catch (error) {
      await this.record(auditBase, 'fail');
      if (opts.signal.aborted) throw error;
      const message =
        error instanceof Error ? error.message : 'The dispatch action failed.';
      return {
        status: 'error',
        message: scrubText(message, secrets, grant.token),
      };
    }
    if (output.status !== 'ok') {
      await this.record(auditBase, 'fail');
      // A failing action may echo its input, which holds the grant. The
      // output is scrubbed as well as the message.
      const known = [...secrets, ...(grant.token ? [grant.token] : [])];
      return {
        ...output,
        ...(output.message
          ? { message: scrubText(output.message, secrets, grant.token) }
          : {}),
        ...(output.output !== undefined
          ? { output: redactCredentials(output.output, known) }
          : {}),
      };
    }
    const mapped = mapStartOutput({
      output: output.output,
      source,
      sessionId: ctx.sessionId,
      now,
    });
    if (!mapped.ok) {
      await this.record(auditBase, 'fail');
      return { status: 'error', message: mapped.message };
    }
    const snapshot = scrubSnapshot(mapped.snapshot, secrets, grant.token);
    await this.record({ ...auditBase, taskId: snapshot.taskId }, 'success');
    return { status: 'ok', output: snapshot };
  }

  /**
   * Reads the status action once, and once more when the task continued as
   * new. A missing, slow or failing source returns `undefined`. The call does
   * not throw.
   */
  async refresh(args: {
    snapshot: AsyncTaskSnapshot;
    ctx: CallContext;
    signal: AbortSignal;
  }): Promise<AsyncTaskSnapshot | undefined> {
    const source = this.deps.sources.find(
      item => item.id === args.snapshot.sourceId,
    );
    if (!source) return undefined;
    try {
      const tool = (await this.deps.inner.list(args.ctx)).find(
        item => item.id === source.statusAction,
      );
      if (!tool || tool.readOnly !== true) {
        this.deps.logger.warn('async task status was skipped', {
          reason: 'not-readable',
        });
        return undefined;
      }
      const policy = decidePolicy(tool, await this.deps.policy());
      if (policy !== 'allow') {
        this.deps.logger.warn('async task status was skipped', {
          reason: 'not-allowed',
        });
        return undefined;
      }
      const secrets = collectSecrets(args.ctx.principal);
      const first = await this.readStatus(source, args.snapshot, tool, args);
      if (!first) return undefined;
      const raw = first.followRunId
        ? (await this.readStatus(source, first.snapshot, tool, args))
            ?.snapshot ?? first.snapshot
        : first.snapshot;
      return publicAsyncTask(redactCredentials(raw, secrets));
    } catch (error) {
      if (args.signal.aborted) {
        this.deps.logger.warn('async task status was skipped', {
          reason: 'timeout',
        });
        return undefined;
      }
      this.deps.logger.warn('async task status was skipped', {
        reason: error instanceof Error ? error.name : 'failed',
      });
      return undefined;
    }
  }

  private async readStatus(
    source: AsyncTaskSourceConfig,
    snapshot: AsyncTaskSnapshot,
    tool: ToolDescriptor,
    args: { ctx: CallContext; signal: AbortSignal },
  ): Promise<
    { snapshot: AsyncTaskSnapshot; followRunId?: string } | undefined
  > {
    const input = statusInputOf(snapshot, source);
    if (containsCredential(input, collectSecrets(args.ctx.principal))) {
      this.deps.logger.warn('async task status was skipped', {
        reason: 'credential',
      });
      return undefined;
    }
    const call: ToolCallItem = {
      kind: 'tool_call',
      sessionId: args.ctx.sessionId,
      runId: args.ctx.runId,
      seq: 0,
      createdAt: this.deps.clock.now().toISOString(),
      callId: `async-status-${snapshot.taskId}`,
      toolId: source.statusAction,
      input,
      schemaHash: tool.schemaHash,
      policy: 'allow',
      readOnly: true,
      step: 0,
      position: 0,
    };
    const output = await this.deps.inner.execute(call, args.ctx, {
      signal: args.signal,
    });
    if (output.status !== 'ok') {
      this.deps.logger.warn('async task status was skipped', {
        reason: output.status,
      });
      return undefined;
    }
    return mapStatusOutput({
      current: snapshot,
      output: output.output,
      source,
      now: this.deps.clock.now().toISOString(),
    });
  }

  private async mintGrant(
    source: AsyncTaskSourceConfig,
    call: ToolCallItem,
    input: JsonObject,
    envelope: TaskEnvelope,
  ): Promise<
    | {
        ok: true;
        token?: string;
        meta?: { jti: string; expiresAt: string; fingerprint: string };
      }
    | { ok: false; message: string }
  > {
    if (!source.humanIdentity.enabled) return { ok: true };
    const taskId = readPointer(input, source.humanIdentity.taskIdPath ?? '');
    if (typeof taskId !== 'string' || taskId.trim().length === 0) {
      return {
        ok: false,
        message:
          'The start input has no task id at the configured path, so no grant was issued.',
      };
    }
    const issued = this.deps.clock.now();
    const expires = new Date(
      issued.getTime() + source.humanIdentity.ttlSeconds * 1000,
    );
    const jti = crypto.randomUUID();
    const token = await mintAsyncTaskGrant({
      secret: source.humanIdentity.secret ?? '',
      claims: {
        jti,
        taskId: taskId.trim(),
        requestedBy: envelope.requestedBy,
        approvedBy: envelope.approvedBy,
        action: call.toolId,
        audience: source.humanIdentity.audience ?? '',
        issuedAt: issued.toISOString(),
        expiresAt: expires.toISOString(),
        correlationId: call.callId,
      },
    });
    return {
      ok: true,
      token,
      meta: {
        jti,
        expiresAt: expires.toISOString(),
        fingerprint: await asyncTaskGrantFingerprint(token),
      },
    };
  }

  private async approvalOf(
    sessionId: string,
    callId: string,
  ): Promise<{ decidedBy: string; createdAt: string } | undefined> {
    const items = await this.deps.items.read(sessionId);
    for (const item of items) {
      if (
        item.kind === 'approval' &&
        item.callId === callId &&
        item.decision === 'allow'
      ) {
        return { decidedBy: item.decidedBy, createdAt: item.createdAt };
      }
    }
    return undefined;
  }

  private sourceOf(toolId: string): AsyncTaskSourceConfig | undefined {
    return this.deps.sources.find(source =>
      source.dispatchActions.some(pattern =>
        matchesActionPattern(pattern, toolId),
      ),
    );
  }

  private async record(
    event: Parameters<AuditLog['begin']>[0],
    how: 'success' | 'fail',
  ): Promise<void> {
    try {
      const span = await this.deps.audit.begin(event);
      if (how === 'success') await span.success();
      else await span.fail('The async task was not dispatched.');
    } catch (error) {
      this.deps.logger.warn('Could not record an async task dispatch', {
        error: error instanceof Error ? error.name : 'Error',
      });
    }
  }
}

function principalOf(value: unknown): Principal | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { userRef, credentials } = value as Partial<Principal>;
  if (typeof userRef !== 'string') return undefined;
  if (typeof credentials !== 'object' || credentials === null) return undefined;
  return value as Principal;
}

function scrubText(
  message: string,
  secrets: readonly string[],
  grant: string | undefined,
): string {
  return scrubCredentialText(
    message,
    grant ? [...secrets, grant] : secrets,
  ).slice(0, 2000);
}

function scrubSnapshot(
  snapshot: AsyncTaskSnapshot,
  secrets: readonly string[],
  grant: string | undefined,
): AsyncTaskSnapshot {
  return publicAsyncTask(
    redactCredentials(snapshot, [...secrets, ...(grant ? [grant] : [])]),
  );
}
