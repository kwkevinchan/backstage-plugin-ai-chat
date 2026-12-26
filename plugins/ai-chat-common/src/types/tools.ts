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

/** A toolset the user can switch on or off in a session. @public */
export interface ChatToolset {
  id: string;
  title?: string;
  /** Whether a new session has it switched on. */
  default: boolean;
  /** Whether its tools send data out of the organization. */
  egress: boolean;
}

/** A tool that a session offers to the model, as the screen shows a call. @public */
export interface ChatTool {
  /** The id of the action in the actions registry; the name of a call. */
  id: string;
  title?: string;
  /** What the tool does. */
  description: string;
  /** One-line summary of what the tool does, when available from a trusted source. */
  summary?: string;
  /** Whether the tool only reads. Any other tool asks for approval. */
  readOnly: boolean;
  /** Whether the tool is loaded on demand from the tool directory rather than sent upfront. */
  onDemand?: boolean;
}

/** The answer of `GET /sessions/:id/tools`. @public */
export interface ChatToolList {
  items: ChatTool[];
  /** True when the session's agent delegates execution to an external runtime. */
  externalRuntime?: boolean;
}

/** The answer of `GET /toolsets`. @public */
export interface ChatToolsetList {
  items: ChatToolset[];
}
