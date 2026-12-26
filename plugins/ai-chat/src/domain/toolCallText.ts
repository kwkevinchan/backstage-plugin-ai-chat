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

import type { ChatTool } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { DecisionInfo } from './sessionState';
import {
  deniedReasonText,
  isSystemDeniedReason,
  titleOfTool,
  type ToolCallState,
  type ToolStatus,
} from './toolView';

type NamedToolCall = ToolCallState & { readonly toolName: string };

// Format characters (zero width, direction marks), control characters, the
// line and paragraph separators and the Hangul filler characters look like
// nothing or like a space; a person who reads the card must see them.
const INVISIBLE = /[\p{Cf}\p{Cc}\u2028\u2029\u115F\u1160\u3164\uFFA0]/u;
const INVISIBLE_ALL = /[\p{Cf}\p{Cc}\u2028\u2029\u115F\u1160\u3164\uFFA0]/gu;

function escapeInvisible(text: string): string {
  return text.replace(INVISIBLE_ALL, char => {
    if (char === '\n') return char;
    const code = char.codePointAt(0)!;
    return code > 0xffff
      ? `\\u{${code.toString(16).toUpperCase()}}`
      : `\\u${code.toString(16).toUpperCase().padStart(4, '0')}`;
  });
}

/** JSON text for the card, with invisible characters written as \uXXXX. */
export function formatJson(value: unknown): string {
  return escapeInvisible(JSON.stringify(value, null, 2) ?? 'null');
}

/** Whether a key or a string in `value` has an invisible character. */
export function hasInvisibleCharacters(value: unknown): boolean {
  if (typeof value === 'string')
    return INVISIBLE.test(value.replace(/\n/g, ''));
  if (Array.isArray(value)) return value.some(hasInvisibleCharacters);
  if (value && typeof value === 'object') {
    return Object.entries(value).some(
      ([key, item]) =>
        hasInvisibleCharacters(key) || hasInvisibleCharacters(item),
    );
  }
  return false;
}

// The backend replaces an output over its limit with the first part of its
// JSON and the full length; the stream does not carry the `truncated` flag of
// the item, so the shape tells.
export function isCutOutput(
  output: unknown,
): output is { text: string; originalLength: number } {
  if (typeof output !== 'object' || output === null || Array.isArray(output)) {
    return false;
  }
  const { text, originalLength } = output as {
    text?: unknown;
    originalLength?: unknown;
  };
  return (
    Object.keys(output).length === 2 &&
    typeof text === 'string' &&
    typeof originalLength === 'number'
  );
}

/** The title of a `load_tools` call: what it loaded or listed. */
function loadToolsTitle(
  call: NamedToolCall,
  tools?: Record<string, ChatTool>,
  fallbackTitle?: string,
): string {
  if (
    call.isError ||
    !call.result ||
    typeof call.result !== 'object' ||
    Array.isArray(call.result)
  ) {
    return fallbackTitle ?? titleOfTool(call.toolName);
  }
  const out = call.result as Record<string, unknown>;
  const activated = Array.isArray(out.activated)
    ? out.activated.filter((x): x is string => typeof x === 'string')
    : [];
  const toolsMeta = Array.isArray(out.tools)
    ? (out.tools as Array<{ id?: unknown; title?: unknown }>)
    : [];
  const metaTitleById = new Map<string, string>();
  for (const entry of toolsMeta) {
    if (
      entry &&
      typeof entry.id === 'string' &&
      typeof entry.title === 'string' &&
      entry.title.trim().length > 0
    ) {
      metaTitleById.set(entry.id, entry.title.trim());
    }
  }
  if (activated.length > 0) {
    const names = activated.map(
      id => metaTitleById.get(id) ?? tools?.[id]?.title ?? titleOfTool(id),
    );
    const shown =
      names.length <= 4
        ? names.join(', ')
        : `${names.slice(0, 3).join(', ')}, +${names.length - 3} more`;
    return `Loaded ${activated.length} ${
      activated.length === 1 ? 'tool' : 'tools'
    }: ${shown}`;
  }
  if (
    out.listed &&
    typeof out.listed === 'object' &&
    !Array.isArray(out.listed)
  ) {
    const sources = Object.keys(out.listed as Record<string, unknown>);
    if (sources.length > 0) {
      return `Listed tools of ${sources.join(', ')}`;
    }
  }
  if (Array.isArray(out.sources) && out.sources.length > 0) {
    return 'Listed available tool sources';
  }
  if (Array.isArray(out.matches)) {
    const count = out.matches.length;
    return `Searched tools (${count} ${count === 1 ? 'match' : 'matches'})`;
  }
  return fallbackTitle ?? titleOfTool(call.toolName);
}

/** The title of a call in its row. */
export function titleOfCall(
  call: NamedToolCall,
  tools?: Record<string, ChatTool>,
): string {
  const tool = tools?.[call.toolName];
  return call.toolName === 'load_tools'
    ? loadToolsTitle(call, tools, tool?.title)
    : tool?.title ?? titleOfTool(call.toolName);
}

/** How many tools a `load_skill` call made available. */
export function loadSkillActivatedCount(call: NamedToolCall): number {
  if (
    call.toolName !== 'load_skill' ||
    call.isError ||
    !call.result ||
    typeof call.result !== 'object' ||
    Array.isArray(call.result)
  ) {
    return 0;
  }
  const activatedTools = (call.result as Record<string, unknown>)
    .activatedTools;
  return Array.isArray(activatedTools) ? activatedTools.length : 0;
}

const EXPLANATION: Partial<Record<ToolStatus, string>> = {
  unknown: 'The call may have run, but its result was not stored.',
  not_run: 'The run ended before the call ran.',
};

/** Who decided the call, and why it did not run or has no result. */
export function decisionText(
  call: ToolCallState,
  status: ToolStatus,
  info?: DecisionInfo,
): string | undefined {
  if (status === 'waiting') return undefined;
  const approved = call.approval?.approved;
  const reason = call.approval?.reason;
  const auto = info?.by.startsWith('auto:') === true;
  if (status === 'blocked' && isSystemDeniedReason(reason)) {
    const why = deniedReasonText(reason);
    if (approved) {
      if (auto) return `Auto-approved, but blocked: ${why}.`;
      return info
        ? `Allowed by ${info.by} at ${new Date(
            info.at,
          ).toLocaleString()}, but blocked: ${why}.`
        : `Allowed, but blocked: ${why}.`;
    }
    return `Blocked: ${why}.`;
  }
  let decision: string | undefined;
  if (approved !== undefined) {
    if (approved && auto) {
      decision = 'Auto-approved.';
    } else {
      const word = approved ? 'Allowed' : 'Denied';
      decision = info
        ? `${word} by ${info.by} at ${new Date(info.at).toLocaleString()}.`
        : `${word}.`;
    }
  }
  const explanation =
    status === 'not_run' && reason === 'approval_timeout'
      ? 'Approval expired before the call ran.'
      : EXPLANATION[status];
  return [decision, explanation].filter(Boolean).join(' ') || undefined;
}

/** Why the call asks, when the tool is known. */
export function whyAsks(toolId: string, tool?: ChatTool): string | undefined {
  if (toolId === 'read_current_page') {
    return 'Allow AI to read the content of the page you are currently viewing.';
  }
  if (!tool) return undefined;
  return tool.readOnly
    ? 'The policy of your administrator asks for your approval before this action runs.'
    : 'This action changes something. It runs only after you approve it.';
}

/** The reason that the model gave for reading the page. */
export function readCurrentPageReason(args: unknown): string | undefined {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return undefined;
  }
  const raw = (args as Record<string, unknown>).reason;
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
