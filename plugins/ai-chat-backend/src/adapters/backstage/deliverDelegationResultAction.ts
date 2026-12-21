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
  AuthService,
  UserInfoService,
} from '@backstage/backend-plugin-api';
import type { ActionsRegistryService } from '@backstage/backend-plugin-api/alpha';
import {
  AuthenticationError,
  ConflictError,
  InputError,
  NotAllowedError,
  NotFoundError,
} from '@backstage/errors';
import { z as zod } from 'zod';
import type {
  DelegationService,
  DeliverDelegationResultInput,
} from '../../application/delegation/DelegationService';
import { DelegationNotFound, DelegationWorkflowError } from '../../domain';

/** Action name registered on the `ai-chat` plugin (full id `ai-chat:deliver-delegation-result`). */
export const DELIVER_DELEGATION_RESULT_ACTION_NAME =
  'deliver-delegation-result';

const payloadValidator = zod.object({
  delegationId: zod.string().min(1),
  owner: zod.string().min(1),
  conversationId: zod.string().min(1),
  status: zod.enum([
    'completed',
    'failed',
    'stopped',
    'cancelled',
    'timed_out',
    'expired',
  ]),
  summary: zod.string(),
  reason: zod.string().optional(),
  workspaceId: zod.string().optional(),
  usedTokens: zod.number().optional(),
  toolCalls: zod.number().optional(),
  executionMs: zod.number().optional(),
  circuitBreakerTripped: zod.boolean().optional(),
  lostWorktreeStepId: zod.string().optional(),
  steps: zod
    .array(
      zod.object({
        stepId: zod.string(),
        title: zod.string(),
        kind: zod.enum(['agent', 'workflow']).optional(),
        entityRef: zod.string().optional(),
        status: zod.string(),
        summary: zod.string().optional(),
        error: zod.string().optional(),
      }),
    )
    .optional(),
});

/**
 * Registers the `ai-chat:deliver-delegation-result` Backstage Action that
 * external delegation workflows invoke once their final result is finalized.
 *
 * Security checks enforced on every invocation:
 * 1. Caller must authenticate as a Backstage `user` principal.
 * 2. Authenticated `userEntityRef` must equal `payload.owner`.
 * 3. `delegationId` must belong to `(owner, conversationId)`.
 * 4. The external delegation workflow's `delegationStatus` query must confirm
 *    `resultFinalized === true` before the assistant message is appended.
 * 5. Delivery is idempotent (re-invocations never duplicate chat messages).
 */
export function registerDeliverDelegationResultAction(deps: {
  actionsRegistry: ActionsRegistryService;
  auth: AuthService;
  userInfo: UserInfoService;
  getService: () => Pick<DelegationService, 'deliverResult'> | undefined;
}): void {
  deps.actionsRegistry.register({
    name: DELIVER_DELEGATION_RESULT_ACTION_NAME,
    title: 'Deliver delegation result',
    description:
      'Idempotently delivers the finalized report of a completed delegation workflow into its originating conversation. Requires an authenticated user token matching the delegation owner and a finalized delegation workflow result.',
    attributes: {
      readOnly: false,
      idempotent: true,
      destructive: false,
    },
    schema: {
      input: z => {
        const stepSchema = z.object({
          stepId: z.string(),
          title: z.string(),
          kind: z.enum(['agent', 'workflow']).optional(),
          entityRef: z.string().optional(),
          status: z.string(),
          summary: z.string().optional(),
          error: z.string().optional(),
        });
        const innerSchema = z.object({
          delegationId: z.string().min(1),
          owner: z.string().min(1),
          conversationId: z.string().min(1),
          status: z.enum([
            'completed',
            'failed',
            'stopped',
            'cancelled',
            'timed_out',
            'expired',
          ]),
          summary: z.string(),
          reason: z.string().optional(),
          workspaceId: z.string().optional(),
          usedTokens: z.number().optional(),
          toolCalls: z.number().optional(),
          executionMs: z.number().optional(),
          circuitBreakerTripped: z.boolean().optional(),
          lostWorktreeStepId: z.string().optional(),
          steps: z.array(stepSchema).optional(),
        });
        // Accept both standard unwrapped v1/v2 inputs and `{ input: { ... } }`
        // wrappers while keeping the top-level schema a ZodObject.
        return z.object({
          input: innerSchema.optional(),
          delegationId: z.string().min(1).optional(),
          owner: z.string().min(1).optional(),
          conversationId: z.string().min(1).optional(),
          status: z
            .enum([
              'completed',
              'failed',
              'stopped',
              'cancelled',
              'timed_out',
              'expired',
            ])
            .optional(),
          summary: z.string().optional(),
          reason: z.string().optional(),
          workspaceId: z.string().optional(),
          usedTokens: z.number().optional(),
          toolCalls: z.number().optional(),
          executionMs: z.number().optional(),
          circuitBreakerTripped: z.boolean().optional(),
          lostWorktreeStepId: z.string().optional(),
          steps: z.array(stepSchema).optional(),
        });
      },
      output: z =>
        z.object({
          delivered: z.boolean(),
          alreadyDelivered: z.boolean(),
          itemSeq: z.number().optional(),
        }),
    },
    action: async ({ input, credentials }) => {
      if (!deps.auth.isPrincipal(credentials, 'user')) {
        throw new AuthenticationError(
          'deliver-delegation-result requires an authenticated user principal',
        );
      }
      const service = deps.getService();
      if (!service) {
        throw new NotFoundError('Delegated runs are not enabled');
      }
      const rawPayload = input.input ?? input;
      const parsed = payloadValidator.safeParse(rawPayload);
      if (!parsed.success) {
        throw new InputError(
          `Invalid delegation result payload: ${parsed.error.issues
            .map(i => `${i.path.join('.') || 'input'}: ${i.message}`)
            .join('; ')}`,
        );
      }
      const payload: DeliverDelegationResultInput = parsed.data;
      const user = await deps.userInfo.getUserInfo(credentials);

      try {
        const result = await service.deliverResult({
          authenticatedOwnerRef: user.userEntityRef,
          payload,
        });
        return { output: result };
      } catch (error) {
        if (error instanceof DelegationNotFound) {
          throw new NotFoundError(error.message);
        }
        if (error instanceof DelegationWorkflowError) {
          if (error.statusCode === 403) {
            throw new NotAllowedError(error.message);
          }
          if (error.statusCode === 409) {
            throw new ConflictError(error.message);
          }
        }
        throw error;
      }
    },
  });
}
