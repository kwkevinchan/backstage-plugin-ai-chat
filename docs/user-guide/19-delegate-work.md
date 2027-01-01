English | [繁體中文](../zh-TW/user-guide/19-delegate-work.md)

# 19 — Delegate Work to a Code Agent

## Goal

After the user confirms an execution plan, AI Chat performs one token handoff with an OIDC provider that can issue an offline refresh token, then passes a sealed ticket and an HMAC grant to `delegationWorkflow` on Temporal. This page uses Keycloak as that provider and connects the child workflow to `temporal-code-agent`.

A deployment without an OIDC provider that can issue offline tokens cannot use `temporal-code-agent` from AI Chat. This page covers Keycloak.

**When to use**

- The work continues after the chat Run ends, and `temporal-code-agent` runs it.
- The code agent calls Backstage actions with the user's offline token, and the action scope gateway checks the scopes.

**When not to use**

- You dispatch some other Temporal workflow, or an A2A task. That stays on [10 — Hand Long Tasks to Temporal or A2A](10-async-tasks.md). Token exchange on that page (`aiChat.tokenExchange`) is a different path from this offline Authorization Code flow.
- The identity provider cannot issue an `offline_access` refresh token.
- Backstage DCR or CIMD OIDC endpoints are enabled and you cannot set `auth.omitIdentityTokenOwnershipClaim: false`. Delegation stays inactive.

DCR or CIMD (for example, an IDE that signs in to MCP Actions) can run next to delegation in one Backstage. Set `auth.omitIdentityTokenOwnershipClaim: false` in `app-config.yaml` and restart the backend. Interactive sign-in tokens then carry the `ent` claim and DCR/CIMD tokens do not. AI Chat treats a token without `ent` as delegated: it can read and cannot change data or approve actions. The trade-off is that every sign-in token lists the user's groups, so a user in many groups gets a larger token. Check the header size limits of your proxies.

## Prerequisites

- You completed [01 — Install and Connect a Model](01-install-and-connect.md).
- `temporal-code-agent` `v0.2.0` or later is running on Temporal. It registers `delegationWorkflow` and listens on the same task queue as AI Chat. Older versions do not have this workflow.
- If the catalog entity of a workflow has a `spec.contract`, `@kwkevinchan/backstage-plugin-temporal-backend` is `0.5.0` or later. Older versions reject the entity.
- Keycloak has a confidential client that allows Authorization Code with PKCE, `offline_access`, and the Backstage action scopes below. The redirect URI registered on that client is the AI Chat callback. AI Chat and the code agent use this same client, because Keycloak lets only the client that issued a refresh token refresh it.
- That client has an **Audience** protocol mapper whose **Included Client Audience** is its own client id. Without it, the access token has no matching `aud`, and the Keycloak bearer provider rejects it.
- The realm setting **Revoke Refresh Token** is off. The parent workflow and a child workflow share one offline refresh token.
- Leave these switches off: `auth.experimentalDynamicClientRegistration.enabled`, `auth.clientIdMetadataDocuments.enabled`, and `auth.experimentalClientIdMetadataDocuments.enabled`. If any of them is true, the backend logs that delegation will remain inactive.

## Steps

A delegated run goes from the confirmed plan to the child workflow:

![A delegated run moves from confirmation in AI Chat, through a Keycloak offline grant, a sealed ticket and an HMAC grant, into Temporal delegationWorkflow, then to a child workflow or an agent step.](../images/user-guide-19-delegation.excalidraw.svg)

1. Install the Temporal delegation module, the Keycloak bearer provider, and the action scope gateway:

   ```ts
   backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
   backend.add(
     import(
       '@kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation'
     ),
   );
   backend.add(import('@backstage/plugin-auth-backend'));
   backend.add(
     import(
       '@kwkevinchan/backstage-plugin-auth-backend-module-keycloak-bearer-provider'
     ),
   );
   backend.add(
     import(
       '@kwkevinchan/backstage-plugin-backend-module-action-scope-gateway'
     ),
   );
   ```

   Without a `DelegationWorkflowClient` module, `aiChat.delegation.enabled: true` still only logs that delegation will remain inactive.

