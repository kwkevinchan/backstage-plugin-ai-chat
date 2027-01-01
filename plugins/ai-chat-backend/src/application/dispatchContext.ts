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

/** Who asked for the dispatch that this request is carrying on. */
export type DispatchTrigger = 'user' | 'model';

/**
 * The identity-provider token of the request that is executing a dispatch,
 * plus the fence of the run that request carries. It lives only in memory
 * for the lifetime of the request. It is not stored.
 */
export type DispatchAuth = {
  idpToken?: string;
  trigger: DispatchTrigger;
  runId?: string;
  leaseOwner?: string;
  sessionId?: string;
  userRef?: string;
  /** Set for a run that only the user may approve calls of. */
  manualApproval?: boolean;
};

/** Request-scoped dispatch auth. Async work started inside `run` keeps it. */
export interface DispatchAuthStore {
  current(): DispatchAuth | undefined;
  run<T>(value: DispatchAuth, fn: () => T): T;
}

/** A store that carries nothing. Tests that do not exchange tokens use it. */
export const noopDispatchAuth: DispatchAuthStore = {
  current() {
    return undefined;
  },
  run(_value, fn) {
    return fn();
  },
};

/** Tokens returned by an OAuth 2.0 token exchange (RFC 8693). */
export type ExchangedTokens = {
  accessToken: string;
  refreshToken?: string;
  expiresIn?: number;
};

export interface TokenExchanger {
  exchange(
    subjectToken: string,
    signal?: AbortSignal,
  ): Promise<ExchangedTokens>;
}

export type WorkflowSignal = {
  namespace: string;
  workflowId: string;
  runId: string;
  ticket: string;
  credentials: unknown;
};

/** Sends one signal to a running workflow. The ticket is not stored. */
export interface WorkflowSignaler {
  signal(input: WorkflowSignal): Promise<void>;
}

/** Claims sealed into a ticket. The key stays with the encryptor. */
export type TicketClaims = {
  workflowId: string;
  requestedBy: string;
  /** NumericDate, seconds since the epoch. */
  exp: number;
  trigger: DispatchTrigger;
  accessToken: string;
  refreshToken?: string;
};

/** Seals a ticket. The implementation holds the cipher. */
export type TicketEncryptor = (claims: TicketClaims, key: Uint8Array) => string;

/**
 * The part of token exchange a re-login needs. The client secret and the
 * token endpoint stay with the exchanger.
 */
export type TicketExchangeSettings = {
  enabled: boolean;
  encryptionKey?: Uint8Array;
  ticketTtlSeconds: number;
};
