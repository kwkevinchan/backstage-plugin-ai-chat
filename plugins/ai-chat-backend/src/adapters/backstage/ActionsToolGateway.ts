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

import type { BackstageCredentials } from '@backstage/backend-plugin-api';
// The only adapter that uses the actions service, which is still alpha (the
// assembly in plugin.ts passes it in). Check it again with every Backstage
// upgrade.
import type {
  ActionsService,
  ActionsServiceAction,
} from '@backstage/backend-plugin-api/alpha';
import type {
  CallContext,
  Clock,
  JsonObject,
  JsonValue,
  ToolCallItem,
  ToolDescriptor,
  ToolGateway,
  ToolOutput,
  ValidationResult,
} from '@kwkevinchan/ai-chat-harness';
import { DELIVER_DELEGATION_RESULT_ACTION_ID } from '../../application/delegation/startDelegation';
import type { AgentCatalog } from '../../application/ports/AgentCatalog';
import type { WriteQuota } from '../../application/ports/WriteQuota';
import type { ToolOutputRule } from '../../domain/toolOutput';
import { isEgress } from '../../domain/toolset';
import { summarizeTool } from '../../domain/toolSummary';
import {
  GuardSettings,
  SchemaChecker,
  listWithToolsets,
  normalizeInputSchema,
  runGuardedExecute,
} from '../tools/toolGuard';
import { schemaHashOf } from '../tools/schemaHash';
import { CONVERSATION_ACTION_IDS } from './conversationActions';

/** @internal */
export type ActionsToolGatewayDeps = {
  actions: ActionsService;
  catalog: Pick<AgentCatalog, 'toolsets' | 'policy'>;
  logger: GuardSettings['logger'];
  /**
   * The toolsets whose tools the session of the call offers now: switched on,
   * named by the agent and usable by the user (T-08). `undefined` means the
   * default toolsets.
   */
  enabledToolsets: (ctx: CallContext) => Promise<readonly string[] | undefined>;
  /** Most characters of the output of an action that are kept. */
  maxOutputChars: number;
  /** Lower limits and fields to hide, by action ID pattern (T-09). */
  toolOutput?: readonly ToolOutputRule[];
  /** The changes one user may make per minute (T-10). No limit when absent. */
  writeQuota?: { quota: WriteQuota; perMinute: number; clock: Clock };
  /** Called with raw action ids before toolset and policy filtering. */
  onRawToolsListed?: (toolIds: readonly string[]) => void;
};

const EXCLUDED_CHAT_ACTION_IDS = new Set<string>([
  DELIVER_DELEGATION_RESULT_ACTION_ID,
  // A run must not drive conversations through the actions of this plugin.
  ...CONVERSATION_ACTION_IDS,
]);

/**
 * The tools of a session as the actions of the actions registry, run as the
 * user of the call.
 *
 * - A tool is read-only only when the action says `readOnly: true` (D-06).
 * - A tool is offered when it is in a toolset the session has switched on
 *   (T-02, T-11); a toolset marked `egress` makes its tools ask (T-04).
 * - `validate` checks the input against the input schema of the action (T-05).
 * - `execute` checks the call against the action and the policy as they are
 *   now: a tool that is no longer offered, that the policy denies, that asks
 *   for approval now although the call was stored without one, no longer read-only when the call was stored as
 *   read-only, or whose schema changed and no longer fits the stored input,
 *   does not run (T-06).
 * - The output loses the fields to hide, then is cut to the limit of the
 *   action (T-09). An output that cannot be checked is not kept.
 * - A call that is not read-only takes one change of the quota of the user
 *   right before the action runs; without one it does not run (T-10).
 *
 * @internal
 */
export class ActionsToolGateway implements ToolGateway {
  private readonly checker = new SchemaChecker();
  private readonly warned = new Set<string>();
  private readonly settings: GuardSettings;

  constructor(private readonly deps: ActionsToolGatewayDeps) {
    this.settings = deps;
  }

  async list(ctx: CallContext): Promise<ToolDescriptor[]> {
    return listWithToolsets(
      this.settings,
      ctx,
      callCtx => this.describeAll(callCtx),
      this.warned,
      'action',
    );
  }

  async validate(
    toolId: string,
    input: JsonObject,
    ctx: CallContext,
  ): Promise<ValidationResult> {
    if (EXCLUDED_CHAT_ACTION_IDS.has(toolId)) {
      return { valid: false, message: `The tool ${toolId} is not available.` };
    }
    const tool = (await this.list(ctx)).find(item => item.id === toolId);
    if (!tool) {
      return { valid: false, message: `The tool ${toolId} is not available.` };
    }
    return this.checker.check(tool, input);
  }

  async execute(
    call: ToolCallItem,
    ctx: CallContext,
    opts: { signal: AbortSignal },
  ): Promise<ToolOutput> {
    if (EXCLUDED_CHAT_ACTION_IDS.has(call.toolId)) {
      return {
        status: 'error',
        message: `The tool ${call.toolId} is not available.`,
      };
    }
    const credentials = credentialsOf(ctx.principal);
    return runGuardedExecute({
      settings: this.settings,
      checker: this.checker,
      call,
      ctx,
      signal: opts.signal,
      tools: () => this.list(ctx),
      invoke: async () => {
        // The actions service takes no signal. `runGuardedExecute` stops
        // waiting when the signal aborts; the action itself may still finish.
        const result = await this.deps.actions.invoke({
          id: call.toolId,
          input: call.input,
          credentials,
        });
        const output = result.output as JsonValue;
        return output === undefined
          ? { status: 'ok' }
          : { status: 'ok', output };
      },
    });
  }

  /** Every action the user may call, as a tool, before the toolsets narrow it. */
  private async describeAll(ctx: CallContext): Promise<ToolDescriptor[]> {
    const toolsets = await this.deps.catalog.toolsets();
    const { actions } = await this.deps.actions.list({
      credentials: credentialsOf(ctx.principal),
    });
    const descriptors = actions
      // An action that wants secrets or is internal to delegation delivery
      // cannot be called from a chat.
      .filter(
        action =>
          !action.schema.secrets && !EXCLUDED_CHAT_ACTION_IDS.has(action.id),
      )
      .map(action => describe(action, isEgress(action.id, toolsets)));
    this.deps.onRawToolsListed?.(descriptors.map(d => d.id));
    return descriptors;
  }
}

function describe(
  action: ActionsServiceAction,
  egress: boolean,
): ToolDescriptor {
  const inputSchema = normalizeInputSchema(action.schema.input);
  return {
    id: action.id,
    title: action.title,
    description: `${action.title}: ${action.description}`,
    summary: summarizeTool(action.title, action.description),
    inputSchema,
    schemaHash: schemaHashOf(inputSchema),
    // Anything but `true` counts as not read-only.
    readOnly: action.attributes?.readOnly === true,
    ...(egress ? { egress: true } : {}),
  };
}

function credentialsOf(principal: unknown): BackstageCredentials {
  const credentials =
    typeof principal === 'object' && principal !== null
      ? (principal as { credentials?: unknown }).credentials
      : undefined;
  if (typeof credentials !== 'object' || credentials === null) {
    throw new Error('The call has no credentials of the user.');
  }
  return credentials as BackstageCredentials;
}