2. Turn on delegation and offline authorization. `offlineAuth.enabled` must be true. Set `baseUrl` plus `realm`, or set `authorizationUrl` plus `tokenUrl`. Do not mix the two pairs. `clientId`, `clientSecret`, and `encryptionKey` are required. When `redirectUri` is omitted, the callback is `<backend.baseUrl>/api/ai-chat/delegations/oauth/callback`, so `backend.baseUrl` must be set.

   `encryptionKey` is base64 or base64url, decodes to 32 bytes, and must equal the code agent's `TOKEN_EXCHANGE_KEY`. AI Chat uses it to seal `{ refreshToken }` as a compact direct JWE (`A256GCM`).

3. Set `aiChat.delegation.grant.secret`. This step is required for a run the orchestrator can verify. When the `grant` block is omitted, the backend can still start, and it does not attach a grant when it starts the workflow. The secret matches the orchestrator's `ASYNC_TASK_GRANT_SECRET`. That shared HMAC is how the orchestrator verifies the owner. Set the same value.

   If the `grant` block is present and `secret` is missing, empty, or shorter than 32 UTF-8 bytes, startup throws and the backend stops.

   ```yaml
   backend:
     baseUrl: https://backstage.example.com
   app:
     baseUrl: https://backstage.example.com
   aiChat:
     delegation:
       enabled: true
       offlineAuth:
         enabled: true
         baseUrl: https://keycloak.example.com
         realm: backstage
         clientId: ${DELEGATION_CLIENT_ID}
         clientSecret: ${DELEGATION_CLIENT_SECRET}
         encryptionKey: ${DELEGATION_ENCRYPTION_KEY}
       grant:
         secret: ${DELEGATION_GRANT_SECRET}
         audience: code-agent-worker
         action: temporal:start-workflow
       temporal:
         address: temporal.example.com:7233
         namespace: default
         taskQueue: code-agent
         workflowType: delegationWorkflow
         tls: false
   ```

4. Values that must be the same on both sides:

   | AI Chat                                       | Must equal                                                                 |
   | --------------------------------------------- | -------------------------------------------------------------------------- |
   | `aiChat.delegation.offlineAuth.encryptionKey` | The code agent's `TOKEN_EXCHANGE_KEY`                                      |
   | `aiChat.delegation.offlineAuth.clientId`      | The code agent's `TOKEN_EXCHANGE_CLIENT_ID`                                |
   | `aiChat.delegation.offlineAuth.clientSecret`  | The code agent's `TOKEN_EXCHANGE_CLIENT_SECRET`                            |
   | `aiChat.delegation.grant.secret`              | The code agent's `ASYNC_TASK_GRANT_SECRET`                                 |
   | `aiChat.delegation.temporal.address`          | The Temporal frontend the code agent uses                                  |
   | `aiChat.delegation.temporal.namespace`        | The namespace the code agent uses                                          |
   | `aiChat.delegation.temporal.taskQueue`        | The queue the code agent listens on                                        |
   | `aiChat.delegation.temporal.workflowType`     | The workflow type the code agent registers                                 |
   | `aiChat.delegation.temporal.tls`              | Whether that Temporal frontend uses TLS                                    |
   | `aiChat.delegation.temporal.apiKey`           | The same API key the code agent uses, when the cluster requires one        |
   | `aiChat.delegation.grant.audience`            | The audience written into the grant. The code agent must accept this claim |
   | `aiChat.delegation.grant.action`              | The action written into the grant. The code agent must accept this claim   |

   `readScopes` and `writeScopes` must be scopes Keycloak will issue and the action scope gateway will accept.

