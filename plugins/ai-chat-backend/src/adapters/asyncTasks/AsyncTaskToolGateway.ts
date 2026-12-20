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
  isTerminalAsyncTaskStatus,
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
import type {
  AsyncTaskWatchRepository,
  AuditLog,
  DelegationAsyncTaskBinding,
  Logger,
} from '../../application/ports';
import {
  matchesActionPattern,
  readPendingActionApproval,
  type Principal,
} from '../../domain';
import { dispatchAuth } from '../tokenExchange/context';
import type { TokenExchanger } from '../tokenExchange/exchange';
import { encryptTicket } from '../tokenExchange/jwe';
import type { TokenExchangeConfig } from '../../tokenExchangeConfig';
import {
  normalizeTaskArguments,
  prepareArgumentList,
  stripEnvelopeKeys,
  stripGrantKey,
  stripTicketKey,
  ticketKeyOf,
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

/** Shown when a dispatch that should carry a user ticket went out without one. */
export const DISPATCHED_WITHOUT_USER_AUTHORIZATION =
  'Dispatched without user authorization for upstream services.';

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
      /** Absent or disabled: no exchange and no ticket. */
      tokenExchange?: TokenExchangeConfig;
      exchange?: TokenExchanger;
      /** Optional watchdog store; failures while recording are logged and ignored. */
      watches?: Pick<AsyncTaskWatchRepository, 'recordDispatch'>;
      /**
       * Optional. Issues the waiting proactive report of a dispatched task.
       * Called only for a user-present dispatch whose watch was recorded; a
       * failure is logged and ignored.
       */
      proactiveReport?: (input: {
        sessionId: string;
        ownerRef: string;
        subjectToken: string;
        binding: DelegationAsyncTaskBinding;
      }) => Promise<unknown>;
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
    const cleaned = stripTrusted(normalized, source);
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
    let input = stripTrusted(normalized, source);
    const pendingApproval = principal.delegated
      ? undefined
      : readPendingActionApproval(ctx);
    const approval = pendingApproval
      ? {
          decidedBy: pendingApproval.approvedBy,
          createdAt: pendingApproval.approvedAt,
        }
      : await this.approvalOf(ctx.sessionId, call.callId);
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
    const issued = await this.issueTicket(source, input, envelope, opts.signal);
    const grant = await this.mintGrant(source, call, input, envelope);
    if (!grant.ok) return { status: 'error', message: grant.message };
    const ticketPointer = ticketKeyOf(source.envelopeKey);
    // The grant is bound to the task id the model gave, so read it before the
    // argument list is rearranged. The ticket slot is included so an argument
    // list gains one trailing object that can hold the envelope, the grant
    // and the ticket together.
    const slots = prepareArgumentList(input, source.argumentsPointer, [
      source.envelopeKey,
      ...(source.grantKey ? [source.grantKey] : []),
      ticketPointer,
    ]);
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
    if (issued.ticket) {
      const withTicket = writePointer(
        input,
        slots.rebase(ticketPointer),
        issued.ticket,
      );
      if (!withTicket.ok) {
        return { status: 'error', message: withTicket.message };
      }
      input = withTicket.value as JsonObject;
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
    const hidden = [...(grant.token ? [grant.token] : []), ...issued.secrets];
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
        message: scrubText(message, secrets, hidden),
      };
    }
    if (output.status !== 'ok') {
      await this.record(auditBase, 'fail');
      // A failing action may echo its input, which holds the grant and the
      // ticket. The output is scrubbed as well as the message.
      const known = [...secrets, ...hidden];
      return {
        ...output,
        ...(output.message
          ? { message: scrubText(output.message, secrets, hidden) }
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
    const trigger = dispatchAuth.current()?.trigger ?? 'model';
    const snapshot = scrubSnapshot(
      {
        ...mapped.snapshot,
        requestedBy: envelope.requestedBy,
        dispatchTrigger: trigger,
        ...(issued.note ? { note: issued.note } : {}),
      },
      secrets,
      hidden,
    );
    await this.record({ ...auditBase, taskId: snapshot.taskId }, 'success');
    if (this.deps.watches && !isTerminalAsyncTaskStatus(snapshot.status)) {
      const ids: Record<string, string> = {};
      if (snapshot.ids) {
        for (const [key, value] of Object.entries(snapshot.ids)) {
          if (typeof value === 'string') ids[key] = value;
        }
      }
      let recorded = false;
      try {
        await this.deps.watches.recordDispatch({
          sessionId: ctx.sessionId,
          taskId: snapshot.taskId,
          sourceId: source.id,
          ownerRef: envelope.requestedBy,
          ids,
          dispatchedAt: now,
          nextCheckAt: now,
        });
        recorded = true;
      } catch (error) {
        this.deps.logger.warn('Could not record async task watch', {
          sessionId: ctx.sessionId,
          taskId: snapshot.taskId,
          sourceId: source.id,
          error: error instanceof Error ? error.name : 'failed',
        });
      }
      // The proactive grant needs the user's own token, so it is issued only
      // when the user is present, never from inside a delegated run.
      const subjectToken = dispatchAuth.current()?.idpToken;
      if (
        recorded &&
        this.deps.proactiveReport &&
        subjectToken &&
        !principal.delegated
      ) {
        try {
          await this.deps.proactiveReport({
            sessionId: ctx.sessionId,
            ownerRef: envelope.requestedBy,
            subjectToken,
            binding: {
              taskId: snapshot.taskId,
              sourceId: source.id,
              toolId: source.statusAction,
              input: statusInputOf(mapped.snapshot, source),
            },
          });
        } catch (error) {
          this.deps.logger.warn('Could not issue proactive report grant', {
            sessionId: ctx.sessionId,
            taskId: snapshot.taskId,
            sourceId: source.id,
            error: error instanceof Error ? error.name : 'failed',
          });
        }
      }
    }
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
      const listed = await this.deps.inner.list(args.ctx);
      const tool = listed.find(item => item.id === source.statusAction);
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

  /**
   * Exchanges the request's identity-provider token and encrypts the result.
   * A missing token, a failed exchange, or a failed encryption dispatches
   * without a ticket. The raw token is never written here.
   */
  private async issueTicket(
    source: AsyncTaskSourceConfig,
    input: JsonObject,
    envelope: TaskEnvelope,
    signal: AbortSignal,
  ): Promise<{ ticket?: string; note?: string; secrets: string[] }> {
    const exchange = this.deps.tokenExchange;
    if (!exchange?.enabled || !source.humanIdentity.enabled) {
      return { secrets: [] };
    }
    const taskId = readPointer(input, source.humanIdentity.taskIdPath ?? '');
    if (typeof taskId !== 'string' || taskId.trim().length === 0) {
      return { secrets: [] };
    }
    const auth = dispatchAuth.current();
    const token = auth?.idpToken;
    if (!token || !this.deps.exchange) {
      this.deps.logger.warn('async task dispatched without a user ticket', {
        reason: 'no-token',
      });
      return { note: DISPATCHED_WITHOUT_USER_AUTHORIZATION, secrets: [] };
    }
    let exchanged: { accessToken: string; refreshToken?: string };
    try {
      exchanged = await this.deps.exchange.exchange(token, signal);
    } catch {
      this.deps.logger.warn('async task dispatched without a user ticket', {
        reason: 'exchange-failed',
      });
      return { note: DISPATCHED_WITHOUT_USER_AUTHORIZATION, secrets: [] };
    }
    const secrets = [
      exchanged.accessToken,
      ...(exchanged.refreshToken ? [exchanged.refreshToken] : []),
    ];
    try {
      const exp =
        Math.floor(this.deps.clock.now().getTime() / 1000) +
        exchange.ticketTtlSeconds;
      const ticket = encryptTicket(
        {
          workflowId: taskId.trim(),
          requestedBy: envelope.requestedBy,
          exp,
          trigger: auth?.trigger ?? 'model',
          accessToken: exchanged.accessToken,
          ...(exchanged.refreshToken
            ? { refreshToken: exchanged.refreshToken }
            : {}),
        },
        exchange.encryptionKey ?? Buffer.alloc(0),
      );
      return { ticket, secrets: [...secrets, ticket] };
    } catch {
      this.deps.logger.warn('async task dispatched without a user ticket', {
        reason: 'encrypt-failed',
      });
      return { note: DISPATCHED_WITHOUT_USER_AUTHORIZATION, secrets };
    }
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
  hidden: readonly string[],
): string {
  return scrubCredentialText(message, [...secrets, ...hidden]).slice(0, 2000);
}

function scrubSnapshot(
  snapshot: AsyncTaskSnapshot,
  secrets: readonly string[],
  hidden: readonly string[],
): AsyncTaskSnapshot {
  return publicAsyncTask(redactCredentials(snapshot, [...secrets, ...hidden]));
}

function stripTrusted(
  input: JsonObject,
  source: AsyncTaskSourceConfig,
): JsonObject {
  return stripTicketKey(
    stripGrantKey(
      stripEnvelopeKeys(input, source.envelopeKey, source.argumentsPointer),
      source.grantKey,
      source.argumentsPointer,
    ),
    ticketKeyOf(source.envelopeKey),
    source.argumentsPointer,
  );
}
