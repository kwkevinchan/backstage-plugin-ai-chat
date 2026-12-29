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

import type { ReactNode } from 'react';
import { errorApiRef } from '@backstage/core-plugin-api';
import {
  appLanguageApiRef,
  translationApiRef,
  type AppLanguageApi,
} from '@backstage/frontend-plugin-api';
import { mockApis, TestApiProvider } from '@backstage/test-utils';
import { aiChatTranslationRef, type Translate } from '../translation';

const translation = mockApis.translation().getTranslation(aiChatTranslationRef);

/** The English texts, for a test of a function that takes `t`. */
export const t: Translate = (translation as { t: Translate }).t;

const englishOnly = {
  getLanguage: () => ({ language: 'en' }),
  language$: () => ({
    subscribe: () => ({ unsubscribe: () => undefined, closed: false }),
  }),
} as unknown as AppLanguageApi;

/** What a component needs to show its texts, in English. */
export function TranslationProvider(props: { children?: ReactNode }) {
  return (
    <TestApiProvider
      apis={[
        [translationApiRef, mockApis.translation()],
        [errorApiRef, { post: () => undefined }],
        [appLanguageApiRef, englishOnly],
      ]}
    >
      {props.children}
    </TestApiProvider>
  );
}