5. Register the Keycloak bearer provider. Use a built-in sign-in resolver. A built-in resolver writes `delegated: true` on the Backstage user token and copies the Keycloak JWT `scope`. A custom resolver does not add those claims. Set `audience`, and the only entry of `authorizedParties`, to the client id from `offlineAuth.clientId`. This `audience` is a Keycloak client id. It is not `grant.audience`.

   ```yaml
   auth:
     providers:
       keycloak-bearer:
         issuer: https://keycloak.example.com/realms/backstage
         audience: ${DELEGATION_CLIENT_ID}
         authorizedParties:
           - ${DELEGATION_CLIENT_ID}
         signIn:
           resolvers:
             - resolver: preferredUsernameMatchingUserEntityName
   ```

   `issuer`, `audience`, and `authorizedParties` are required. When `jwksUri` is omitted it is `${issuer}/protocol/openid-connect/certs`.

6. Install the action scope gateway. The default scopes match the scopes offline authorization requests. An interactive sign-in whose token has no `delegated: true` passes through. With `enforceDelegatedScope: true`, a token that has `delegated: true` and no `scope` gets HTTP 403. The default is false: the gateway logs a warning and allows the request.

   ```yaml
   actionScopeGateway:
     enabled: true
     enforceDelegatedScope: true
     scopes:
       read: backstage-actions:read
       write: backstage-actions:write
       destructive: backstage-actions:destructive
   ```

   The default `readScopes` are `openid`, `offline_access`, `backstage-actions:read`, and `backstage-actions:deliver`. The default `writeScopes` (`backstage-actions:write`) are added only when the confirmed plan has a write step. MCP `tools/call` denies `ai-chat:deliver-delegation-result` by default.

7. To let the draft see a `TemporalWorkflow` title, description, and `execute` input schema, put that entity reference in `aiChat.delegation.workflows`. The backend reads it as the user and removes the `delegation` property before the model sees the schema. An entity the user cannot read, or that `denyEntities` blocks, is omitted. The list does not restrict which workflows a plan can start. Block an entity with `denyEntities`.

8. Restart the backend. When `aiChat.delegation.enabled` and `offlineAuth.enabled` are both true, DCR/CIMD are off or `auth.omitIdentityTokenOwnershipClaim` is `false`, and the Temporal module is registered, startup does not log that delegation will remain inactive. Keep `draftTimeoutSeconds` (default 20) below `toolTimeoutSeconds`. Otherwise the backend warns that a slow plan draft is stopped by the tool timeout first. That warning is not the inactive message.

9. In a Session, ask the model to run the work in the background. The model calls `propose_delegation`. The user selects **Authorize & start** on the confirmation card. A popup window opens Keycloak once, at that moment. After the sign-in the popup closes and the Session updates in place. When the browser blocks the popup, the whole page redirects to Keycloak and then returns to the Session. The owner check requires the token `sub` or `preferred_username` to match the delegation owner. If offline authorization fails (for example, consent is denied or the provider returns an error), the callback redirects back with `?delegationAuthError=<error>` (truncated to 64 characters), and the chat UI reads `delegationAuthError` and shows `Delegation authorization failed: <error>`.

10. To link the delegation card to the Temporal pages of Backstage, set `aiChat.delegation.workflowUiBaseUrl` to a template. The link then reads **View workflow**. When a run id is unknown, the `/runs/{runId}` part is left out.

    ```yaml
    aiChat:
      delegation:
        workflowUiBaseUrl: /temporal/namespaces/{namespace}/workflows/{workflowId}/runs/{runId}
    ```

11. To follow your delegations without opening each Session, select **Background tasks** (see [15 — Use the Chat](15-use-chat.md)). It lists the plans that wait for **Authorize & start**, the running delegations and the steps that wait for approval, and you can act on them there.

## Result

