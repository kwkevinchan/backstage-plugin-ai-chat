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
  /** Frontend configuration of the unofficial AI chat plugin. */
  aiChat?: {
    input?: {
      references?: {
        /**
         * Entity kinds shown by default in the Catalog entity reference picker
         * (`Core` preset). Defaults to `['System', 'Component', 'Resource',
         * 'API', 'Template', 'TemporalWorkflow']`, excluding `User`, `Group`,
         * and `Location`.
         * @visibility frontend
         */
        defaultKinds?: string[];
      };
    };
    /**
     * Master switch of token exchange for async task dispatch. Off by
     * default. The frontend reads this to decide whether to fetch an
     * identity-provider token, so it is declared here as well as in the
     * backend package: the app does not depend on the backend package.
     */
    tokenExchange?: {
      /**
       * Master switch. Off by default.
       * @visibility frontend
       */
      enabled?: boolean;
    };
  };
}
