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
  DESCRIBE_PORTAL_TOOL_ID,
  LOAD_SKILL_TOOL_ID,
  LOAD_TOOLS_TOOL_ID,
  READ_CURRENT_PAGE_TOOL_ID,
  UPDATE_PLAN_TOOL_ID,
  decidePolicy,
  type PageContext,
  type PolicySettings,
  type ToolGateway,
} from '@kwkevinchan/ai-chat-harness';
import {
  isEntityRef,
  matchPageContextRoute,
  resolvePageContextRoutes,
  type ChatPageContextRoute,
  type MatchedPageContextRoute,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { DEFAULT_AGENT_RUNTIME } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  AgentNotFound,
  DEFAULT_PAGE_SNAPSHOT_SETTINGS,
  sanitizePageContext,
  type PageSnapshotSettings,
  type Principal,
  type Session,
} from '../domain';
import type { AgentCatalog, Logger } from './ports';

/** Settings parsed from `aiChat.pageContext`. */
export interface PageContextSettings {
  readonly routes: readonly ChatPageContextRoute[];
}

export const DEFAULT_PAGE_CONTEXT_SETTINGS: PageContextSettings = {
  routes: [],
};

export interface ResolvePageContextDeps {
  pageSnapshot?: PageSnapshotSettings;
  pageContext?: PageContextSettings;
  tools?: Pick<ToolGateway, 'list'>;
  agents?: Pick<AgentCatalog, 'agent' | 'policy'>;
  logger?: Logger;
}

/**
 * Resolves and sanitizes client-supplied `PageContext` before writing a
 * message to the log (T1 decision):
 * 1. Matches `page.path` against `aiChat.pageContext.routes` merged with the
 *    built-in Catalog and TechDocs rules, whitelisting `queryParams`.
 * 2. Applies precedence: plugin hook (`label` / `actions` / `data` / `params`
 *    / `entityRef`) > `aiChat.pageContext.routes` > built-in rules. When a
 *    route matches and no hook override (`label`, `actions`, `data`) is
 *    present, strict `route.queryParams` whitelisting is enforced on `params`.
 * 3. Intersects candidate `actions` (from the hook when present, otherwise
 *    from the matched route) against the tools currently offered to this
 *    session (respecting permissions, enabled toolsets, agent toolsets, and
 *    `policy !== 'deny'`).
 * 4. When at least one action is offered (or structured `data` is present),
 *    emits a lightweight page card and strips the full DOM `snapshot` while
 *    preserving visible `alerts` and `dialogs`.
 * 5. Otherwise falls back to the sanitized DOM `snapshot` (or basic page info
 *    + visible `alerts`/`dialogs` when no snapshot was uploaded).
 */
