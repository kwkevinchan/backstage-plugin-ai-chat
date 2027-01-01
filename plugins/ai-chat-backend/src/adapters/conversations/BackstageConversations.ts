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
import { NotAllowedError } from '@backstage/errors';
import type {
  AiChatCaller,
  AiChatConversations,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { Conversations } from '../../application';
import { principalFromCredentials } from '../backstage/principalFromRequest';
import { toHttpError } from '../http/errorMapping';

type In<K extends keyof AiChatConversations> = Parameters<
  AiChatConversations[K]
>[0];

/**
 * `AiChatConversations` over the use cases: turns the credentials of the
 * caller into a delegated principal, and the errors into the Backstage errors
 * the routes answer with.
 */
export class BackstageConversations implements AiChatConversations {
  constructor(
    private readonly deps: {
      conversations: Conversations;
      auth: AuthService;
      userInfo: UserInfoService;
      guestUserRef?: string;
    },
  ) {}

  async listSessions(input: In<'listSessions'>) {
    return this.run(input.caller, principal =>
      this.deps.conversations.listSessions({ ...input, principal }),
    );
  }

  async getSession(input: In<'getSession'>) {
    return this.run(input.caller, principal =>
      this.deps.conversations.getSession({ ...input, principal }),
    );
  }

  async getAgent(agentId: string) {
    return this.deps.conversations.getAgent(agentId);
  }

  async start(input: In<'start'>) {
    return this.run(input.caller, principal =>
      this.deps.conversations.start({ ...input, principal }),
    );
  }

  async get(input: In<'get'>) {
    return this.run(input.caller, principal =>
      this.deps.conversations.get({ ...input, principal }),
    );
  }

  async *follow(input: In<'follow'>, signal: AbortSignal) {
    const principal = await this.principal(input.caller);
    yield* this.deps.conversations.follow({ ...input, principal }, signal);
  }

  async *followQueued(input: In<'followQueued'>, signal: AbortSignal) {
    const principal = await this.principal(input.caller);
    yield* this.deps.conversations.followQueued(
      { ...input, principal },
      signal,
    );
  }

  async cancel(input: In<'cancel'>) {
    return this.run(input.caller, principal =>
      this.deps.conversations.cancel({ ...input, principal }),
    );
  }

  private async run<T>(
    caller: AiChatCaller,
    call: (
      principal: Awaited<ReturnType<BackstageConversations['principal']>>,
    ) => Promise<T>,
  ): Promise<T> {
    const principal = await this.principal(caller);
    try {
      return await call(principal);
    } catch (error) {
      throw toHttpError(error);
    }
  }

  private async principal(caller: AiChatCaller) {
    const { auth, userInfo, guestUserRef } = this.deps;
    if (!auth.isPrincipal(caller.credentials, 'user')) {
      throw new NotAllowedError('Only a user has conversations');
    }
    return principalFromCredentials(
      caller.credentials,
      { auth, userInfo },
      { delegated: true, guestUserRef },
    );
  }
}

/**
 * What a module gets before the plugin has started. Calls wait until
 * {@link DeferredAiChatConversations.connect} gives the real one.
 */
export class DeferredAiChatConversations implements AiChatConversations {
  private connected!: (conversations: AiChatConversations) => void;
  private readonly ready = new Promise<AiChatConversations>(resolve => {
    this.connected = resolve;
  });

  connect(conversations: AiChatConversations): void {
    this.connected(conversations);
  }

  async listSessions(input: In<'listSessions'>) {
    return (await this.ready).listSessions(input);
  }

  async getSession(input: In<'getSession'>) {
    return (await this.ready).getSession(input);
  }

  async getAgent(agentId: string) {
    return (await this.ready).getAgent(agentId);
  }

  async start(input: In<'start'>) {
    return (await this.ready).start(input);
  }

  async get(input: In<'get'>) {
    return (await this.ready).get(input);
  }

  async *follow(input: In<'follow'>, signal: AbortSignal) {
    yield* (await this.ready).follow(input, signal);
  }

  async *followQueued(input: In<'followQueued'>, signal: AbortSignal) {
    yield* (await this.ready).followQueued(input, signal);
  }

  async cancel(input: In<'cancel'>) {
    return (await this.ready).cancel(input);
  }
}
