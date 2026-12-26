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

/**
 * A short message with the URL query, userinfo, `Bearer` and `Basic`
 * credentials and `Authorization` headers removed. `ws://` and `wss://`
 * URLs are dropped whole.
 */
export function safeMcpError(error: unknown): string {
  const raw = error instanceof Error ? error.message : 'unknown error';
  return raw
    .replace(/https?:\/\/[^\s]+/gi, match => {
      try {
        const url = new URL(match);
        return `${url.protocol}//${url.host}${url.pathname}`;
      } catch {
        return 'url';
      }
    })
    .replace(/wss?:\/\/[^\s]+/gi, 'url')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/Basic\s+[A-Za-z0-9+/=_-]{8,}/g, 'Basic [redacted]')
    .replace(/Authorization\s*[:=]\s*[^\r\n]*/gi, 'Authorization: [redacted]')
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 300);
}