export async function resolvePageContextForMessage(
  deps: ResolvePageContextDeps,
  input: {
    session: Session;
    principal: Principal;
    page?: PageContext;
  },
): Promise<PageContext | undefined> {
  if (!input.page) return undefined;

  const snapshotSettings = deps.pageSnapshot ?? DEFAULT_PAGE_SNAPSHOT_SETTINGS;
  const sanitized = sanitizePageContext(input.page, snapshotSettings);
  if (!sanitized) return undefined;

  if (!snapshotSettings.enabled) {
    return sanitized;
  }

  const effectiveRoutes = resolvePageContextRoutes(deps.pageContext?.routes);
  const matched = matchPageContextRoute(
    sanitized.path,
    effectiveRoutes,
    sanitized.params,
  );

  const entityRef =
    sanitized.entityRef ?? deriveEntityRefFromMatchedRoute(matched);

  // On matched routes without an explicit hook override (`label`, `actions`, or
  // `data`), `params` remains strictly subject to `route.queryParams`
  // whitelisting so unlisted query parameters are never forwarded to the model.
  const hasHookOverride =
    sanitized.label !== undefined ||
    (sanitized.actions !== undefined && sanitized.actions.length > 0) ||
    sanitized.data !== undefined;

  const candidateActions =
    sanitized.actions && sanitized.actions.length > 0
      ? sanitized.actions
      : matched?.route.actions ?? [];

  const allowedActions: string[] = [];
  if (candidateActions.length > 0 && deps.tools) {
    const offeredIds = await listOfferedToolIds(deps, input);
    const seen = new Set<string>();
    for (const actionId of candidateActions) {
      if (offeredIds.has(actionId) && !seen.has(actionId)) {
        seen.add(actionId);
        allowedActions.push(actionId);
      }
    }
  }

  const resolvedLabel = sanitized.label ?? matched?.label;

  let resolvedParams: Record<string, string> | undefined;
  if (matched) {
    if (hasHookOverride && sanitized.params) {
      resolvedParams = { ...matched.params, ...sanitized.params };
    } else if (Object.keys(matched.params).length > 0) {
      resolvedParams = matched.params;
    }
  } else if (sanitized.params) {
    resolvedParams = sanitized.params;
  }

  const hasWhitelistedQueryParams = Boolean(
    matched?.route.queryParams?.some(
      key =>
        sanitized.params !== undefined &&
        Object.prototype.hasOwnProperty.call(matched.params, key) &&
        Object.prototype.hasOwnProperty.call(sanitized.params, key),
    ),
  );

  const includeFallbackParams =
    resolvedParams !== undefined &&
    Object.keys(resolvedParams).length > 0 &&
    (!matched || hasHookOverride || hasWhitelistedQueryParams);

  const isLightweightCard =
    allowedActions.length > 0 || sanitized.data !== undefined;

  const assembled: PageContext = isLightweightCard
    ? {
        path: sanitized.path,
        ...(entityRef !== undefined && { entityRef }),
        ...(sanitized.title !== undefined && { title: sanitized.title }),
        ...(resolvedLabel !== undefined && { label: resolvedLabel }),
        ...(resolvedParams !== undefined &&
          Object.keys(resolvedParams).length > 0 && {
            params: resolvedParams,
          }),
        ...(allowedActions.length > 0 && { actions: allowedActions }),
        ...(sanitized.alerts !== undefined && { alerts: sanitized.alerts }),
        ...(sanitized.dialogs !== undefined && { dialogs: sanitized.dialogs }),
        ...(sanitized.data !== undefined && { data: sanitized.data }),
      }
    : {
        path: sanitized.path,
        ...(entityRef !== undefined && { entityRef }),
        ...(sanitized.title !== undefined && { title: sanitized.title }),
        ...(resolvedLabel !== undefined && { label: resolvedLabel }),
        ...(includeFallbackParams && { params: resolvedParams }),
        ...(sanitized.snapshot !== undefined && {
          snapshot: sanitized.snapshot,
        }),
        ...(!sanitized.snapshot &&
          sanitized.alerts !== undefined && { alerts: sanitized.alerts }),
        ...(!sanitized.snapshot &&
          sanitized.dialogs !== undefined && { dialogs: sanitized.dialogs }),
      };

  // Final pass guarantees merged hook/route label/params also undergo redaction and limits.
  return sanitizePageContext(assembled, snapshotSettings);
}

const ENTITY_ROUTE_ROOTS: ReadonlySet<string> = new Set(['catalog', 'docs']);

function deriveEntityRefFromMatchedRoute(
  matched?: MatchedPageContextRoute,
): string | undefined {
  if (!matched) return undefined;
  const segments = matched.route.path.split('/').filter(s => s.length > 0);
  if (
    segments.length < 4 ||
    !ENTITY_ROUTE_ROOTS.has(segments[0]) ||
    segments[1] !== ':namespace' ||
    segments[2] !== ':kind' ||
    segments[3] !== ':name'
  ) {
    return undefined;
  }
  const { namespace, kind, name } = matched.params;
  if (!namespace || !kind || !name) return undefined;
  const candidate = `${kind.toLowerCase()}:${namespace.toLowerCase()}/${name}`;
  return isEntityRef(candidate) ? candidate : undefined;
}

async function listOfferedToolIds(
  deps: ResolvePageContextDeps,
  input: { session: Session; principal: Principal },
): Promise<ReadonlySet<string>> {
  if (!deps.tools) return new Set();
  try {
    if (deps.agents) {
      let agent;
      try {
        agent = await deps.agents.agent(input.session.agentId);
      } catch (error) {
        if (!(error instanceof AgentNotFound)) throw error;
      }
      if (agent?.runtime && agent.runtime !== DEFAULT_AGENT_RUNTIME) {
        return new Set();
      }
    }
    const policy: PolicySettings = deps.agents
      ? await deps.agents.policy()
      : {};
    const listed = await deps.tools.list({
      sessionId: input.session.id,
      runId: '',
      principal: input.principal,
    });
    const offered = new Set<string>();
    for (const tool of listed) {
      if (
        tool.id === DESCRIBE_PORTAL_TOOL_ID ||
        tool.id === LOAD_SKILL_TOOL_ID ||
        tool.id === LOAD_TOOLS_TOOL_ID ||
        tool.id === READ_CURRENT_PAGE_TOOL_ID ||
        tool.id === UPDATE_PLAN_TOOL_ID
      ) {
        continue;
      }
      if (decidePolicy(tool, policy) !== 'deny') {
        offered.add(tool.id);
      }
    }
    return offered;
  } catch (error) {
    deps.logger?.warn('Could not resolve offered tools for page context', {
      sessionId: input.session.id,
      error: error instanceof Error ? error.message : String(error),
    });
    return new Set();
  }
}
