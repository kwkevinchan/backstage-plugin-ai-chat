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
  CallContext,
  JsonObject,
  ToolCallItem,
  ToolDescriptor,
  ToolGateway,
  ToolOutput,
  ValidationResult,
} from '@kwkevinchan/ai-chat-harness';
import {
  DelegationDraftEmptySteps,
  DelegationDraftFormatInvalid,
  DelegationDraftInformationMissing,
  DelegationDraftInputInvalid,
  DelegationDraftTimeout,
  type Principal,
} from '../../domain';
import type { DispatchAuthStore } from '../dispatchContext';
import type { Logger } from '../ports';
import type { DelegationService } from './DelegationService';

/** Built-in tool a model calls in a user-present run to start a delegation. */
export const PROPOSE_DELEGATION_TOOL_ID = 'propose_delegation';

const NO_CONFIRMATION_CARD =
  'No confirmation card was created and nothing runs. Do not tell the user to review a confirmation card.';

const DESCRIPTOR: ToolDescriptor = {
  id: PROPOSE_DELEGATION_TOOL_ID,
  description:
    'Offer to run the user\'s current request in the background as a delegation. Call it when the request is long-running, spans several steps, or the user asks you to do it in the background. The plan is drafted separately from the user\'s latest message and the user confirms it before anything runs (or receives an authorization link directly when automatic approval applies). Set includeConversation only when the latest message refers to something agreed earlier, for example "yes, run that in the background". Leave it out when the latest message describes the whole task.',
  readOnly: true,
  inputSchema: {
    type: 'object',
    properties: {
      includeConversation: {
        type: 'boolean',
        description:
          'Draft the plan from the recent messages of this conversation too, not only from the latest user message. Default: false.',
      },
    },
    additionalProperties: false,
  },
  schemaHash: 'propose-delegation-v2',
};

/**
 * Adds the built-in `propose_delegation` tool to a user-present run. The
 * tool only sends a trigger: `DelegationService.proposePlan` drafts the plan
 * from what is stored in the session, never from text the model passes. It is not offered to delegated principals.
 */
export class ProposeDelegationToolGateway implements ToolGateway {
  constructor(
    private readonly deps: {
      inner: ToolGateway;
      /** Resolved lazily: the delegation service is built after the gateway. */
      delegations: () => Pick<DelegationService, 'proposePlan'> | undefined;
      dispatchAuth: DispatchAuthStore;
      logger?: Logger;
    },
  ) {}

  async list(
    ctx: CallContext,
    opts?: { signal: AbortSignal },
  ): Promise<ToolDescriptor[]> {
    const tools = await this.deps.inner.list(ctx, opts);
    if (!this.offered(ctx)) return tools;
    return [...tools.filter(t => t.id !== DESCRIPTOR.id), DESCRIPTOR];
  }

  async validate(
    toolId: string,
    input: JsonObject,
    ctx: CallContext,
    opts?: { signal: AbortSignal },
  ): Promise<ValidationResult> {
    if (toolId !== DESCRIPTOR.id) {
      return this.deps.inner.validate(toolId, input, ctx, opts);
    }
    if (!this.offered(ctx)) {
      return { valid: false, message: 'This tool is not available here.' };
    }
    const { includeConversation } = input;
    if (
      includeConversation !== undefined &&
      typeof includeConversation !== 'boolean'
    ) {
      return {
        valid: false,
        message: 'includeConversation must be true or false.',
      };
    }
    return {
      valid: true,
      input: includeConversation ? { includeConversation } : {},
    };
  }

  async execute(
    call: ToolCallItem,
    ctx: CallContext,
    opts: { signal: AbortSignal },
  ): Promise<ToolOutput> {
    if (call.toolId !== DESCRIPTOR.id) {
      return this.deps.inner.execute(call, ctx, opts);
    }
    const delegations = this.deps.delegations();
    const principal = userPrincipalOf(ctx.principal);
    if (!delegations || !principal) {
      return { status: 'error', message: 'This tool is not available here.' };
    }
    try {
      const result = await delegations.proposePlan({
        sessionId: ctx.sessionId,
        principal,
        includeConversation: call.input.includeConversation === true,
        signal: opts.signal,
        runId: ctx.runId,
      });
      return {
        status: 'ok',
        output:
          result.mode === 'auto_approved'
            ? {
                mode: result.mode,
                goal: result.plan.goal,
                ...(result.authorizationUrl
                  ? { authorizationUrl: result.authorizationUrl }
                  : {}),
                message:
                  'This delegation met the automatic approval rules, so no confirmation card is shown. The chat already shows an Authorize & start button for it; ask the user to press that button. Do not repeat the authorization URL in your reply.',
              }
            : {
                mode: result.mode,
                goal: result.plan.goal,
                message:
                  'A confirmation card with the plan is shown to the user. Tell the user to review it; nothing runs until they confirm.',
              },
      };
    } catch (error) {
      if (error instanceof DelegationDraftInformationMissing) {
        return {
          status: 'ok',
          output: {
            mode: 'information_missing',
            missing: [...error.missing],
            message: `No plan or confirmation card was created and nothing runs. Do not tell the user to review a confirmation card. Ask the user for the missing information. Then call this tool again with includeConversation set to true.`,
          },
        };
      }
      const errorName = error instanceof Error ? error.name : 'UnknownError';
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      this.deps.logger?.warn('Delegation plan drafting failed', {
        sessionId: ctx.sessionId,
        runId: ctx.runId,
        errorName,
        errorMessage,
      });
      if (error instanceof DelegationDraftTimeout) {
        return {
          status: 'error',
          message: `Could not propose a delegation: drafting the plan timed out. ${NO_CONFIRMATION_CARD}`,
        };
      }
      if (error instanceof DelegationDraftFormatInvalid) {
        return {
          status: 'error',
          message: `Could not propose a delegation: the drafting model returned an invalid plan format. ${NO_CONFIRMATION_CARD}`,
        };
      }
      if (error instanceof DelegationDraftEmptySteps) {
        return {
          status: 'error',
          message: `Could not propose a delegation: the drafted plan contained no valid steps. ${NO_CONFIRMATION_CARD}`,
        };
      }
      if (error instanceof DelegationDraftInputInvalid) {
        return {
          status: 'error',
          message: `Could not propose a delegation. ${error.message} ${NO_CONFIRMATION_CARD}`,
        };
      }
      return {
        status: 'error',
        message:
          error instanceof Error
            ? `Could not propose a delegation: ${error.name}. ${NO_CONFIRMATION_CARD}`
            : `Could not propose a delegation. ${NO_CONFIRMATION_CARD}`,
      };
    }
  }

  /** Only a user-present call is offered the tool, never a delegated token. */
  private offered(ctx: CallContext): boolean {
    return (
      this.deps.delegations() !== undefined &&
      userPrincipalOf(ctx.principal) !== undefined
    );
  }
}

function userPrincipalOf(value: unknown): Principal | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const principal = value as Partial<Principal>;
  if (typeof principal.userRef !== 'string') return undefined;
  if (typeof principal.credentials !== 'object') return undefined;
  if (principal.delegated) return undefined;
  return principal as Principal;
}
