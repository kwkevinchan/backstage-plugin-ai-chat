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

import type { Principal } from '../../domain';

/**
 * The entity a candidate was found through. Present when the subject is an
 * owner of some other catalog entity. Not stored on the share.
 */
export type ShareRecipientVia = {
  entityRef: string;
  title: string;
  kind: string;
};

/** One user or group the caller may share with. */
export type ShareRecipientCandidate = {
  /** `user:` or `group:`, lower case, the form a share stores. */
  subjectRef: string;
  title: string;
  /** Kind of the subject, as the catalog returned it. */
  kind: string;
  via?: ShareRecipientVia;
};

/** One page of share recipients. `truncated` means the catalog has more matches. */
export type ShareRecipientPage = {
  items: ShareRecipientCandidate[];
  truncated: boolean;
};

/**
 * Finds and checks share recipients in the catalog, with the caller's
 * credentials. Throws when the catalog cannot be reached. A required
 * dependency of creating a named share: there is no path that skips it.
 */
export interface ShareRecipients {
  /**
   * Candidates for `query` (already trimmed; empty lists the first page).
   * The caller themself is left out.
   */
  search(input: {
    principal: Principal;
    query: string;
  }): Promise<ShareRecipientPage>;

  /**
   * Whether a new named share may use this subject. `subjectRef` is already
   * normalized. `viaRef` is the raw entity ref from the request, when the
   * caller found the subject through another entity. The check is not stored.
   */
  allows(input: {
    principal: Principal;
    subjectRef: string;
    viaRef?: string;
  }): Promise<boolean>;
}
