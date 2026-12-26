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

import { useEffect, useRef } from 'react';
import type { SessionSignalActivity } from '@kwkevinchan/backstage-plugin-ai-chat-common';

/** Tells the host of a conversation what its runs do, and `idle` when it closes. */
export function useReportActivity(options: {
  /** A call waits for the decision of the user. */
  waitingApproval: boolean;
  inRun: boolean;
  /** The conversation has an answer and no error. */
  replied: boolean;
  onActivityChange?(activity: SessionSignalActivity): void;
}) {
  const { waitingApproval, inRun, replied, onActivityChange } = options;
  const onActivityChangeRef = useRef(onActivityChange);
  onActivityChangeRef.current = onActivityChange;
  const wasActiveRef = useRef(false);

  useEffect(() => {
    if (waitingApproval) {
      wasActiveRef.current = true;
      onActivityChangeRef.current?.('waiting_approval');
      return;
    }
    if (inRun) {
      wasActiveRef.current = true;
      onActivityChangeRef.current?.('running');
      return;
    }
    if (wasActiveRef.current) {
      wasActiveRef.current = false;
      onActivityChangeRef.current?.(replied ? 'replied' : 'idle');
      return;
    }
    onActivityChangeRef.current?.('idle');
  }, [inRun, replied, waitingApproval]);

  useEffect(() => {
    return () => {
      onActivityChangeRef.current?.('idle');
    };
  }, []);
}
