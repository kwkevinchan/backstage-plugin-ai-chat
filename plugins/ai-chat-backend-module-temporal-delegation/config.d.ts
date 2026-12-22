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
  aiChat?: {
    delegation?: {
      /**
       * Temporal connection settings used by the optional
       * `@kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation`
       * module to start, query, and send Updates to delegation workflows.
       */
      temporal?: {
        /** Temporal frontend gRPC address (default `'localhost:7233'`). */
        address?: string;
        /** Temporal namespace (default `'default'`). */
        namespace?: string;
        /** Task queue where the delegation workflow worker listens (default `'code-agent'`). */
        taskQueue?: string;
        /** Workflow type name to start (default `'delegationWorkflow'`). */
        workflowType?: string;
        /** Enable TLS on the Temporal gRPC connection (default `false`). */
        tls?: boolean;
        /**
         * Optional bearer token / API key for Temporal authentication.
         * @visibility secret
         */
        apiKey?: string;
      };
    };
  };
}