- Delegation is off by default. It runs only when `enabled` is true, `offlineAuth.enabled` is true, DCR/CIMD are off or `auth.omitIdentityTokenOwnershipClaim` is `false`, and the Temporal delegation module is registered. If one of those is missing, the backend still starts, logs that delegation will remain inactive, and does not start a delegation workflow.
- The confirmation card shows the goal, workspace, steps, `entityRef`, definition of done, allowed tools, write warning, `denyEntities`, budget, and expiry. An agent step shows `instructions`, `role`, `repo`, `baseBranch`, `verifyCommands`, `verifyCwd`, `publishPr`, and `prTitle`. A step with `publishPr` opens a pull or merge request with its changes. A workflow step shows its `input` fields, including `repo`, `baseBranch`, and `spec`. A field longer than 200 characters is folded under **Show full text**.
- By default the draft sees only the latest user message. Tool output, reasoning, attachments, page snapshots, references, and messages copied by a fork are excluded. When the model sets `includeConversation` to true, the draft also receives earlier user and assistant text, newest first, up to 8000 characters, and the payload lists them oldest first. Truncation sets `conversationTruncated`. That plan is not a single-turn draft, so it always needs confirmation. The delegated run does not see the conversation. It receives the brief and `taskInstructions`.
- A new plan can reuse a workspace of an earlier delegation of the same user. The draft gets up to 20 of them, the ones of the Session first, with their repository and base branch. A draft with the conversation also gets their goal and status. A draft of the latest message only, which can be approved automatically, does not get these two, so that no text of an earlier run reaches it. A workspace is left out when it was idle for more than 7 days, when it was first used more than 30 days ago, or when its latest delegation ended with `workspace_expired`, `workspace_destroyed`, or `workspace_not_found`. A `workspaceId` that the draft writes is kept only when it is one of these. Any other value is dropped, and the run then uses the workspace of the Session. The chat model can list them with the read-only tool `list_delegation_workspaces`, so that the user can choose one. It names the chosen `workspaceId` in the chat and calls `propose_delegation` with `includeConversation`.
- Invalid workflow input can be corrected once. Both calls share `draftTimeoutSeconds`. If it is still invalid, or the model returns `{missing:[...]}`, no plan is made.
- **The sandbox of an agent step has no Git credentials, so the agent does not push a branch or open a pull request itself.** For a `coder` step with `publishPr: true`, which needs `repo` and `baseBranch`, the delegation workflow opens the pull or merge request after the checks of the step passed. A step of kind `workflow` can deliver one too, and then that Catalog workflow opens it. An agent step has instructions, a role (`researcher` or `coder`), a repository, a base branch, verify commands with their directory, `publishPr`, and `prTitle`. The code agent runs a step with `publishPr` as a child `codeAgentWorkflow`: it runs `verifyCommands` and fixes what fails, it can pause to ask a question or to wait for a write approval, and its tokens, tool calls, and time do not count against the limits of the chain. The draft uses `publishPr` or a listed `workflow` that fits for a new pull request, and a `workflow` to change an existing branch or pull request. All agent steps share one working directory, so a drafted plan is refused (`DELEGATION_DRAFT_FORMAT_INVALID`) when its agent steps name more than one `repo`, when an agent step without `repo` comes before the step with `publishPr`, when more than one step has `publishPr`, when agent steps with `repo` name different `baseBranch` values, or when the first of them has no `baseBranch`.
- An AI-drafted document cannot be opened as a pull request through delegation. The result of `knowledge.draft_org_doc` is not passed into the plan draft, and no step turns that text into a delegated pull request. See [17 — Search Catalog Knowledge](17-search-knowledge.md).
- The delegation panel shows the parent workflow's `delegationStatus`. When the parent snapshot includes `waitingForApproval`, the panel shows the step title, entity, definition of done, expiry, and **Approve step** / **Reject step**. For a workflow step it also shows the `input` that the workflow gets (secrets redacted). For an agent step it shows `repo`, `baseBranch`, `publishPr`, and `prTitle` when the step sets them, which needs a delegation worker that reports them. A step that the agent added after you confirmed the plan, such as one with `publishPr`, says so. Approve and reject send an Update on the parent workflow. When the parent runs and reports no wait of its own, the Temporal delegation module looks at up to five of its pending child workflows. If one has the search attribute `ApprovalPending` set to `true`, the delegation shows **Waiting for approval**, with the workflow type and a **Review & approve** link to the child workflow, or the child workflow id when `aiChat.delegation.workflowUiBaseUrl` is not set. The panel has no approve or reject buttons for that wait: answer it on the child workflow. The panel keeps refreshing every five seconds during that wait, so it shows the delegation go on after you answer.
- When an agent adds a `workflow` step or a step with `publishPr: true` during the run, that step waits for approval. Check the title, the entity, the definition of done, and the `input` or the target repository in the approval before you approve.
- When more than 24 hours pass between two agent steps, the code agent may have removed the working directory. The later step does not find the files of the earlier one.
- A delegated run has no later sign-in. Sign-in happens once, in the offline Authorization Code redirect at confirm time. Sign-in again is the long-task reauth path. See [10 — Hand Long Tasks to Temporal or A2A](10-async-tasks.md).
- AI Chat revokes a refresh token at the identity provider only when it is an offline token (JWT `typ: "Offline"`). A token with `typ: "Refresh"` is never revoked, because revoking it can sign the user out of the browser. For a provider that issues opaque offline tokens, set `offlineAuth.revokeOpaqueTokens`, and `TOKEN_EXCHANGE_REVOKE_OPAQUE` in the code agent. When a sign-in returns no confirmed offline token, the backend logs a warning, counts `ai_chat.delegation.offline_auth_degraded`, and starts the delegation anyway. Set `offlineAuth.requireOfflineToken` to refuse it instead: the chat then shows `DELEGATION_OFFLINE_TOKEN_REQUIRED`, and an administrator checks the `offline_access` scope and role at the provider.
- Chain limits. `temporal-code-agent` has its own ceiling for each value, with the same defaults as below. The lower value wins. To raise a limit, change it in AI Chat and in the code agent:

  | Limit                                               | Default  | Notes                                                                      |
  | --------------------------------------------------- | -------- | -------------------------------------------------------------------------- |
  | `upperBound.budget.maxTotalTokens`                  | `500000` | Total tokens of the agent steps                                            |
  | `upperBound.budget.maxToolCalls`                    | `40`     | Total tool calls of the agent steps                                        |
  | `upperBound.budget.maxWallClockSeconds`             | `7200`   | Active wall-clock time of the agent steps, sent as `limits.maxExecutionMs` |
  | `defaults.approvalTimeoutSeconds`                   | `86400`  | How long a step waits for approval, sent as `limits.approvalTimeoutMs`     |
  | `upperBound.budget.maxSteps` and `maxStepsPerChain` | `10`     | Raise both. The code agent rejects a plan above its own ceiling            |

  The token, tool-call, and time limits apply to agent steps only. A workflow step, and a step with `publishPr`, uses its own limits and can run for at most 23 hours. Automatic approval is stricter: all four budget numbers must be strictly below the automatic-approval ceilings (defaults: tokens `30000`, tool calls `15`, steps `5`, wall clock `1800` seconds), and the plan lifetime cannot exceed the automatic-approval lifetime (default `3600` seconds). A plan with a workflow step or a `publishPr` step, and a plan that included earlier conversation, always needs a person to confirm it. Tools in `merge`, `deploy`, or `permission`, and untagged write tools, cannot be listed in the automatic-approval template.

  The first three limits and the two step limits also accept `unlimited`:

  ```yaml
  aiChat:
    delegation:
      maxStepsPerChain: unlimited
      upperBound:
        budget:
          maxTotalTokens: unlimited
          maxToolCalls: unlimited
          maxSteps: unlimited
          maxWallClockSeconds: unlimited
  ```

  Set the same in the code agent with `DELEGATION_MAX_TOKENS`, `DELEGATION_MAX_TOOL_CALLS`, `DELEGATION_MAX_STEPS`, and `DELEGATION_MAX_EXECUTION_SECONDS`. Upgrade the code agent first: an older version does not accept `unlimited`. Its MCP gateway has separate limits for each run, and one agent step can run for at most 30 minutes. With `unlimited`, set a spending limit at your model provider.

  The model that drafts the plan sees one line for each tool. For a Backstage action, this is the title and the first sentence of its description, at most 200 characters. When that sentence does not say what the tool is for, write your own. The text of a remote MCP server is not used, because someone outside your organization can change it. Such a tool has a summary only when you write one:

  ```yaml
  aiChat:
    delegation:
      toolSummaries:
        'catalog:query-catalog-entities': 'Find the entityRef and the owner of a service or a workflow'
  ```

  A drafted plan gets the limits of `upperBound.budget`, unless the user asks for smaller ones. These are above the default automatic-approval ceilings, so such a plan is not approved automatically. To allow it, raise the values of `autoApprove.maxBudget` above the limits of the plan, or lower `upperBound.budget`. The number for `maxSteps` cannot be more than `maxStepsPerChain`, so for this value use `unlimited`, or set `upperBound.budget.maxSteps` below `autoApprove.maxBudget.maxSteps`. A value of `unlimited` in `autoApprove.maxBudget` skips the check of that value. A plan with an `unlimited` limit needs it to be approved automatically.

