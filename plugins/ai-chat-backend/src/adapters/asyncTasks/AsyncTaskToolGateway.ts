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
  publicAsyncTask,
  type AsyncTaskSnapshot,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type {
  CallContext,
  Clock,
  ItemLog,
  JsonObject,
  PolicySettings,
  ToolCallItem,
  ToolDescriptor,
  ToolGateway,
  ToolOutput,
  ValidationResult,
} from '@kwkevinchan/ai-chat-harness';
import type { AsyncTaskSourceConfig } from '../../config/asyncTaskSource';
import type { AuditLog, Logger } from '../../application/ports';
import { matchesActionPattern, type Principal } from '../../domain';
import { dispatchAuth } from '../tokenExchange/context';
import type { TokenExchanger } from '../tokenExchange/exchange';
import type { TokenExchangeConfig } from '../../config/tokenExchange';
import { taskIdOf, withoutChatFields, writeChatFields } from './dispatchInput';
import {
  hasExcessiveNesting,
  normalizeTaskArguments,
  type TaskEnvelope,
} from './envelope';
import { issueTicket } from './issueTicket';
import { mapStartOutput } from './mapTask';
import { mintGrant } from './mintGrant';
import { refreshTask } from './refreshTask';
import {
  collectSecrets,
  containsCredential,
  redactCredentials,
  scrubCredentialText,
} from './tokenGuard';

const REFUSAL =
  'The arguments contain a credential (a bearer token or a token-shaped string) and were refused.';
const NESTING_REFUSAL =
  'The arguments exceed the maximum nesting depth and were refused.';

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
    if (hasExcessiveNesting(input)) {
      return { valid: false, message: NESTING_REFUSAL };
    }
    const secrets = collectSecrets(ctx.principal);
    const accepted = this.withoutCredential(input, source, secrets);
    if (!accepted.ok) {
      return {
        valid: false,
        message: REFUSAL,
        input: redactCredentials(accepted.refused, secrets),
      };
    }
    if (hasExcessiveNesting(accepted.input)) {
      return { valid: false, message: NESTING_REFUSAL };
    }
    const cleaned = withoutChatFields(source, accepted.input);
    // The grant is bound to a task id, and a missing one fails only after the
    // user approved the call. Refuse it now, while the model can still add it.
    if (
      source.humanIdentity.enabled &&
      taskIdOf(cleaned, source) === undefined
    ) {
      return {
        valid: false,
        message: `${toolId} needs a task id at ${source.humanIdentity.taskIdPath} in its input (for the Temporal preset, workflowId), because the approval is bound to that task. Add one and call it again.`,
        input: cleaned,
      };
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
    if (hasExcessiveNesting(call.input)) {
      return { status: 'error', message: NESTING_REFUSAL };
    }
    const secrets = collectSecrets(ctx.principal);
    const accepted = this.withoutCredential(call.input, source, secrets);
    if (!accepted.ok) return { status: 'error', message: REFUSAL };
    if (hasExcessiveNesting(accepted.input)) {
      return { status: 'error', message: NESTING_REFUSAL };
    }
    const principal = principalOf(ctx.principal);
    if (!principal) {
      return { status: 'error', message: 'The call has no signed-in user.' };
    }
    const input = withoutChatFields(source, accepted.input);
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
    const issued = await issueTicket(
      this.deps,
      source,
      input,
      envelope,
      opts.signal,
    );
    const grant = await mintGrant(
      this.deps.clock,
      source,
      call,
      input,
      envelope,
    );
    if (!grant.ok) return { status: 'error', message: grant.message };
    // The grant is bound to the task id the model gave: `mintGrant` read it
    // before the argument list is rearranged here.
    const written = writeChatFields(input, source, {
      envelope,
      grant: grant.token,
      ticket: issued.ticket,
    });
    if (!written.ok) return { status: 'error', message: written.message };
    const forwarded: ToolCallItem = { ...call, input: written.input };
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
    return { status: 'ok', output: snapshot };
  }

  /** See `refreshTask`. */
  refresh(args: {
    snapshot: AsyncTaskSnapshot;
    ctx: CallContext;
    signal: AbortSignal;
  }): Promise<AsyncTaskSnapshot | undefined> {
    return refreshTask(this.deps, args);
  }

  /** `input` with its arguments as objects, or the form of it that holds a credential. */
  private withoutCredential(
    input: JsonObject,
    source: AsyncTaskSourceConfig,
    secrets: readonly string[],
  ): { ok: true; input: JsonObject } | { ok: false; refused: JsonObject } {
    const normalized = normalizeTaskArguments(input, source);
    for (const form of [input, normalized]) {
      if (containsCredential(form, secrets)) {
        this.deps.logger.warn('async task dispatch refused a credential');
        return { ok: false, refused: form };
      }
    }
    return { ok: true, input: normalized };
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
