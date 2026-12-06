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

import { createHmac } from 'node:crypto';
import type { JsonValue } from '@kwkevinchan/ai-chat-harness';

/**
 * Used when `aiChat.mcp.boundarySecret` is not set. The nonce also includes
 * the call id, which is not sent to the MCP server. Set a secret so a caller
 * that learns both ids still cannot forge the marker.
 */
export const DEFAULT_BOUNDARY_KEY = 'ai-chat-mcp-untrusted-boundary';

/** A configured secret, or the fallback when none is set. */
export function boundaryKeyOf(secret: string | undefined): string {
  return secret && secret.length > 0 ? secret : DEFAULT_BOUNDARY_KEY;
}

/**
 * 32 hex characters. The same session and call always produce the same nonce,
 * so a later model call sees the same bytes.
 */
export function boundaryNonce(
  key: string,
  sessionId: string,
  callId: string,
): string {
  return createHmac('sha256', key)
    .update(`${sessionId}\n${callId}`)
    .digest('hex')
    .slice(0, 32);
}

export function openMarker(nonce: string): string {
  return `<<<untrusted:${nonce}>>>`;
}

export function closeMarker(nonce: string): string {
  return `<<</untrusted:${nonce}>>>`;
}

const MARKER = /<<<\/?untrusted:[^>\r\n]{1,200}>>>/g;

/**
 * Breaks marker-shaped text inside the content so it cannot close the
 * boundary. The replacement cannot itself match `MARKER`.
 */
export function neutralizeUntrustedMarkers(text: string): string {
  return text.replace(MARKER, match => match.replace(/</g, '< '));
}

/**
 * The output the model sees, after redaction and truncation. Markers are
 * added around the whole value, so a cut never lands inside a marker.
 */
export function wrapUntrustedOutput(output: JsonValue, nonce: string): string {
  const body =
    typeof output === 'string' ? output : JSON.stringify(output) ?? 'null';
  return `${openMarker(nonce)}\n${neutralizeUntrustedMarkers(
    body,
  )}\n${closeMarker(nonce)}`;
}