- A user can have at most `maxChainsPerUser` delegations in progress (default `2`).
- When Temporal has closed the delegation workflow while the status query still said queued, running, or waiting for approval, and the workflow did not finalize a result, the chat reports the run as failed. The reason (`endReason`) is `workflow_ended_without_result`, or `workflow_closed_without_result` when the query itself said completed and the result was not finalized. The report still lists each step, so one step can be completed while the run is failed. A step may already have finished work outside this repository, and the chat can still report the run as failed. When the workspace was unavailable at a step, the report says `workspace worktree was unavailable at step ...`.

The keys on this page:

| Key                                                       | Default                                   | Description                                                                                 |
| --------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------- |
| `aiChat.delegation.enabled`                               | `false`                                   | Master switch. Offline authorization and the Temporal module are also required              |
| `aiChat.delegation.offlineAuth.enabled`                   | `false`                                   | Must be true, or delegation stays inactive                                                  |
| `aiChat.delegation.offlineAuth.encryptionKey`             | None                                      | 32-byte key, equal to the code agent's `TOKEN_EXCHANGE_KEY`                                 |
| `aiChat.delegation.offlineAuth.revokeOpaqueTokens`        | `false`                                   | Also revoke a token with no readable `typ`                                                  |
| `aiChat.delegation.offlineAuth.requireOfflineToken`       | `false`                                   | Refuse a sign-in without a confirmed offline token                                          |
| `aiChat.delegation.grant.secret`                          | No grant is sent                          | Equal to the code agent's `ASYNC_TASK_GRANT_SECRET`. Required when the `grant` block is set |
| `aiChat.delegation.grant.audience`                        | `code-agent-worker`                       | Audience written into the grant                                                             |
| `aiChat.delegation.grant.action`                          | `temporal:start-workflow`                 | Action written into the grant                                                               |
| `aiChat.delegation.grant.ttlSeconds`                      | `300`                                     | Grant lifetime in seconds                                                                   |
| `aiChat.delegation.temporal.address`                      | `localhost:7233`                          | Temporal frontend                                                                           |
| `aiChat.delegation.temporal.namespace`                    | `default`                                 | Temporal namespace                                                                          |
| `aiChat.delegation.temporal.taskQueue`                    | `code-agent`                              | Queue of the code agent                                                                     |
| `aiChat.delegation.temporal.workflowType`                 | `delegationWorkflow`                      | Workflow type of the code agent                                                             |
| `aiChat.delegation.temporal.tls`                          | `false`                                   | Whether the Temporal gRPC connection uses TLS                                               |
| `aiChat.delegation.maxChainsPerUser`                      | `2`                                       | Delegations in progress for one user                                                        |
| `aiChat.delegation.maxStepsPerChain`                      | `10`                                      | Steps in one chain, or `unlimited`                                                          |
| `aiChat.delegation.draftTimeoutSeconds`                   | `20`                                      | Seconds for one plan-draft model call                                                       |
| `aiChat.delegation.defaults.approvalTimeoutSeconds`       | `86400`                                   | Seconds a step waits for approval                                                           |
| `aiChat.delegation.upperBound.budget.maxTotalTokens`      | `500000`                                  | Token cap for one chain. The code agent has its own cap                                     |
| `aiChat.delegation.upperBound.budget.maxToolCalls`        | `40`                                      | Tool-call cap for one chain. The code agent has its own cap                                 |
| `aiChat.delegation.upperBound.budget.maxWallClockSeconds` | `7200`                                    | Active wall-clock seconds for one chain. The code agent has its own cap                     |
| `actionScopeGateway.enabled`                              | `true` when the gateway is installed      | Whether delegated-token scopes are checked                                                  |
| `actionScopeGateway.enforceDelegatedScope`                | `false`                                   | When true, a delegated token with no scope gets HTTP 403                                    |
| `auth.providers.keycloak-bearer.jwksUri`                  | `${issuer}/protocol/openid-connect/certs` | JWKS URL                                                                                    |

