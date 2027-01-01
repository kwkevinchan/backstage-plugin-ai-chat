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
  BackstageCredentials,
} from '@backstage/backend-plugin-api';
import type { ActionsRegistryService } from '@backstage/backend-plugin-api/alpha';
import { NotAllowedError, NotFoundError } from '@backstage/errors';
import type {
  AiChatCaller,
  AiChatConversations,
  AiChatRunSnapshot,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { z as zodV3 } from 'zod/v3';
import type { ConversationWaitSettings } from '../../config/conversations';

/** The full ids of the actions on conversations. The chat never calls them. */
export const CONVERSATION_ACTION_IDS = [
  'ai-chat:list-sessions',
  'ai-chat:get-session',
  'ai-chat:ask-session',
  'ai-chat:get-run',
  'ai-chat:cancel-run',
] as const;

const runOutput = (z: typeof zodV3) =>
  z.object({
    status: z.string(),
    sessionId: z.string(),
    runId: z.string().optional(),
    currentToolId: z.string().optional(),
    finalText: z.string().optional(),
    pendingApprovals: z
      .array(z.object({ toolId: z.string(), expiresAt: z.string() }))
      .optional(),
    endReason: z.string().optional(),
    updatedAt: z.string().optional(),
    approvalUrl: z.string().optional(),
    queuedId: z.string().optional(),
    activeRunId: z.string().optional(),
  });

const sessionShape = (z: typeof zodV3) => ({
  sessionId: z.string(),
  agentId: z.string(),
  title: z.string(),
  updatedAt: z.string(),
});

const waitInput = (z: typeof zodV3) =>
  z
    .number()
    .min(0)
    .optional()
    .describe(
      'Seconds to wait for the run. 0 returns at once. A value above the server limit is cut to it.',
    );

/**
 * Registers the actions that list, read and continue the caller's own
 * conversations, for an MCP client through `mcp-actions`.
 */
export function registerConversationActions(deps: {
  actionsRegistry: ActionsRegistryService;
  auth: AuthService;
  conversations: AiChatConversations;
  settings: ConversationWaitSettings;
  appBaseUrl: string;
}): void {
  const { actionsRegistry, conversations, settings } = deps;

  const callerOf = (credentials: BackstageCredentials): AiChatCaller => {
    if (!deps.auth.isPrincipal(credentials, 'user')) {
      throw new NotAllowedError('Only a user has conversations');
    }
    return { credentials };
  };

  const waitOf = (seconds: number | undefined): number =>
    Math.min(seconds ?? settings.defaultWaitSeconds, settings.maxWaitSeconds);

  const view = (snapshot: AiChatRunSnapshot) => ({
    ...snapshot,
    ...(snapshot.status === 'waiting_approval' && {
      approvalUrl: `${deps.appBaseUrl.replace(/\/+$/, '')}${
        settings.chatPath
      }/${snapshot.sessionId}`,
    }),
  });

  actionsRegistry.register({
    name: 'list-sessions',
    title: 'List chat sessions',
    description:
      'Lists your own AI chat sessions, the most recently updated first.',
    attributes: { readOnly: true, idempotent: true, destructive: false },
    schema: {
      input: z =>
        z.object({
          limit: z
            .number()
            .int()
            .min(1)
            .optional()
            .describe('How many sessions; 20 when left out.'),
          query: z
            .string()
            .optional()
            .describe('Keeps the sessions whose title has this text.'),
        }),
      output: z => z.object({ sessions: z.array(z.object(sessionShape(z))) }),
    },
    action: async ({ input, credentials }) => {
      const sessions = await conversations.listSessions({
        caller: callerOf(credentials),
        ...(input.limit !== undefined && { limit: input.limit }),
        ...(input.query !== undefined && { query: input.query }),
      });
      return {
        output: {
          sessions: sessions.map(
            ({ sessionId, agentId, title, updatedAt }) => ({
              sessionId,
              agentId,
              title,
              updatedAt,
            }),
          ),
        },
      };
    },
  });

  actionsRegistry.register({
    name: 'get-session',
    title: 'Read a chat session',
    description:
      'Reads the messages of one of your own AI chat sessions: what was written and answered, without reasoning or tool data.',
    attributes: { readOnly: true, idempotent: true, destructive: false },
    schema: {
      input: z =>
        z.object({
          sessionId: z.string().min(1),
          limit: z
            .number()
            .int()
            .min(1)
            .optional()
            .describe('How many messages, the newest; 20 when left out.'),
          beforeSeq: z
            .number()
            .int()
            .optional()
            .describe('Reads the messages before this one (nextBeforeSeq).'),
        }),
      output: z =>
        z.object({
          ...sessionShape(z),
          messages: z.array(
            z.object({
              seq: z.number(),
              role: z.string(),
              text: z.string(),
              createdAt: z.string(),
            }),
          ),
          hasMore: z.boolean(),
          nextBeforeSeq: z.number().optional(),
          truncated: z.boolean().optional(),
        }),
    },
    action: async ({ input, credentials }) => {
      const transcript = await conversations.getSession({
        caller: callerOf(credentials),
        sessionId: input.sessionId,
        ...(input.limit !== undefined && { limit: input.limit }),
        ...(input.beforeSeq !== undefined && { beforeSeq: input.beforeSeq }),
      });
      if (!transcript) throw new NotFoundError('Session not found');
      const { origin: _, ...output } = transcript;
      return { output };
    },
  });

  actionsRegistry.register({
    name: 'ask-session',
    title: 'Send a message to a chat session',
    description:
      'Sends a message to one of your own AI chat sessions and waits for the answer for a while. With status "running" or "queued", call ai-chat:get-run (or ai-chat:get-session) later. With status "waiting_approval", a call that changes something waits for you: open approvalUrl, allow or deny it there, then call ai-chat:get-run. A caller cannot approve it.',
    attributes: { readOnly: false, idempotent: false, destructive: false },
    schema: {
      input: z =>
        z.object({
          sessionId: z
            .string()
            .min(1)
            .describe('A session of yours; no new session is made.'),
          message: z.string().min(1),
          waitSeconds: waitInput(z),
        }),
      output: runOutput,
    },
    action: async ({ input, credentials }) => {
      const caller = callerOf(credentials);
      const { sessionId } = input;
      const result = await conversations.start({
        caller,
        origin: 'mcp',
        sessionId,
        text: input.message,
        onBusy: 'queue',
        policy: {
          readOnly: false,
          longTasks: 'deny',
          personalMemory: 'allow',
        },
      });
      const seconds = waitOf(input.waitSeconds);
      // Wait until the run ends or needs the user.
      const settled = (snapshot: AiChatRunSnapshot) =>
        snapshot.status !== 'running';

      if (result.kind === 'started') {
        const { snapshot } = result;
        const latest =
          seconds > 0 && !settled(snapshot)
            ? await watch(
                signal =>
                  conversations.follow(
                    { caller, sessionId, runId: snapshot.runId },
                    signal,
                  ),
                seconds,
                settled,
              )
            : undefined;
        return { output: view(latest ?? snapshot) };
      }

      const { queuedId, activeRunId } = result;
      const sent =
        seconds > 0
          ? await watch(
              signal =>
                conversations.followQueued(
                  { caller, sessionId, queuedId },
                  signal,
                ),
              seconds,
              settled,
            )
          : undefined;
      return {
        output: sent
          ? view(sent)
          : { status: 'queued', sessionId, queuedId, activeRunId },
      };
    },
  });

  actionsRegistry.register({
    name: 'get-run',
    title: 'Read a chat run',
    description:
      'Returns where a run of one of your own AI chat sessions stands. While it runs or waits for your approval, this waits until that changes.',
    attributes: { readOnly: true, idempotent: true, destructive: false },
    schema: {
      input: z =>
        z.object({
          sessionId: z.string().min(1),
          runId: z.string().min(1),
          waitSeconds: waitInput(z),
        }),
      output: runOutput,
    },
    action: async ({ input, credentials }) => {
      const ids = {
        caller: callerOf(credentials),
        sessionId: input.sessionId,
        runId: input.runId,
      };
      const first = await conversations.get(ids);
      if (!first) throw new NotFoundError('Run not found');
      const seconds = waitOf(input.waitSeconds);
      const active =
        first.status === 'running' || first.status === 'waiting_approval';
      const changed =
        active && seconds > 0
          ? await watch(
              signal => conversations.follow(ids, signal),
              seconds,
              snapshot => snapshot.status !== first.status,
            )
          : undefined;
      return { output: view(changed ?? first) };
    },
  });

  actionsRegistry.register({
    name: 'cancel-run',
    title: 'Cancel a chat run',
    description: 'Stops a run of one of your own AI chat sessions.',
    attributes: { readOnly: false, idempotent: true, destructive: false },
    schema: {
      input: z =>
        z.object({
          sessionId: z.string().min(1),
          runId: z.string().min(1),
        }),
      output: z => z.object({ cancelled: z.boolean() }),
    },
    action: async ({ input, credentials }) => {
      const ids = {
        caller: callerOf(credentials),
        sessionId: input.sessionId,
        runId: input.runId,
      };
      if (!(await conversations.get(ids))) {
        throw new NotFoundError('Run not found');
      }
      return { output: { cancelled: await conversations.cancel(ids) } };
    },
  });
}

/**
 * The last snapshot of a stream within `seconds`, or the first that `done`
 * accepts. `undefined` when the stream gave none.
 */
async function watch(
  open: (signal: AbortSignal) => AsyncIterable<AiChatRunSnapshot>,
  seconds: number,
  done: (snapshot: AiChatRunSnapshot) => boolean,
): Promise<AiChatRunSnapshot | undefined> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), seconds * 1000);
  let last: AiChatRunSnapshot | undefined;
  try {
    for await (const snapshot of open(abort.signal)) {
      last = snapshot;
      if (done(snapshot)) break;
    }
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
  return last;
}
