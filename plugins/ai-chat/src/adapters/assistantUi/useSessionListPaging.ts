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

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * The paging of the session list: the thread list adapter reads one page, and
 * as many more as the user asked for with "Load more". `resetKey` is what the
 * list is a list of (the search text, the archived flag): when it changes the
 * list starts from the first page again.
 *
 * Give `getPageCount` and `onListed` to `createThreadListAdapter`. `loadMore`
 * takes the function that reads the list again.
 */
export function useSessionListPaging(resetKey: string): {
  getPageCount(): number;
  onListed(info: { hasMore: boolean }): void;
  hasMore: boolean;
  loadMore(reload: (() => void) | undefined): void;
} {
  const pagesRef = useRef(1);
  const keyRef = useRef(resetKey);
  if (keyRef.current !== resetKey) {
    keyRef.current = resetKey;
    pagesRef.current = 1;
  }
  const [hasMore, setHasMore] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const getPageCount = useCallback(() => pagesRef.current, []);
  const onListed = useCallback((info: { hasMore: boolean }) => {
    if (mounted.current) setHasMore(info.hasMore);
  }, []);
  const loadMore = useCallback((reload: (() => void) | undefined) => {
    pagesRef.current += 1;
    reload?.();
  }, []);
  return { getPageCount, onListed, hasMore, loadMore };
}