For the full rules, see [Delegated runs](../reference/configuration.md#delegated-runs-aichatdelegation-off-by-default), [Keycloak bearer provider](../reference/configuration.md#keycloak-bearer-provider-authproviderskeycloak-bearer), and [Action scope gateway](../reference/configuration.md#action-scope-gateway-actionscopegateway).

## Troubleshooting

| Problem                                                                                 | Cause and fix                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The log says `delegation will remain inactive` and mentions offlineAuth                 | `offlineAuth.enabled` is not true. Set it to true, and set the endpoints, the client, and `encryptionKey`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| The log says `delegation will remain inactive` and mentions DCR/CIMD                    | Set `auth.omitIdentityTokenOwnershipClaim: false`, or turn off `auth.experimentalDynamicClientRegistration.enabled`, `auth.clientIdMetadataDocuments.enabled`, and `auth.experimentalClientIdMetadataDocuments.enabled`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| The log says `delegation will remain inactive` and mentions no DelegationWorkflowClient | Register the temporal-delegation module                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Startup fails with `grant.secret must be a non-empty string` or `at least 32 bytes`     | The `grant` block is present, but the secret is empty or too short. Set the same value as `ASYNC_TASK_GRANT_SECRET`, at least 32 bytes. Omitting the whole `grant` block lets the backend start and sends no grant, so the orchestrator cannot verify the owner                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Startup fails because `encryptionKey` must be 32 bytes                                  | The key is not 32-byte base64. Use the same value as `TOKEN_EXCHANGE_KEY`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| The code agent rejects the start                                                        | Compare the table above. A missing grant, a different queue, a different workflow type, or a different audience or action will not match                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| The confirmation card does not show the repository or the specification                 | That step has no such field. When `repo`, `baseBranch`, or workflow `input.spec` is set, the card shows it. Over 200 characters, it is under **Show full text**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| A child workflow is waiting for approval and the panel does not show it                 | The child does not set the search attribute `ApprovalPending` to `true`, it is not one of the first five pending children, or it could not be described                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| You want to sign in again during a delegated run                                        | A delegated run has no such path. The token is obtained once, at confirmation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| A drafted organizational document did not become a pull request                         | Delegation does not consume `codeAgentSpec`. A pull request comes from an agent step with `publishPr`, or from a workflow step whose workflow opens one                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| A step completed and the run is reported failed                                         | The parent workflow closed without a finalized result. The report still lists each step. See the result above                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| The log says draftTimeoutSeconds is not less than toolTimeoutSeconds                    | The draft timeout is not below the tool timeout. Lower `draftTimeoutSeconds` or raise `toolTimeoutSeconds`. Delegation can still be active                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| The model said there is a confirmation card, but none appeared                          | Expand the collapsed tool group and inspect the `propose_delegation` row (or read the pinned notice below the reply). `Failed` means plan drafting failed — check the backend `warn` log (`Delegation plan drafting failed`) for timeout, invalid plan JSON, empty steps, or invalid workflow input; if drafting timed out, raise `aiChat.delegation.draftTimeoutSeconds` and keep `aiChat.toolTimeoutSeconds` strictly larger (and the model's `timeoutSeconds` at least as large). `More info needed` (`mode: "information_missing"`) means the drafter needs more details (for example repository or branch) before creating a plan. `awaiting_confirm` with no card means loading `/delegations/drafts` or `/input-config` failed — use the **Retry** button in the delegation area or check the network tab |

---

Previous: [18 — Remember Users and Repositories](18-remember-users.md) | Next: [20 — Manage Many Tools and Bind Tools to Skills](20-manage-many-tools.md) | Back to [User Guide](README.md)
