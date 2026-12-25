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

/** A plugin of the portal. @public */
export type PortalPlugin = {
  id: string;
  title?: string;
};

/** A page or an entity tab of the portal. @public */
export type PortalPage = {
  title: string;
  /** A path inside the portal; a segment like `:name` is a parameter. */
  path: string;
  /** The id of the plugin of the page, when the app knows it. */
  plugin?: string;
};

/**
 * What the portal has, as the `describe_portal` tool gives it to the model.
 * The client sends it with a message; the backend does not store it.
 *
 * @public
 */
export type PortalSummary = {
  title?: string;
  plugins?: PortalPlugin[];
  pages: PortalPage[];
  entityTabs?: PortalPage[];
  /** Entries were left out to keep the size under the limit. */
  truncated?: boolean;
};

/** The most plugins of a `PortalSummary`. @public */
export const MAX_PORTAL_PLUGINS = 100;

/** The most pages of a `PortalSummary`. @public */
export const MAX_PORTAL_PAGES = 100;

/** The most entity tabs of a `PortalSummary`. @public */
export const MAX_PORTAL_ENTITY_TABS = 50;

/** The most characters of an id or a title of a `PortalSummary`. @public */
export const MAX_PORTAL_NAME_LENGTH = 100;

/** The most characters of a path of a `PortalSummary`. @public */
export const MAX_PORTAL_PATH_LENGTH = 200;

/** The most bytes of a `PortalSummary` written as JSON. @public */
export const MAX_PORTAL_BYTES = 8 * 1024;
