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

import { Component, type ErrorInfo, type ReactNode } from 'react';
import type { ToolCallMessagePartProps } from '@assistant-ui/react';
import type {
  AiChatToolResult,
  AiChatToolResultsApi,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import { toolErrorText } from '../domain/backendText';
import { EXCALIDRAW_ACTION_IDS } from '../domain/excalidrawSpec';
import { isBuiltInTool, resultStatusOf } from '../domain/toolResults';
import type { ToolStatus } from '../domain/toolView';
import { aiChatTranslationRef } from '../translation';
import { A2AAuthRequiredToolResult } from './A2AAuthRequiredToolResult';
import { BinaryArtifactToolResult } from './BinaryArtifactToolResult';
import { ExcalidrawToolResult } from './ExcalidrawToolResult';
import { cx } from './styles';

/** Built-in visual tool result registrations shipped with the chat plugin. */
export const BUILT_IN_TOOL_RESULT_ENTRIES: readonly AiChatToolResult[] = [
  ...EXCALIDRAW_ACTION_IDS.map(actionId => ({
    actionId,
    component: ExcalidrawToolResult,
    pinResultOutsideSteps: true,
  })),
  {
    actionId: 'a2a:auth-required',
    component: A2AAuthRequiredToolResult,
    pinResultOutsideSteps: true,
  },
  {
    actionId: 'a2a:artifact',
    component: BinaryArtifactToolResult,
    pinResultOutsideSteps: true,
  },
];

const BUILT_IN_TOOL_RESULTS: Readonly<Record<string, AiChatToolResult>> =
  Object.fromEntries(
    BUILT_IN_TOOL_RESULT_ENTRIES.map(entry => [entry.actionId, entry]),
  );

/**
 * Resolves the effective tool result registration for an action, preserving
 * backward compatibility with `AiChatToolResultsApi` implementations that only
 * provide `getComponent()`.
 */
export function resolveToolResult(
  actionId: string,
  toolResults?: AiChatToolResultsApi,
): AiChatToolResult | undefined {
  if (isBuiltInTool(actionId)) return undefined;
  const registered = toolResults?.getResult?.(actionId);
  if (registered) return registered;
  const component = toolResults?.getComponent(actionId);
  if (component) return { actionId, component };
  const exact = BUILT_IN_TOOL_RESULTS[actionId];
  if (exact) return exact;
  if (actionId.endsWith(':auth-required')) {
    return BUILT_IN_TOOL_RESULTS['a2a:auth-required'];
  }
  if (actionId.endsWith(':artifact')) {
    return BUILT_IN_TOOL_RESULTS['a2a:artifact'];
  }
  return undefined;
}

/** Whether the action's result component should stay visible outside collapsed work steps. */
export function isPinnedToolResult(
  actionId: string,
  toolResults?: AiChatToolResultsApi,
): boolean {
  return (
    resolveToolResult(actionId, toolResults)?.pinResultOutsideSteps === true
  );
}

/**
 * Shows nothing when the result component of a plugin throws while it
 * renders: the row or the card of the call above it is the default view, and
 * the rest of the conversation stays.
 */
class ToolResultBoundary extends Component<
  { actionId: string; children: ReactNode },
  { failed: boolean }
> {
  static getDerivedStateFromError() {
    return { failed: true };
  }

  state = { failed: false };

  componentDidCatch(error: unknown, info: ErrorInfo) {
    // eslint-disable-next-line no-console
    console.warn(
      `ai-chat: the result component for ${this.props.actionId} failed; the default view is shown.`,
      error,
      info.componentStack,
    );
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * The result component that a plugin registered for the action of this call,
 * under the row or the card of the call. Nothing for a tool of the core, an
 * action without a component, a call that waits for a decision and a call
 * that did not run.
 */
export function ToolResult({
  call,
  status: callStatus,
  title,
  toolResults,
  readOnly,
}: {
  call: Pick<
    ToolCallMessagePartProps,
    'toolName' | 'args' | 'result' | 'artifact'
  >;
  /** The status of the call, as its row or card shows it. */
  status: ToolStatus;
  title: string;
  toolResults?: AiChatToolResultsApi;
  /** The screen cannot change anything: an expired or a shared session. */
  readOnly?: boolean;
}) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const actionId = call.toolName;
  const resolved = resolveToolResult(actionId, toolResults);
  const Result = resolved?.component;
  const status = resultStatusOf(callStatus);
  if (!Result || !status) return null;
  return (
    // A new status is a new try for a component that failed before.
    <ToolResultBoundary key={status} actionId={actionId}>
      <div
        className={cx('chat-tool-result')}
        role="group"
        aria-label={`Result: ${title}`}
      >
        <Result
          actionId={actionId}
          input={call.args}
          status={status}
          readOnly={readOnly}
          output={status === 'complete' ? call.result : undefined}
          errorText={
            status === 'failed' || status === 'unknown'
              ? toolErrorText(t, call)
              : undefined
          }
        />
      </div>
    </ToolResultBoundary>
  );
}
