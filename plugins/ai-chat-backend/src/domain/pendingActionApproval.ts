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

import type { CallContext } from '@kwkevinchan/ai-chat-harness';

/**
 * Backend-only proof that a pending action was approved by the session owner.
 * Attached to `CallContext` with a module-private Symbol so neither model
 * tool inputs nor HTTP requests can supply or forge it.
 */
const PENDING_ACTION_APPROVAL = Symbol('ai-chat.pendingActionApproval');

/** Who approved a pending action, and when. */
export type PendingActionApproval = {
  actionId: string;
  approvedBy: string;
  approvedAt: string;
};

/**
 * Returns a new context that carries `approval` for this in-process call
 * only. The original `ctx` is left unchanged.
 */
export function withPendingActionApproval(
  ctx: CallContext,
  approval: PendingActionApproval,
): CallContext {
  return Object.assign({}, ctx, { [PENDING_ACTION_APPROVAL]: approval });
}

/**
 * The pending-action approval attached to `ctx`, if any. Missing or malformed
 * values (empty `actionId`, `approvedBy`, or `approvedAt`) are ignored.
 */
export function readPendingActionApproval(
  ctx: CallContext,
): PendingActionApproval | undefined {
  const value = Object.getOwnPropertyDescriptor(
    ctx,
    PENDING_ACTION_APPROVAL,
  )?.value;
  if (!isPendingActionApproval(value)) return undefined;
  return value;
}

function isPendingActionApproval(
  value: unknown,
): value is PendingActionApproval {
  if (typeof value !== 'object' || value === null) return false;
  const { actionId, approvedBy, approvedAt } = value as Record<string, unknown>;
  return (
    typeof actionId === 'string' &&
    actionId.length > 0 &&
    typeof approvedBy === 'string' &&
    approvedBy.length > 0 &&
    typeof approvedAt === 'string' &&
    approvedAt.length > 0
  );
}
