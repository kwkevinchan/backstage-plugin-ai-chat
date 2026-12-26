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

import type { StartAsyncTaskRequest } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { JsonObject } from '@backstage/types';
import { z } from 'zod';
import { requestContract } from './fields';

const sourceId = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);

const jsonObject = z.custom<JsonObject>(
  value => typeof value === 'object' && value !== null && !Array.isArray(value),
  'must be an object',
);

export const startAsyncTaskBody = requestContract<StartAsyncTaskRequest>()(
  z.object({
    sourceId,
    input: jsonObject,
  }),
);
