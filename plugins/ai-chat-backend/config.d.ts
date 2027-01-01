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

export interface Config {
  /** Configuration of the unofficial AI chat plugin. */
  aiChat?: {
    /**
     * The language model: any server with an OpenAI-compatible Chat
     * Completions API. It is the model `default`, which an agent uses when it
     * names no `model`.
     */
    llm: {
      /**
       * Model provider factory. Built-in values are `openai-compatible` (any
       * OpenAI-compatible Chat Completions server), `openai` (`@ai-sdk/openai`),
       * `anthropic` (`@ai-sdk/anthropic`), `azure` (`@ai-sdk/azure`), and
       * `google` (`@ai-sdk/google`). Other names (such as `amazon-bedrock` or a
       * custom gateway) can be registered by a backend module with
       * `addModelProvider`. Defaults to `openai-compatible`.
       */
      provider?: string;
      /**
       * Base URL of the API (for `openai-compatible`, without the trailing
       * `/chat/completions`, e.g. `https://api.openai.com/v1`; for `azure`, the
       * Azure OpenAI `/openai` resource endpoint, e.g.
       * `https://<resource>.openai.azure.com/openai`). Required when `provider`
       * is `openai-compatible` (the default) or `azure`; optional for `openai`,
       * `anthropic`, and `google`. Not checked against private network ranges
       * (no SSRF check); administrators are responsible for configuring trusted
       * endpoints.
       */
      baseUrl?: string;
      /**
       * API key sent to the model provider. When omitted, built-in providers
       * fall back to their SDK environment variables (`OPENAI_API_KEY`,
       * `ANTHROPIC_API_KEY`, `AZURE_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`)
       * or omit auth headers for `openai-compatible`. Cannot be combined with
       * `auth`.
       * @visibility secret
       */
      apiKey?: string;
      /**
       * Dynamic authentication for the model provider (currently OAuth 2.0
       * `client_credentials`). Mutually exclusive with `apiKey`.
       */
      auth?: {
        /** Authentication grant type. Must be `oauth2-client-credentials`. */
        type: 'oauth2-client-credentials';
        /**
         * OAuth 2.0 token endpoint URL (must start with `http://` or
         * `https://`). Not checked against private network ranges (no SSRF
         * check); administrators are responsible for configuring trusted
         * endpoints.
         */
        tokenUrl: string;
        /** OAuth 2.0 client identifier. */
        clientId: string;
        /**
         * OAuth 2.0 client secret.
         * @visibility secret
         */
        clientSecret: string;
        /** Optional space-delimited OAuth 2.0 scopes. */
        scope?: string;
        /** Optional OAuth 2.0 `audience` token parameter. */
        audience?: string;
        /**
         * Seconds before token expiry to proactively refresh the cached access
         * token. Non-negative integer. Defaults to 60.
         */
        refreshSkewSeconds?: number;
      };
      /** Model name (or Azure deployment name for `provider: azure`) sent with each request. */
      model: string;
      /** Seconds to wait for the model to finish one answer. Defaults to 120. */
      timeoutSeconds?: number;
      /**
       * How many times to retry a failed request that has produced no output
       * yet (no non-whitespace text, non-whitespace reasoning, or tool call).
       * Only an unreachable server, a rate limit, a server error, an unreadable
       * answer, or a dropped connection is retried. An integer from 0 to 5.
       * Default: 2, so a gateway that is down can send the request 3 times.
       * 0 sends it once. Each attempt takes a `requestsPerMinute` turn. The
       * run's working time includes the waits and the retries. Token usage is
       * the last usage the server reported; a failed attempt may still be
       * billed by the server. Embeddings are not retried. Model clients from
       * backend modules are not retried.
       */
      maxRetries?: number;
      /**
       * Global switch for image attachments (JPEG, PNG, WebP, GIF) and whether
       * the default model reads them. Controls `GET /input-config` (whether
       * the UI shows the attach button) and whether the backend accepts image
       * uploads and messages with images (400 when false). When true, attached
       * images are sent to the default model server as part of the message, so
       * they leave your organization if the server is outside it. Defaults to
       * false.
       */
      images?: boolean;
      /**
       * Whether the model may ask for more than one tool in one answer. When
       * true, each request with tools has `parallel_tool_calls: true`. The
       * read-only calls of one answer run at the same time either way.
       * Defaults to false: the request does not have the field.
       */
      parallelToolCalls?: boolean;
      /**
       * Most calls of this model per minute, counted over all backends that
       * share the database: every step, summary and title. A call over the
       * limit waits for the next minute. Set it at or below the rate limit of
       * the model server or gateway. No limit when not set.
       */
      requestsPerMinute?: number;
      /**
       * Whether a streamed request asks the server for the tokens it used
       * (`stream_options: { include_usage: true }`). The tokens go to the
       * logs and metrics of the plugin. Turn it off for a server that
       * refuses the field. Defaults to true.
       */
      reportUsage?: boolean;
      /**
       * Optional display name shown in the conversation model selector.
       * Defaults to the model id when omitted.
       */
      title?: string;
      /**
       * Whether this model supports configurable reasoning effort (`low`,
       * `medium`, `high`). Controls whether the reasoning effort selector is
       * shown and whether the backend accepts `reasoningEffort` for this
       * model. Defaults to false.
       */
      reasoning?: boolean;
      /**
       * Optional context window size in tokens, exposed to the frontend for
       * display and context usage gauge calculations. Must be a positive
       * integer when set.
       */
      contextWindow?: number;
      /**
       * Optional progressive tool loading overrides for the default model.
       * When set, `alwaysLoad` replaces `aiChat.toolLoading.alwaysLoad`
       * completely (not merged).
       */
      toolLoading?: {
        /**
         * Replaces `aiChat.toolLoading.alwaysLoad` for this model. Use `['*']`
         * to send every offered tool natively on every step.
         */
        alwaysLoad?: string[];
        /**
         * Overrides `aiChat.toolLoading.maxLoadedTools` for this model. Integer
         * from 1 to 200.
         */
        maxLoadedTools?: number;
      };
    };
    /**
     * More models, by id, that agents can name with `model` or `allowedModels`.
     * Each one has the fields of `llm`. The id `default` is `llm` and cannot be
     * used here; a module that adds a model client with one of these ids stops
     * the backend.
     */
    models?: {
      [modelId: string]: {
        /**
         * As `llm.provider`. Built-in values: `openai-compatible`, `openai`,
         * `anthropic`, `azure`, `google`. Defaults to `openai-compatible`.
         */
        provider?: string;
        /**
         * Base URL of the API. Required when `provider` is `openai-compatible`
         * (the default) or `azure`; optional for `openai`, `anthropic`, and
         * `google`. Like `llm.baseUrl`, not checked against private network
         * ranges (no SSRF check); administrators are responsible for
         * configuring trusted endpoints.
         */
        baseUrl?: string;
        /**
         * Sent as `Authorization: Bearer <apiKey>`. Cannot be combined with
         * `auth`.
         * @visibility secret
         */
        apiKey?: string;
        /**
         * Dynamic authentication for this model (currently OAuth 2.0
         * `client_credentials`). Mutually exclusive with `apiKey`.
         */
        auth?: {
          /** Authentication grant type. Must be `oauth2-client-credentials`. */
          type: 'oauth2-client-credentials';
          /** OAuth 2.0 token endpoint URL (`http://` or `https://`). */
          tokenUrl: string;
          /** OAuth 2.0 client identifier. */
          clientId: string;
          /**
           * OAuth 2.0 client secret.
           * @visibility secret
           */
          clientSecret: string;
          /** Optional space-delimited OAuth 2.0 scopes. */
          scope?: string;
          /** Optional OAuth 2.0 `audience` token parameter. */
          audience?: string;
          /**
           * Seconds before token expiry to proactively refresh the cached
           * access token. Non-negative integer. Defaults to 60.
           */
          refreshSkewSeconds?: number;
        };
        /** Model name sent with each request. */
        model: string;
        /** Seconds to wait for one answer. Defaults to 120. */
        timeoutSeconds?: number;
        /** As `llm.maxRetries`. An integer from 0 to 5. Defaults to 2. */
        maxRetries?: number;
        /**
         * Whether this model reads images. Controls whether attached images are
         * sent to this model and whether image attachment uploads are offered
         * when this model is selected. Defaults to false.
         */
        images?: boolean;
        /** As `llm.parallelToolCalls`. Defaults to false. */
        parallelToolCalls?: boolean;
        /** As `llm.requestsPerMinute`. No limit when not set. */
        requestsPerMinute?: number;
        /** As `llm.reportUsage`. Defaults to true. */
        reportUsage?: boolean;
        /** Optional display name shown in the conversation model selector. */
        title?: string;
        /**
         * Whether this model supports configurable reasoning effort (`low`,
         * `medium`, `high`). Defaults to false.
         */
        reasoning?: boolean;
        /**
         * Optional context window size in tokens, exposed to the frontend for
         * display and context usage gauge calculations.
         */
        contextWindow?: number;
        /**
         * Optional progressive tool loading overrides for this model. When set,
         * `alwaysLoad` replaces `aiChat.toolLoading.alwaysLoad` completely.
         */
        toolLoading?: {
          /** Replaces `aiChat.toolLoading.alwaysLoad` for this model. */
          alwaysLoad?: string[];
          /** Overrides `aiChat.toolLoading.maxLoadedTools` for this model (1–200). */
          maxLoadedTools?: number;
        };
      };
    };
    /**
     * Optional default managed embedding provider (`default`), reusable by
     * backend modules such as `ai-chat-backend-module-knowledge` via
     * `aiChatModelsExtensionPoint`.
     */
    embedding?: {
      /**
       * Embedding provider factory. Built-in values are `openai-compatible`,
       * `openai`, `azure`, and `google`. Additional providers can be registered
       * by a backend module with `addEmbeddingProvider`. Defaults to
       * `openai-compatible`.
       */
      provider?: string;
      /**
       * Base URL of the embeddings API. Required when `provider` is
       * `openai-compatible` (the default) or `azure`; optional for `openai` and
       * `google`. Not checked against private network ranges (no SSRF check).
       */
      baseUrl?: string;
      /**
       * Static API key for the embedding provider. Cannot be combined with
       * `auth`.
       * @visibility secret
       */
      apiKey?: string;
      /**
       * Dynamic authentication for the embedding provider (currently OAuth 2.0
       * `client_credentials`). Mutually exclusive with `apiKey`.
       */
      auth?: {
        /** Authentication grant type. Must be `oauth2-client-credentials`. */
        type: 'oauth2-client-credentials';
        /** OAuth 2.0 token endpoint URL (`http://` or `https://`). */
        tokenUrl: string;
        /** OAuth 2.0 client identifier. */
        clientId: string;
        /**
         * OAuth 2.0 client secret.
         * @visibility secret
         */
        clientSecret: string;
        /** Optional space-delimited OAuth 2.0 scopes. */
        scope?: string;
        /** Optional OAuth 2.0 `audience` token parameter. */
        audience?: string;
        /**
         * Seconds before token expiry to proactively refresh the cached access
         * token. Non-negative integer. Defaults to 60.
         */
        refreshSkewSeconds?: number;
      };
      /** Embedding model name (or Azure deployment name for `provider: azure`). */
      model: string;
      /** Vector dimensionality produced by the model (positive integer). */
      dimensions: number;
      /**
       * Whether to include `dimensions` in requests to the embedding endpoint.
       * Defaults to false.
       */
      sendDimensions?: boolean;
      /** Request timeout in seconds. Positive integer. Defaults to 30. */
      timeoutSeconds?: number;
      /** Maximum texts per embedding batch request. Positive integer. Defaults to 64. */
      batchSize?: number;
    };
    /**
     * Additional named embedding providers, by id, referenced by backend
     * modules (for example `aiChat.knowledge.embeddingId`). The id `default`
     * refers to `aiChat.embedding` and cannot be used here.
     */
    embeddings?: {
      [embeddingId: string]: {
        /**
         * As `embedding.provider`. Built-in values: `openai-compatible`,
         * `openai`, `azure`, `google`. Defaults to `openai-compatible`.
         */
        provider?: string;
        /**
         * Base URL of the embeddings API. Required when `provider` is
         * `openai-compatible` or `azure`.
         */
        baseUrl?: string;
        /**
         * Static API key for the embedding provider. Cannot be combined with
         * `auth`.
         * @visibility secret
         */
        apiKey?: string;
        /**
         * Dynamic authentication for this embedding provider (currently OAuth
         * 2.0 `client_credentials`). Mutually exclusive with `apiKey`.
         */
        auth?: {
          /** Authentication grant type. Must be `oauth2-client-credentials`. */
          type: 'oauth2-client-credentials';
          /** OAuth 2.0 token endpoint URL (`http://` or `https://`). */
          tokenUrl: string;
          /** OAuth 2.0 client identifier. */
          clientId: string;
          /**
           * OAuth 2.0 client secret.
           * @visibility secret
           */
          clientSecret: string;
          /** Optional space-delimited OAuth 2.0 scopes. */
          scope?: string;
          /** Optional OAuth 2.0 `audience` token parameter. */
          audience?: string;
          /**
           * Seconds before token expiry to proactively refresh the cached
           * access token. Non-negative integer. Defaults to 60.
           */
          refreshSkewSeconds?: number;
        };
        /** Embedding model name (or Azure deployment name). */
        model: string;
        /** Vector dimensionality produced by the model (positive integer). */
        dimensions: number;
        /** As `embedding.sendDimensions`. Defaults to false. */
        sendDimensions?: boolean;
        /** As `embedding.timeoutSeconds`. Defaults to 30. */
        timeoutSeconds?: number;
        /** As `embedding.batchSize`. Defaults to 64. */
        batchSize?: number;
      };
    };
    /**
     * Most model calls in one run. A run is one message of the user and the
     * approvals that follow it. Defaults to 10.
     */
    maxSteps?: number;
    /**
     * Most tool calls the model may request in one run. A run is one message
     * of the user, with the approvals that follow it. Defaults to 30.
     */
    maxToolCallsPerRun?: number;
    /**
     * Most tool calls the model may request in one answer. The calls beyond it
     * are refused and still count toward `maxToolCallsPerRun`. Defaults to 8.
     */
    maxToolCallsPerStep?: number;
    /**
     * Read-only tool calls of one answer that run at the same time. A call
     * that is not read-only always runs alone. Defaults to 4.
     */
    readConcurrency?: number;
    /**
     * Seconds one tool call may take. A call that takes longer gets a timeout
     * result, and the model gets it in the next step; the run goes on. The
     * action may still be running then: the later read-only calls do not wait
     * for it, and the later calls of that answer that are not read-only do
     * not run. The run still ends at `runTimeoutSeconds`, also while a call
     * runs. At most 600. Defaults to 60.
     */
    toolTimeoutSeconds?: number;
    /**
     * Runs that one user may have going on at the same time, over all
     * sessions and backends, counting runs that wait for an approval. A
     * message beyond it is refused with 429. Defaults to 3.
     */
    runsPerUser?: number;
    /**
     * Runs this backend runs at the same time. A message, a decision or a
     * queue that would start one more is refused with 503 and `Retry-After`,
     * before the run is created, and the screen tries again (the load
     * balancer may send it to another backend). 0 runs no run here: the
     * backend only answers the other routes. Defaults to 10; see
     * `docs/user-guide/08-set-limits.md` for how to choose it.
     */
    concurrentRunsLimit?: number;
    /**
     * Seconds a run may work, not counting the time it waits for an approval.
     * The tools run with the token of the user, and a run also stops before
     * that token expires. At most 600, which is the shortest life of a token
     * that `auth.backstageTokenExpiration` allows. Defaults to 300.
     */
    runTimeoutSeconds?: number;
    /**
     * Seconds a run may wait in `waiting_approval` before it expires. When it
     * expires, the run ends with status `expired` and end reason
     * `approval_timeout`, pending tool calls do not run, and the run no longer
     * counts toward `runsPerUser`. Separate from `runTimeoutSeconds`, which
     * counts only working time. Integer from 60 to 2592000 (30 days).
     * Defaults to 86400 (1 day).
     */
    approvalTimeoutSeconds?: number;
    /**
     * How much of a long session the model gets. Old tool outputs are
     * shortened first, then old steps are replaced by a summary.
     */
    context?: {
      /**
       * Size of the model input in tokens, estimated. Set it well below the
       * context window of the model. Defaults to 100000.
       */
      tokenBudget?: number;
      /** The newest steps that are never shortened or left out. Defaults to 6. */
      keepRecentSteps?: number;
    };
    /**
     * What the user may add while a run goes on. A message can be inserted
     * into the run, which the model reads in its next call, or queued, which
     * is sent as a new run when the run before it ends.
     */
    input?: {
      insert?: {
        /** Most messages inserted into one run, at most 20. Defaults to 5. */
        maxPerRun?: number;
      };
      queue?: {
        /** Most queued messages in one session. Defaults to 5. */
        maxMessages?: number;
      };
      /**
       * References in messages: entities of the catalog, which the backend
       * reads with the credentials of the user, and text snippets. Both are
       * sent to the model server as part of the message.
       */
      references?: {
        /**
         * Most references in one message, from 1 to 5; images do not count.
         * Defaults to 5.
         */
        maxPerMessage?: number;
        /**
         * Entity kinds shown by default in the Catalog entity reference picker
         * (`Core` preset). Defaults to `['System', 'Component', 'Resource',
         * 'API', 'Template', 'TemporalWorkflow']`, excluding `User`, `Group`,
         * and `Location`.
         * @visibility frontend
         */
        defaultKinds?: string[];
      };
      /**
       * Automatic visible page outline capture stored with a message sent,
       * inserted, or queued outside AI Chat's own routes. The model gets the
       * page card only and reads the outline with `read_current_page`.
       */
      pageSnapshot?: {
        /**
         * Whether to capture and send visible content from the current
         * Backstage page. Defaults to `true`. Set to `false` to send only the
         * page path and entityRef.
         */
        enabled?: boolean;
        /**
         * Maximum characters captured per page snapshot, from 1 to 8000.
         * Defaults to 6000.
         */
        maxChars?: number;
      };
      /**
       * Images in messages. They need `llm.images`.
       */
      images?: {
        /** Most images in one message. Defaults to 4. */
        maxPerMessage?: number;
        /** Largest image, in bytes. Defaults to 5242880 (5 MB). */
        maxBytes?: number;
        /**
         * Most image bytes the model gets in one call, and the messages of one
         * run may have in all. At least `maxPerMessage` times `maxBytes`; a
         * smaller value stops the backend at startup. Defaults to 20971520
         * (20 MB).
         */
        maxBytesPerInput?: number;
        /**
         * Most images of a session that are uploaded and in no message yet.
         * Defaults to 12.
         */
        maxPendingPerSession?: number;
        /**
         * What one image counts in the context budget, in tokens. It is an
         * estimate, and it has not been measured against a real model. Too
         * low, and the input can pass the context limit of the model; too
         * high, and older images are left out sooner. Set it for the model
         * you use. Defaults to 1600.
         */
        tokensPerImage?: number;
      };
    };
    /**
     * System prompt for agents that do not specify their own `systemPrompt`.
     * Replaces the built-in system prompt in full (whitespace-only falls back
     * to the built-in prompt). Security notices under `aiChat.prompts.*` are
     * controlled separately and remain enabled by default.
     */
    systemPrompt?: string;
    /**
     * Automatically build one default toolset per plugin id listed in
     * `backend.actions.pluginSources` (`id: pluginId`, `title: pluginId`,
     * `actions: ['<pluginId>:*']`, `default: true`, `egress: false`). Entries
     * that do not match the toolset id format or appear in
     * `autoToolsetsExclude` are skipped. Entries in `aiChat.toolsets` with the
     * same id override individual fields (and may omit `actions`); other ids
     * are appended. Defaults to false.
     */
    autoToolsetsByPlugin?: boolean;
    /**
     * Plugin ids from `backend.actions.pluginSources` to skip when
     * `autoToolsetsByPlugin` is true (for example `auth` or `scaffolder`).
     */
    autoToolsetsExclude?: string[];
    /**
     * Groups of actions, by toolset id. A session offers the actions of the
     * toolsets that are switched on for it; the user switches toolsets on and
     * off in their own session, but only these. An action in no toolset is
     * never offered. When neither this nor `autoToolsetsByPlugin` is set, one
     * toolset with every action is on for every session.
     */
    toolsets?: {
      [toolsetId: string]: {
        /** Name shown to the user. */
        title?: string;
        /**
         * Action and MCP tool ID patterns (`*` matches any characters,
         * including `:`), for example `catalog:*` or `k8s:*`. Required unless
         * overriding a toolset generated by `autoToolsetsByPlugin`.
         */
        actions?: string[];
        /** Action ID patterns that are not part of the toolset. */
        exclude?: string[];
        /** Whether a new session has the toolset switched on. Defaults to false. */
        default?: boolean;
        /**
         * Set it when the actions send data out of the organization. Such an
         * action asks for approval even when it is read-only. Defaults to
         * false.
         */
        egress?: boolean;
      };
    };
    /**
     * What happens when the model calls a tool, by tool ID: `allow` runs it at
     * once, `ask` asks the user first, `deny` never runs it and never offers
     * it. `allow` takes effect only for a tool that is read-only and is not in
     * an `egress` toolset; any other tool asks, and the backend logs a
     * warning. An action is read-only only when it marks itself so. An MCP
     * tool is read-only only when `mcpServers.<id>.readOnlyTools` matches it.
     * Keys are complete tool IDs, including an MCP id `prefix:toolName`; a key
     * with `*` is refused. A tool that is not listed is `allow` when it is
     * read-only and `ask` otherwise.
     */
    policy?: {
      [actionId: string]: 'allow' | 'ask' | 'deny';
    };
    /**
     * Shared settings for MCP tool output. Servers are `mcpServers`.
     */
    mcp?: {
      /**
       * Secret used to derive the boundary marker around MCP tool output.
       * When omitted, a fixed fallback is used. The call id is not sent to
       * the MCP server. Set this so a caller that learns the session id and
       * the call id still cannot forge the marker.
       * @visibility secret
       */
      boundarySecret?: string;
      /**
       * Most per-user connections kept open for each MCP server; the least
       * recently used ones are closed first. From 1 to 1000. Default 32.
       */
      maxEndpoints?: number;
      /**
       * How long, in milliseconds, a per-user connection may be idle before it
       * is closed. From 1000 to 86400000. Default 900000.
       */
      endpointIdleMs?: number;
      /**
       * Global OAuth 2.1 settings shared by MCP servers configured with
       * `aiChat.mcpServers.<id>.auth.mode: oauth`.
       */
      oauth?: {
        /**
         * Base64 or base64url-encoded 32-byte key used to encrypt stored MCP
         * OAuth tokens and DCR client secrets (AES-256-GCM). Required at
         * startup whenever any MCP server enables `auth.mode: oauth`.
         * @visibility secret
         */
        encryptionKey?: string;
        /**
         * Public OAuth 2.1 callback URL registered with authorization servers
         * (for example `https://backstage.example.com/api/ai-chat/mcp/oauth/callback`).
         * Defaults to `<backend.baseUrl>/api/ai-chat/mcp/oauth/callback`.
         */
        redirectUri?: string;
        /**
         * Optional frontend base URL (for example `https://backstage.example.com`)
         * prepended to relative return paths after `/mcp/oauth/callback`
         * redirects the browser. Defaults to `app.baseUrl` when set, or a
         * relative path otherwise.
         */
        frontendReturnBaseUrl?: string;
      };
    };
    /**
     * External MCP servers whose tools are offered beside the actions of the
     * actions registry. A server that is down, slow or disconnected does not
     * block the other tools. Each server is either a remote URL (Streamable
     * HTTP, with SSE as a fallback) or a stdio command for development. The
     * command is only the one named here; model input never starts a process.
     * A tool id is `<prefix>:<remote name>`. `prefix` defaults to the server
     * id. The model adapter turns `:` into `_` and shortens a name that is
     * longer than 64 characters, so keep prefixes short.
     */
    mcpServers?: {
      [serverId: string]: {
        /**
         * Streamable HTTP URL of the server, for example
         * `https://mcp.example.com/mcp`. The client tries SSE on the same
         * URL when the server rejects Streamable HTTP. Not checked against
         * private network ranges (no SSRF check); administrators are
         * responsible for configuring trusted endpoints.
         */
        url?: string;
        /**
         * Headers sent with every request, for a credential shared by every
         * user. Values usually come from environment substitution, for
         * example `${MCP_TOKEN}`.
         * @deepVisibility secret
         */
        headers?: {
          [name: string]: string;
        };
        /**
         * Executable of a stdio server, for development. The process is
         * started only from this configuration.
         */
        command?: string;
        /** Arguments of the stdio command. Not a shell command. */
        args?: string[];
        /**
         * Extra environment variables of the stdio process. The process does
         * not receive the environment of the backend.
         * @deepVisibility secret
         */
        env?: {
          [name: string]: string;
        };
        /**
         * Seconds to wait for a connection or one tool call. An integer from
         * 1 to 600. Defaults to 30.
         */
        timeoutSeconds?: number;
        /**
         * Tool id prefix. Defaults to the server id. A letter, then letters,
         * digits, `-` and `_`, at most 64 characters.
         */
        prefix?: string;
        /**
         * Glob patterns of remote tool names to offer (`*` matches any
         * characters). Omit to offer every tool that is not denied. An empty
         * list offers nothing.
         */
        allowTools?: string[];
        /**
         * Glob patterns of remote tool names that are never offered. Deny
         * wins over allow.
         */
        denyTools?: string[];
        /**
         * Glob patterns of remote tool names this installation marks
         * read-only. Every other MCP tool asks for approval. A remote
         * read-only hint does not mark a tool read-only.
         */
        readOnlyTools?: string[];
        /**
         * Wrap tool output in a boundary before it is stored and sent to the
         * model. Defaults to true. Built-in actions are not wrapped.
         */
        untrustedResults?: boolean;
        /**
         * SHA-256 hashes of the tools you reviewed, by remote tool name, as
         * 64 hex digits with or without a `sha256:` prefix. The hash covers
         * the name, title, description and input schema as the server sends
         * them; the backend logs it at `info` when it first sees a tool.
         * When set, only a listed tool whose definition matches is offered
         * and callable; any other tool is not offered. An empty object offers
         * nothing. Omit to trust the first definition seen in each process.
         */
        toolHashes?: {
          [toolName: string]: string;
        };
        /**
         * What happens when a tool's description or input schema differs from
         * the first one seen (not used with `toolHashes`, which always
         * blocks). `block` (default) stops offering the tool while it
         * differs. `warn` logs, audits and accepts the new definition. Both
         * write the Auditor event `mcp-tool-change`.
         */
        onToolChange?: 'block' | 'warn';
        /**
         * Per-server authentication mode. Defaults to `static` (uses static
         * `headers` / `env`). Set `mode: oauth` to enable per-user MCP OAuth
         * 2.1 (Authorization Code + PKCE) with encrypted token persistence.
         */
        auth?: {
          /** Authentication mode: `static` (default) or `oauth`. */
          mode?: 'static' | 'oauth';
          /** Pre-registered OAuth 2.1 client identifier (preferred for enterprise IdPs). */
          clientId?: string;
          /**
           * Pre-registered OAuth 2.1 client secret (requires `clientId`).
           * @visibility secret
           */
          clientSecret?: string;
          /**
           * Client ID Metadata Document (CIMD) HTTPS URL for URL-based client
           * identification when `clientId` is not set.
           */
          clientMetadataUrl?: string;
          /**
           * Allow RFC 7591 Dynamic Client Registration (DCR) when neither
           * `clientId` nor CIMD applies. Defaults to false.
           */
          allowDynamicRegistration?: boolean;
          /**
           * Expected OAuth issuer URL pinned against discovered authorization
           * server metadata and RFC 9207 `iss` callback parameters.
           */
          expectedIssuer?: string;
          /**
           * Explicit OAuth scopes to request (for example Keycloak Client
           * Scopes with Audience Mappers).
           */
          scopes?: string[];
          /**
           * Optional static authorization endpoint URL override (useful in
           * split-horizon Docker/Kubernetes environments).
           */
          authorizationUrl?: string;
          /**
           * Optional static token endpoint URL override (useful in
           * split-horizon Docker/Kubernetes environments).
           */
          tokenUrl?: string;
          /**
           * Allow plain HTTP for OAuth discovery and token endpoints.
           * Defaults to false (HTTPS required).
           */
          allowHttp?: boolean;
          /**
           * Allow private/loopback network addresses for OAuth discovery and
           * token endpoints. Defaults to false (SSRF blocked).
           */
          allowPrivateNetwork?: boolean;
        };
      };
    };
    /**
     * Reading and continuing the conversations of a user from outside the
     * chat page or from another session. Read at startup; everything here is
     * off by default.
     */
    conversations?: {
      /**
       * Actions an MCP client calls through `mcp-actions`:
       * `ai-chat:list-sessions`, `ai-chat:get-session`,
       * `ai-chat:ask-session`, `ai-chat:get-run` and `ai-chat:cancel-run`.
       */
      mcpActions?: {
        /** Registers the actions. Defaults to false. */
        enabled?: boolean;
        /**
         * Seconds `ask-session` and `get-run` wait when the caller names
         * none. A non-negative integer. Defaults to 20.
         */
        defaultWaitSeconds?: number;
        /**
         * Longest wait in seconds; a longer `waitSeconds` is cut to it. Keep
         * it below the timeout of the proxy in front of the backend. A
         * non-negative integer. Defaults to 50.
         */
        maxWaitSeconds?: number;
        /**
         * Path of the chat page in the app, used in `approvalUrl`. Defaults
         * to `/ai-chat`.
         */
        chatPath?: string;
      };
      /**
       * Built-in tools of a run on the other sessions of its user:
       * `list_sessions`, `read_session`, `ask_session`, `get_session_run` and
       * `cancel_session_run`.
       */
      crossSession?: {
        /** Offers the tools. Defaults to false. */
        enabled?: boolean;
        /**
         * The most sessions a chain of `ask_session` calls goes through. An
         * integer from 1 to 3. Defaults to 2.
         */
        maxDepth?: number;
        /**
         * Seconds `ask_session` and `get_session_run` wait when the call
         * names none. A non-negative integer. Defaults to 20.
         */
        defaultWaitSeconds?: number;
        /**
         * Longest wait in seconds; a longer `waitSeconds` is cut to it. Keep
         * it below `aiChat.toolTimeoutSeconds`. A non-negative integer.
         * Defaults to 50.
         */
        maxWaitSeconds?: number;
        /**
         * Path of the chat page in the app, used in `approvalUrl`. Defaults
         * to `/ai-chat`.
         */
        chatPath?: string;
      };
    };
    /**
     * Limits for a share that keeps updating, whether a share may target
     * every signed-in user, and which catalog entities may be recipients.
     * Read at startup. When `sharing`, `live`, `signedInUsers` or
     * `recipients` is left out, the defaults are used.
     */
    sharing?: {
      live?: {
        /**
         * Whether a share may keep updating. Defaults to true. `false`
         * refuses a new live share and a new life for one.
         */
        enabled?: boolean;
        /**
         * Hours a live share lasts when nobody picks a life. A positive
         * integer, at most `maxHours`. Defaults to 24.
         */
        defaultHours?: number;
        /**
         * Longest life of a live share, in hours. A positive integer, at
         * least `defaultHours`. Defaults to 72.
         */
        maxHours?: number;
      };
      signedInUsers?: {
        /**
         * Whether a share may target every signed-in user. Defaults to
         * true. `false` refuses a new signed-in share. Existing shares
         * still grant read, refresh, cancel and a new life.
         */
        enabled?: boolean;
      };
      /**
       * Catalog kinds a new named share may use. Defaults to User and Group
       * when left out. An empty list, the same kind twice, or a `filter`
       * that is not a filter predicate stops the backend at startup.
       * `User` and `Group` are the subjects a share stores. Any other kind
       * is only a way to find people: the share is stored for each user or
       * group in that entity's `ownedBy` relation, decided when the share
       * is created. To allow more than one shape of one kind, put `$any`
       * inside that kind's `filter`.
       */
      recipients?: Array<{
        /** Catalog kind, for example `User`, `Group` or `System`. */
        kind: string;
        /**
         * Extra Backstage filter predicate for this kind, passed to the
         * catalog unchanged. Omit to include every entity of the kind.
         * Field names are paths such as `spec.type`. Operators include
         * `$all`, `$any`, `$not`, `$in`, `$exists`, `$contains` and
         * `$hasPrefix`.
         */
        filter?: {
          [key: string]: unknown;
        };
      }>;
    };
    /**
     * Agents. Without this, the only agent is `default`: `aiChat.systemPrompt`
     * in full when non-empty, or the built-in system prompt otherwise. An agent
     * here is added next to that one. An agent whose id is `default` replaces
     * the built-in agent. An agent id has at most 64 characters.
     *
     * The system prompt of a configured agent is that agent's `systemPrompt` in
     * full when set (whitespace-only falls back to the built-in prompt), or
     * `aiChat.systemPrompt` in full when the agent omits it (or the built-in
     * prompt when omitted or whitespace-only). The two texts are not combined.
     *
     * `skills` chooses which configured and module-registered skills the
     * agent offers through `load_skill` (omitting it offers all registered
     * skills; an empty list offers none). `planning: required` gives the
     * agent only `update_plan` in the first step of every run. `model`
     * chooses the model of the agent's runs and titles. `toolsets` limits
     * the tools of the agent. A value that is not valid stops the
     * backend at startup.
     *
     * A backend module can register further agents and skills through
     * `@kwkevinchan/backstage-plugin-ai-chat-node`. Registering an agent with
     * id `default` in a module replaces the built-in agent when
     * `agents.default` is not configured. An id that both this block
     * (or `skills.directories`) and a module define stops the backend.
     */
    agents?: {
      [agentId: string]: {
        /** Name shown to the user. */
        title?: string;
        /**
         * System prompt for this agent. Replaces the built-in system prompt in
         * full, instead of `aiChat.systemPrompt` (whitespace-only falls back to
         * the built-in prompt).
         */
        systemPrompt?: string;
        /**
         * Toolset ids this agent names. Each one has to exist in `toolsets`
         * (or be `default`, when `toolsets` is not set). Only the tools of
         * these toolsets go to the model; `[]` gives none. Omit to allow every
         * toolset.
         */
        toolsets?: string[];
        /**
         * Skill ids this agent may load with `load_skill`. Omit to allow all
         * registered skills; set `[]` to disable skills for this agent.
         */
        skills?: string[];
        /**
         * Id of a model: `default` (`llm`), a key of `models`, or a model
         * client a module added. Defaults to `default`.
         */
        model?: string;
        /**
         * Whitelist of model ids users may switch to within conversations of
         * this agent. Each id must be `default`, a key of `models`, or a model
         * client registered by a backend module. When omitted, only the
         * agent's default `model` is allowed and the model selector stays
         * hidden. Cannot be combined with an external `runtime`.
         */
        allowedModels?: string[];
        /**
         * `required`: the first step of every run of this agent offers only
         * `update_plan`, so the agent writes a plan first.
         */
        planning?: 'required';
        /**
         * Execution runtime id. Defaults to `harness` (the built-in loop).
         * Any other value must match an external runtime registered via
         * `aiChatHarnessExtensionPoint.addAgentRuntime`, and cannot be combined
         * with `toolsets`, `skills`, `model`, `allowedModels`, or `planning`.
         */
        runtime?: string;
        /**
         * Runtime-specific options passed to an external `AgentRuntime`.
         * Known credential fields (`apiKey`, `auth.token`, `auth.apiKey`) are
         * declared with secret visibility so Backstage never exposes them to
         * the frontend; other runtime-specific keys remain open.
         */
        runtimeOptions?: {
          /**
           * API key for runtimes that authenticate with a top-level key (for
           * example Dify).
           * @visibility secret
           */
          apiKey?: string;
          /**
           * Static authentication credentials for runtimes that use an `auth`
           * block (for example A2A and workflow-webhook).
           */
          auth?: {
            /** Credential type (for example `bearer` or `apiKey`). */
            type?: string;
            /**
             * Bearer token.
             * @visibility secret
             */
            token?: string;
            /**
             * API key.
             * @visibility secret
             */
            apiKey?: string;
            /** Header name that carries the API key. */
            headerName?: string;
          };
          [key: string]: unknown;
        };
      };
    };
    /**
     * Most characters of the output of a tool (Backstage actions and MCP
     * tools), and of the output of `load_skill`, that are stored and sent to
     * the model; the rest is cut. At least 100 (a smaller value stops the
     * backend at startup). Defaults to 20000.
     */
    maxToolOutputChars?: number;
    /**
     * Output rules for tools (Backstage actions and MCP tools) that match a
     * tool ID pattern (`*` matches any characters, including `:` for MCP tool
     * IDs `prefix:toolName`). When patterns overlap, the smallest limit and
     * every field apply. `update_plan` and `load_skill` are built-in tools
     * that cannot be targeted, and a key with one of their names stops the
     * backend at startup.
     */
    toolOutput?: {
      [toolIdPattern: string]: {
        /**
         * Most characters of the output that are kept, from 100 up to
         * `maxToolOutputChars`.
         */
        maxOutputChars?: number;
        /**
         * Field names whose values become `"[redacted]"`, at any depth, before
         * the output is cut. They are not stored, streamed or sent to the
         * model. An output nested deeper than 100 levels is not kept.
         */
        redact?: string[];
      };
    };
    /**
     * Most tools that are not read-only (Backstage actions and MCP tools) one
     * user may run per minute, over all sessions and backends, from 1 to
     * 10000. A change over the limit does not run, even after the approval,
     * and the run goes on. No limit when not set.
     */
    writesPerMinute?: number;
    /**
     * How long a session is kept. A task runs every hour and deletes a
     * session whose last change is older than `days`, with its runs,
     * messages, queued messages and images. The audit log is not part of the
     * session and is left as it is. A session with a run that has not ended
     * is kept until that run ends. Pinning or archiving a session does not
     * keep it past `days`; those changes do count as a change, so the time
     * starts again from then. Defaults to 90. Set `days` to 0 to keep every
     * session.
     */
    retention?: {
      /**
       * Days after the last change of a session. One day is 24 hours. A
       * session changed exactly this long ago is kept. 0 keeps every session.
       * Defaults to 90.
       */
      days?: number;
      /**
       * Where a session goes before the retention deletes it. Read at
       * startup. With `s3`, each expired session is written to the bucket as
       * one JSON object (the session, its runs, items and queued messages;
       * not its shares nor the bytes of its images) and deleted only once it
       * is written; a session whose write fails stays for the next hour. Its
       * owner reads it, read-only, under `/expired-sessions`. The plugin does
       * not delete the objects; a lifecycle rule of the bucket can.
       */
      expired?: {
        /** `none` (the default) keeps nothing. */
        store?: 'none' | 's3';
        /**
         * The bucket, used when `store` is `s3`, with the same settings as
         * `aiChat.attachments.s3`. The credentials are not set here: the AWS
         * SDK finds them.
         */
        s3?: {
          /** The name of the bucket. Required when `store` is `s3`. */
          bucket?: string;
          /**
           * Put before the key of every object, as it is; the key is
           * `<prefix><session id>.json`. Must not start with `/`; at most 512
           * characters. Defaults to none.
           */
          prefix?: string;
          /** The URL of an S3-compatible store. Leave it out for AWS S3. */
          endpoint?: string;
          /** The region of the bucket. Defaults to the region the SDK finds. */
          region?: string;
          /** Addresses the bucket in the path, as MinIO needs. Defaults to false. */
          forcePathStyle?: boolean;
        };
      };
    };
    /**
     * Notices that `aiChatNotificationsModule` sends through Backstage
     * Notifications when a run ends as `expired`. Read at startup.
     */
    notifications?: {
      /**
       * The path of the chat page in the app. The link of a notice is this
       * path, `/`, and the session id. Starts with `/`. Defaults to
       * `/ai-chat`. Set it when the app mounts the chat page at another path.
       */
      linkPath?: string;
    };
    /**
     * Skills loaded into step context and read lazily on `load_skill`.
     */
    skills?: {
      /**
       * Paths to directories whose direct subdirectories contain `SKILL.md`.
       * A relative path is resolved against the working directory of the
       * backend process. Symbolic links are followed, but a subdirectory or
       * `SKILL.md` that resolves outside its directory stops the backend.
       */
      directories?: string[];
      /**
       * Dynamically loads skills from Backstage Catalog entities with
       * `kind: AiResource` and `spec.type: skill` using the signed-in user's
       * credentials. Disabled by default.
       */
      catalog?: {
        /**
         * Whether to query the Backstage Catalog for `AiResource`
         * (`spec.type: skill`) entities on each run. Defaults to false.
         */
        enabled?: boolean;
        /**
         * Only include `AiResource` skills whose `spec.agents` list contains
         * at least one of these values. When omitted, entities are not
         * filtered by `spec.agents`.
         */
        agents?: string[];
        /**
         * Only include `AiResource` skills whose `spec.lifecycle` matches one
         * of these values (for example `production`). When omitted, entities
         * are not filtered by lifecycle.
         */
        lifecycle?: string[];
        /**
         * URL prefixes that skill files may be read from. Without it, a skill
         * file is read only from the repository of its entity file. Needed for
         * an absolute URL in the `ai-chat.backstage.io/skill-path` annotation
         * and for a source location in another repository.
         */
        allowedUrls?: string[];
        /**
         * Seconds to cache `SKILL.md` contents fetched through `UrlReader`.
         * Set to 0 to disable caching. Integer from 0 to 86400. Defaults to
         * 300.
         */
        cacheTtlSeconds?: number;
      };
    };
    /**
     * Where the bytes of the images of the sessions are kept. The meta of an
     * image (size, type, SHA-256, whether a message uses it) always stays in
     * the database. Read at startup.
     */
    attachments?: {
      /**
       * `database` (the default) keeps the bytes in the database. `s3` puts
       * the bytes of each new image in a bucket of S3 or of an S3-compatible
       * store; an image stored before keeps its bytes in the database and is
       * still read from there. The backend reads the bytes and sends them;
       * the browser never gets a link to the bucket. Going back from `s3` to
       * `database` is not supported: an image whose bytes are in the bucket
       * can then not be read.
       */
      store?: 'database' | 's3';
      /**
       * The bucket, used when `store` is `s3`. The credentials are not set
       * here: the AWS SDK finds them (environment variables, shared files,
       * the role of the instance or of the pod).
       */
      s3?: {
        /** The name of the bucket. Required when `store` is `s3`. */
        bucket?: string;
        /**
         * Put before the key of every object, as it is; the key is
         * `<prefix><session id>/<image id>`. Must not start with `/`; at most
         * 512 characters. Defaults to none.
         */
        prefix?: string;
        /**
         * The URL of an S3-compatible store, for example a MinIO server.
         * Leave it out for AWS S3.
         */
        endpoint?: string;
        /** The region of the bucket. Defaults to the region the SDK finds. */
        region?: string;
        /**
         * Addresses the bucket in the path (`<endpoint>/<bucket>/<key>`)
         * instead of the host name. MinIO and other stores without a host
         * name for each bucket need it. Defaults to false.
         */
        forcePathStyle?: boolean;
      };
    };
    /**
     * Long-running tasks the chat hands to existing actions and does not
     * wait for. The chat does not talk to Temporal itself. `preset: temporal`
     * fills the paths for the public Temporal plugin actions
     * `temporal:start-workflow` (dispatch) and `temporal:get-workflow`
     * (status). `workflowUrl` is the detail link. A worker should use a
     * least-privilege service account. The user's access token and any
     * exchanged tokens are never written into the action input in plaintext.
     * When token exchange is on, an encrypted ticket may be written next to
     * the envelope.
     */
    asyncTasks?: {
      [sourceId: string]: {
        /**
         * `temporal` or `a2a` fills the action ids and the field paths below.
         * An explicit field replaces the preset.
         */
        preset?: 'temporal' | 'a2a';
        /**
         * Action ids or patterns (`*` matches any characters) that dispatch
         * a task. The call returns immediately with the task reference.
         */
        dispatchActions?: string[];
        /** Read-only action that returns the status of a task. */
        statusAction?: string;
        /**
         * JSON pointer in the start-action input where the chat writes
         * `requestedBy`, `approvedBy`, `requestedAt`, `approvedAt`,
         * `correlationId` and `policy`. For the Temporal preset this is
         * `/args/aiChat`. What the model supplies at that slot, and under
         * those names in the object that holds it, is discarded; the same
         * names deeper in the input are kept. The Temporal `args` field is an
         * argument list: for an array, a single value or no `args`, the chat
         * appends one object as the last argument and writes this slot (and
         * `grantKey`) inside it.
         */
        envelopeKey?: string;
        /**
         * JSON pointer where a human-identity grant is written when that
         * mode is on. For the Temporal preset this is `/args/aiChatGrant`.
         * The grant is not stored.
         */
        grantKey?: string;
        /** Where the start action's output is read. Pointers, not code. */
        startOutput?: {
          /** Becomes `taskId`. The Temporal preset reads `/workflowId`. */
          taskId?: string;
          /** Becomes `detailUrl`. The Temporal preset reads `/workflowUrl`. */
          detailUrl?: string;
          ids?: {
            workflowId?: string;
            runId?: string;
            namespace?: string;
          };
        };
        /**
         * Fields of the status-action input. Each value is a JSON pointer
         * into the stored task. The Temporal preset sends `namespace`,
         * `workflowId` and `runId`.
         */
        statusInput?: {
          [field: string]: string;
        };
        /** Where the status action's output is read. */
        statusOutput?: {
          status?: string;
          summary?: string;
          error?: string;
          detailUrl?: string;
          awaited?: string;
          inputRequired?: string;
          continuedAsNewRunId?: string;
          progressCurrent?: string;
          progressCompleted?: string;
          progressTotal?: string;
          progressPercent?: string;
          artifacts?: string;
        };
        /**
         * Maps a status string from the action to `submitted`, `working`,
         * `input-required`, `completed`, `failed`, `canceled` or `unknown`.
         * The Temporal preset maps Running and Paused to working, Completed to
         * completed, Failed, TimedOut and Terminated to failed, Canceled and
         * Cancelled to canceled, and ContinuedAsNew to working (the chat then
         * follows `continuedAsNewRunId` once). Waiting and WaitingForApproval
         * map to input-required.
         */
        statusMap?: {
          [status: string]:
            | 'submitted'
            | 'working'
            | 'input-required'
            | 'completed'
            | 'failed'
            | 'canceled'
            | 'unknown';
        };
        /**
         * Off by default. When on, the chat mints a short-lived HMAC grant
         * at dispatch and passes it only in `grantKey`. This is not OAuth
         * and not a token exchange. The secret stays on the backend.
         */
        humanIdentity?: {
          enabled?: boolean;
          /**
           * HMAC secret. Required when `enabled` is true. At least 32
           * characters. Do not send it to the browser.
           * @visibility secret
           */
          secret?: string;
          /**
           * Life of a grant in seconds. At most 300. Defaults to 300.
           */
          ttlSeconds?: number;
          /** Bound into the grant. Required when `enabled` is true. */
          audience?: string;
          /**
           * JSON pointer in the start input whose value is the task id the
           * grant is bound to. The Temporal preset uses `/workflowId`. A call
           * whose input has no task id there is refused before the user is
           * asked.
           */
          taskIdPath?: string;
        };
        /**
         * When true, a session that has turned on auto approval may approve
         * this source's dispatch without asking. Other tools still ask.
         * Defaults to false. A policy of `deny` is still refused.
         * @visibility frontend
         */
        allowAutoApprove?: boolean;
        /**
         * JSON pointer into the status output. A truthy value means the task
         * is waiting for the initiator to sign in again.
         * @visibility backend
         */
        reauthPointer?: string;
        /**
         * A button next to the composer that starts this source without the
         * model. Absent unless set. The form is `inputSchema`.
         * @visibility frontend
         */
        directStart?: {
          /** Button label, 1 to 200 characters. */
          title: string;
          /**
           * JSON schema (`type: object`) of the form. The chat does not run
           * schema code.
           */
          inputSchema: { [key: string]: unknown };
          /**
           * Exact dispatch action id. Required when every dispatch action is
           * a pattern. Otherwise the first exact action is used.
           */
          dispatchAction?: string;
          /**
           * Values placed under the user's input. Nested objects are replaced,
           * not merged.
           */
          defaults?: { [key: string]: unknown };
        };
        /** How the chat asks for status while a run is starting. */
        refresh?: {
          /** Tasks asked about in one run. 1 to 20. Defaults to 8. */
          maxTasksPerRun?: number;
          /** Characters kept of one summary. 40 to 2000. Defaults to 500. */
          maxSummaryChars?: number;
          /**
           * Seconds before the same task is asked again in a later step of
           * the same run. The first step of a run always asks. 0 to 3600.
           * Defaults to 30.
           */
          minIntervalSeconds?: number;
          /**
           * Milliseconds before a status read is skipped. 100 to 4000.
           * Defaults to 1500. A slow source does not fail the run.
           */
          timeoutMs?: number;
        };
        /**
         * How often the progress card may read the status route. The card
         * backs off from 1 to 20 seconds by itself; only the rate is set here.
         */
        polling?: {
          /**
           * Reads per user per minute. 1 to 600. Defaults to 60. Each backend
           * process counts for itself, so with N replicas one user can read
           * up to N times this in a minute.
           */
          maxPerMinute?: number;
        };
      };
    };
    /**
     * Exchanges the signed-in user's access token for a token the
     * orchestrator can use, and passes that token only as an encrypted
     * ticket on a dispatch that also carries a human-identity grant. Off by
     * default. The browser sees only `enabled`. An expired ticket is handled
     * by the orchestrator.
     */
    tokenExchange?: {
      /**
       * Master switch. Off by default. The frontend reads this to decide
       * whether to fetch an identity-provider token.
       * @visibility frontend
       */
      enabled?: boolean;
      /**
       * Token endpoint URL. Set this, or `baseUrl` together with `realm`,
       * not both.
       * @visibility backend
       */
      tokenUrl?: string;
      /**
       * Keycloak base URL, without a realm path. Used with `realm` when
       * `tokenUrl` is not set.
       * @visibility backend
       */
      baseUrl?: string;
      /**
       * Keycloak realm. Used with `baseUrl`.
       * @visibility backend
       */
      realm?: string;
      /**
       * Client id of the exchange client. The orchestrator uses the same client.
       * @visibility backend
       */
      clientId?: string;
      /**
       * Secret of the exchange client. The orchestrator holds the same secret.
       * @visibility secret
       */
      clientSecret?: string;
      /**
       * Audience requested for the exchanged token (the orchestrator).
       * @visibility backend
       */
      audience?: string;
      /**
       * Shared 32-byte key, base64 or base64url, used as the direct content
       * encryption key of the ticket (JWE dir, A256GCM).
       * @visibility secret
       */
      encryptionKey?: string;
      /**
       * Intake deadline of a ticket in seconds (`exp`), checked once when the
       * orchestrator accepts it. 60 to 86400. Defaults to 300.
       * @visibility backend
       */
      ticketTtlSeconds?: number;
      /**
       * Milliseconds before a token-exchange request is given up. 1000 to
       * 60000. Defaults to 10000.
       * @visibility backend
       */
      timeoutMs?: number;
      /**
       * Plugin id of the Temporal backend that receives the re-login signal.
       * Defaults to `temporal`.
       * @visibility backend
       */
      temporalPluginId?: string;
      /**
       * Signal name sent when the user signs in again. Defaults to `reauth`.
       * The Temporal plugin's signal allow-list must include this name.
       * @visibility backend
       */
      reauthSignal?: string;
    };
    /**
     * Temporal-backed delegation settings. Off by default. Requires an external
     * delegation workflow client registered via `aiChatDelegationExtensionPoint`
     * (for example `@kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation`).
     */
    delegation?: {
      /**
       * Master switch. Off by default. When enabled without a registered
       * delegation workflow client, or while Backstage DCR/CIMD OIDC endpoints
       * are enabled and `auth.omitIdentityTokenOwnershipClaim` is not `false`,
       * startup logs a warning and keeps delegation inactive.
       * @visibility backend
       */
      enabled?: boolean;
      /**
       * Maximum concurrent running delegations per user enforced by the
       * external quota workflow. Integer from 1 to 20. Defaults to 2.
       * @visibility backend
       */
      maxChainsPerUser?: number;
      /**
       * Maximum steps across an entire delegation workflow: an integer from 1
       * to 1000, or `unlimited`. Defaults to 10. The delegation workflow has
       * its own ceiling and rejects a plan with more steps.
       * @visibility backend
       */
      maxStepsPerChain?: number | 'unlimited';
      /**
       * How long the model call that drafts a plan may take, in seconds.
       * Integer from 1 to 600. Defaults to 20. `toolTimeoutSeconds` and the
       * `timeoutSeconds` of the model also limit it.
       * @visibility backend
       */
      draftTimeoutSeconds?: number;
      /**
       * Reasoning effort of the model call that drafts a plan. Sent only to a
       * model with `reasoning: true`. Defaults to none, so the model uses its
       * own default.
       * @visibility backend
       */
      draftReasoningEffort?: 'low' | 'medium' | 'high';
      /**
       * Default values for drafted execution plans.
       * @visibility backend
       */
      defaults?: {
        /**
         * Default execution plan lifetime in seconds. Integer from 60 up to
         * `upperBound.maxPlanTtlSeconds`. Defaults to 7200 (2 hours).
         * @visibility backend
         */
        planTtlSeconds?: number;
        /**
         * Default timeout in seconds for pending step approvals inside the
         * delegation workflow. Integer from 60 to 604800. Defaults to 86400
         * (24 hours).
         * @visibility backend
         */
        approvalTimeoutSeconds?: number;
      };
      /**
       * Risk category labels per tool id (for example `merge`, `deploy`,
       * `permission`, `ticket`). Tools in `merge`, `deploy`, or `permission`,
       * as well as untagged write tools, are forbidden from `autoApprove`.
       * @visibility backend
       */
      toolCategories?: Record<string, string>;
      /**
       * One-line summaries per tool id (1 to 200 characters) for the model that
       * drafts a plan. By default the model gets the title and the first
       * sentence of the description of a Backstage action, and no text for a
       * tool of a remote MCP server.
       * @visibility backend
       */
      toolSummaries?: Record<string, string>;
      /**
       * Tool ids or `prefix:*` patterns unconditionally denied when drafting
       * delegated execution plans.
       * @visibility backend
       */
      deny?: string[];
      /**
       * Catalog entity references or `prefix:*` patterns unconditionally
       * blocked at plan draft time and frozen into the delegation workflow's
       * limits.
       * @visibility backend
       */
      denyEntities?: string[];
      /**
       * Entity references of `TemporalWorkflow` entities that the model may
       * know when it drafts a plan: title, description, and the input schema
       * of the contract. Read as the user. This list does not restrict which
       * workflows a plan may start; use `denyEntities` for that. Defaults to
       * none.
       * @visibility backend
       */
      workflows?: string[];
      /**
       * Administrator upper-bound template applied to every drafted execution
       * plan before confirmation or auto-approval.
       * @visibility backend
       */
      upperBound?: {
        /**
         * Tool ids or `prefix:*` patterns allowed in delegated execution plans.
         * @visibility backend
         */
        allowedTools?: string[];
        /**
         * Tool ids or `prefix:*` patterns permitted in a plan's direct write
         * list (executed without per-call prompts once the plan is confirmed).
         * @visibility backend
         */
        directWriteTools?: string[];
        /**
         * Maximum plan lifetime in seconds. Integer from 60 to 86400. Defaults
         * to 28800 (8 hours).
         * @visibility backend
         */
        maxPlanTtlSeconds?: number;
        /**
         * Maximum delegation-wide budget caps frozen into the workflow. Each
         * value is an integer or `unlimited`. The delegation workflow applies
         * its own ceilings too.
         * @visibility backend
         */
        budget?: {
          /** Maximum total tokens across the delegation. Defaults to 500000. @visibility backend */
          maxTotalTokens?: number | 'unlimited';
          /** Maximum total tool calls across the delegation. Defaults to 40. @visibility backend */
          maxToolCalls?: number | 'unlimited';
          /** Maximum total steps across the delegation (at most `maxStepsPerChain`). Defaults to 10. @visibility backend */
          maxSteps?: number | 'unlimited';
          /** Maximum active wall-clock seconds across the delegation. Defaults to 7200. @visibility backend */
          maxWallClockSeconds?: number | 'unlimited';
        };
      };
      /**
       * Stricter template for automatic plan approval. Wildcards (`*`) are
       * rejected at startup. Tools categorized as `merge`, `deploy`, or
       * `permission` and untagged write tools cannot be listed here.
       * @visibility backend
       */
      autoApprove?: {
        /** Exact tool ids allowed for auto-approved plans (no wildcards). @visibility backend */
        allowedTools?: string[];
        /** Exact write tool ids allowed for auto-approved plans (must have an allowed category; no wildcards). @visibility backend */
        directWriteTools?: string[];
        /** Maximum plan TTL in seconds for auto-approved plans. Defaults to 3600. @visibility backend */
        maxPlanTtlSeconds?: number;
        /**
         * Strict upper thresholds: all four plan budget values must be strictly
         * less than (`<`) these thresholds to qualify for automatic approval.
         * Each value is an integer, or `unlimited` to skip that check.
         * @visibility backend
         */
        maxBudget?: {
          /** Strict token ceiling. Defaults to 30000. @visibility backend */
          maxTotalTokens?: number | 'unlimited';
          /** Strict tool-call ceiling. Defaults to 15. @visibility backend */
          maxToolCalls?: number | 'unlimited';
          /** Strict step ceiling. Defaults to 5. @visibility backend */
          maxSteps?: number | 'unlimited';
          /** Strict wall-clock ceiling in seconds. Defaults to 1800. @visibility backend */
          maxWallClockSeconds?: number | 'unlimited';
        };
      };
      /**
       * Circuit breaker threshold and auto-approve cooldown window.
       * @visibility backend
       */
      circuitBreaker?: {
        /**
         * Consecutive step/call failure threshold passed to the delegation
         * workflow circuit breaker. Integer from 1 to 100. Defaults to 3.
         * @visibility backend
         */
        maxBlockedCalls?: number;
        /**
         * Hours after a circuit-breaker trip during which the owner cannot use
         * automatic delegation approval. Integer from 1 to 720. Defaults to 24.
         * @visibility backend
         */
        autoApproveCooldownHours?: number;
      };
      /**
       * Optional link to running or finished delegation workflows. An http(s)
       * URL, or a path that starts with a single `/`. Without a placeholder it
       * is a base URL and `/workflows/<workflowId>/<runId>` is added. With
       * `{namespace}`, `{workflowId}` or `{runId}` it is a template.
       * @visibility backend
       */
      workflowUiBaseUrl?: string;
      /**
       * Signed human-identity grant configuration attached when starting an
       * external delegation workflow so the orchestrator can verify the owner.
       * @visibility backend
       */
      grant?: {
        /**
         * Shared HMAC-SHA256 secret (at least 32 UTF-8 bytes) matching the
         * orchestrator's `ASYNC_TASK_GRANT_SECRET`.
         * @visibility secret
         */
        secret?: string;
        /**
         * Target audience bound into the grant. Defaults to `code-agent-worker`.
         * @visibility backend
         */
        audience?: string;
        /**
         * Action claim bound into the grant. Defaults to `temporal:start-workflow`.
         * @visibility backend
         */
        action?: string;
        /**
         * Lifetime of the signed grant in seconds. Integer from 30 to 300.
         * Defaults to 300.
         * @visibility backend
         */
        ttlSeconds?: number;
      };
      /**
       * OAuth 2.0 Authorization Code + PKCE offline token settings. When
       * enabled, confirming a delegation redirects once to the identity
       * provider to obtain an offline refresh token, seals it into a compact
       * JWE bound to the workflow id and owner, and passes only the ciphertext
       * to the external delegation workflow.
       * @visibility backend
       */
      offlineAuth?: {
        /**
         * Enables the Authorization Code + PKCE offline token flow. Defaults to false.
         * @visibility backend
         */
        enabled?: boolean;
        /**
         * Identity provider base URL (without realm path). Used with `realm`
         * when `authorizationUrl` and `tokenUrl` are omitted.
         * @visibility backend
         */
        baseUrl?: string;
        /**
         * Identity provider realm. Used with `baseUrl`.
         * @visibility backend
         */
        realm?: string;
        /**
         * Explicit OAuth 2.0 authorization endpoint URL. Cannot be combined
         * with `baseUrl` or `realm`.
         * @visibility backend
         */
        authorizationUrl?: string;
        /**
         * Explicit OAuth 2.0 token endpoint URL. Cannot be combined with
         * `baseUrl` or `realm`.
         * @visibility backend
         */
        tokenUrl?: string;
        /**
         * OAuth 2.0 client id configured on the identity provider for offline
         * delegation tokens (for example `orchestrator`).
         * @visibility backend
         */
        clientId?: string;
        /**
         * OAuth 2.0 client secret for `clientId`.
         * @visibility secret
         */
        clientSecret?: string;
        /**
         * OAuth 2.0 callback URL registered on the identity provider. Defaults
         * to `<backend.baseUrl>/api/ai-chat/delegations/oauth/callback`.
         * @visibility backend
         */
        redirectUri?: string;
        /**
         * 32-byte key (base64 or base64url) shared with the orchestrator
         * (`TOKEN_EXCHANGE_KEY`) to seal offline refresh tokens as compact
         * direct JWE (`A256GCM`).
         * @visibility secret
         */
        encryptionKey?: string;
        /**
         * OAuth 2.0 scopes requested for read-only delegation plans. Defaults
         * to `['openid', 'offline_access', 'backstage-actions:read', 'backstage-actions:deliver']`.
         * @visibility backend
         */
        readScopes?: string[];
        /**
         * Additional OAuth 2.0 scopes appended ONLY when the confirmed plan
         * includes write steps. Defaults to `['backstage-actions:write']`.
         * @visibility backend
         */
        writeScopes?: string[];
        /**
         * Intake expiry of the sealed JWE ticket in seconds (`exp`). Integer
         * from 60 to 86400. Defaults to 300.
         * @visibility backend
         */
        ticketTtlSeconds?: number;
        /**
         * Timeout in milliseconds for token endpoint requests. Integer from
         * 1000 to 60000. Defaults to 10000.
         * @visibility backend
         */
        timeoutMs?: number;
        /**
         * Optional frontend base URL used to redirect the browser back to the
         * chat session after completing the OAuth callback. Defaults to
         * `app.baseUrl`.
         * @visibility backend
         */
        frontendReturnBaseUrl?: string;
        /**
         * Also revokes a refresh token that has no readable `typ`, such as an
         * opaque token. A token with `typ` `Refresh` is never revoked.
         * Defaults to false.
         * @visibility backend
         */
        revokeOpaqueTokens?: boolean;
        /**
         * Does not start a delegation when the sign-in returns a token that is
         * not confirmed as an offline token. Defaults to false.
         * @visibility backend
         */
        requireOfflineToken?: boolean;
      };
    };
    /**
     * Starter prompt cards shown on the empty chat page before the first
     * message. Omitted or empty shows no cards.
     */
    quickPrompts?: {
      /** Short title shown on the card (1 to 200 characters). */
      title: string;
      /** Brief description shown under the title (1 to 500 characters). */
      description: string;
      /** Prompt text sent when the user selects the card (1 to 8000 characters). */
      prompt: string;
      /** Optional category label used to group cards (at most 100 characters). */
      category?: string;
      /**
       * Optional texts of the card in other languages, by the language of the
       * app, such as `zh-TW`. A language that is not here shows the texts of the
       * card itself.
       */
      translations?: {
        [language: string]: {
          /** Title in this language (1 to 200 characters). */
          title: string;
          /** Description in this language (1 to 500 characters). */
          description: string;
          /** Prompt text sent in this language (1 to 8000 characters). */
          prompt: string;
          /** Category in this language (at most 100 characters). Defaults to the one of the card. */
          category?: string;
        };
      };
    }[];
    /**
     * Optional overrides and switches for built-in prompts and security
     * notices. Omitted keys use the built-in text.
     *
     * The six notice keys (`summaryNotice`, `referencesNotice`, `pageNotice`,
     * `toolResultNotice`, `contextProvidersNotice`, `skillToolNotice`) accept
     * `true` (built-in text), a custom string (1 to 4000 characters), or `false`
     * to disable the notice. String values `'true'` / `'false'` are rejected at
     * startup so YAML booleans are not confused with strings.
     */
    prompts?: {
      /**
       * System prompt used when summarizing older conversation steps. Non-empty
       * string, at most 4000 characters. Defaults to the built-in summary prompt
       * (which preserves the user's original language).
       */
      summary?: string;
      /**
       * System prompt used when generating a title for a session after its first
       * run. Non-empty string, at most 4000 characters. Defaults to the built-in
       * title prompt.
       */
      title?: string;
      /**
       * Notice prepended to an injected conversation summary. Omit or set `true`
       * for the built-in notice, set a non-empty string (at most 4000
       * characters) to replace it, or set `false` to use a neutral label
       * (`Summary of the earlier part of the conversation:`).
       */
      summaryNotice?: string | boolean;
      /**
       * Notice prepended to user-attached references in a message. Omit or set
       * `true` for the built-in notice, set a non-empty string (at most 4000
       * characters) to replace it, or set `false` to omit the notice.
       */
      referencesNotice?: string | boolean;
      /**
       * Notice prepended to a captured current-page snapshot. Omit or set `true`
       * for the built-in notice, set a non-empty string (at most 4000
       * characters) to replace it, or set `false` to omit the notice.
       */
      pageNotice?: string | boolean;
      /**
       * Notice appended to the system prompt warning that tool outputs are
       * untrusted data. Omit or set `true` for the built-in notice, set a
       * non-empty string (at most 4000 characters) to replace it, or set `false`
       * to omit the notice.
       */
      toolResultNotice?: string | boolean;
      /**
       * Notice prepended to context provider blocks. Omit or set `true` for the
       * built-in notice, set a non-empty string (at most 4000 characters) to
       * replace it, or set `false` to omit the notice.
       */
      contextProvidersNotice?: string | boolean;
      /**
       * Trust notice appended after the list of available skills explaining
       * that `load_skill` returns administrator-authored instructions without
       * approving actions. Omit or set `true` for the built-in notice, set a
       * non-empty string (at most 4000 characters) to replace it, or set `false`
       * to omit the notice.
       */
      skillToolNotice?: string | boolean;
      /**
       * Opening usage instruction line for the on-demand tool directory in the
       * system prompt. Non-empty string, at most 4000 characters. Booleans are
       * rejected at startup.
       */
      toolDirectoryUsage?: string;
      /**
       * Trust notice appended after the opening line of the on-demand tool
       * directory warning that tool names and descriptions are untrusted data.
       * Omit or set `true` for the built-in notice, set a non-empty string (at
       * most 4000 characters) to replace it, or set `false` to omit the notice.
       */
      toolDirectoryNotice?: string | boolean;
      /**
       * System prompt of the model call that drafts a delegation plan. Non-empty
       * string, at most 4000 characters. Defaults to the built-in prompt.
       * Advanced setting: the answer must still be one JSON object with the
       * fields of the built-in prompt. The administrator limits always apply.
       */
      delegationDraft?: string;
    };
    /**
     * Progressive tool loading settings. Offered tools not matched by
     * `alwaysLoad` appear in a compact directory in the system prompt and enter
     * native `tools` on demand via `load_skill` or `load_tools`.
     */
    toolLoading?: {
      /**
       * Action or MCP tool ID patterns (same glob syntax as `toolsets.actions`)
       * always sent natively in every step. Defaults to `[]`. Set to `['*']` to
       * send all offered tools natively on every step.
       */
      alwaysLoad?: string[];
      /**
       * Optional short operator descriptions (at most 100 characters each)
       * keyed by source prefix (e.g. `acme`) or exact tool ID (e.g.
       * `acme:op_17`) to help the model recognize unclear tools in the
       * directory.
       */
      hints?: {
        [toolOrSource: string]: string;
      };
      /**
       * Maximum number of dynamically revealed tools kept in native `tools` at
       * once before LRU eviction. Integer from 1 to 200. Defaults to 40.
       */
      maxLoadedTools?: number;
    };
    /**
     * Route rules that add a label, query parameters and tools to the page card
     * of a path (`aiChat.pageContext`). They do not decide whether the page
     * outline is captured.
     */
    pageContext?: {
      /**
       * Route patterns mapping Backstage paths to suggested tool ids and
       * whitelisted query parameters. Built-in rules for Catalog
       * (`/catalog/:namespace/:kind/:name`) and TechDocs
       * (`/docs/:namespace/:kind/:name`) are active by default and can be
       * overridden by declaring a rule with the same normalized `path`.
       */
      routes?: Array<{
        /**
         * Path pattern starting with `/` (for example `/acme/deploys/:id`).
         * `:param` segments capture path parameters.
         */
        path: string;
        /**
         * Optional human-readable label for the page (at most 200 characters).
         * Supports `:param` placeholders interpolated from captured path or
         * whitelisted query parameters.
         */
        label?: string;
        /**
         * Optional whitelist of query parameter names to extract from the URL
         * (1 to 10 non-empty strings). Unlisted query parameters are ignored.
         */
        queryParams?: string[];
        /**
         * Non-empty list of tool ids offered on this page (1 to 20 entries).
         * Only tools permitted and enabled for the current session are exposed
         * to the model.
         */
        actions: string[];
      }>;
    };
    /** The call that names a session after its first run. */
    title?: {
      /**
       * How long the call may take, in seconds. Integer from 1 to 120.
       * Defaults to 8.
       */
      timeoutSeconds?: number;
      /**
       * Reasoning effort of the call. Sent only to a model with
       * `reasoning: true`. Defaults to none, so the model uses its own default.
       */
      reasoningEffort?: 'low' | 'medium' | 'high';
      /**
       * Optional model id dedicated to automatic session naming (`default` or a
       * key in `aiChat.models`). When omitted, built-in agents use the model
       * that ran the first turn.
       */
      model?: string;
      /**
       * Automatic naming strategy for agents backed by an external runtime.
       * `'truncate'` (default) derives the title from the first user message
       * without calling `aiChat.llm`. `'llm'` opts into calling the naming
       * model (`aiChat.title.model` or `default`).
       */
      externalRuntime?: 'truncate' | 'llm';
    };
  };
}
