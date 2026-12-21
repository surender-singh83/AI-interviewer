'use client';

import type { RecordSessionEventRequest } from '@aiinterviewer/shared';
import { useEffect } from 'react';

import { createVisibilityTracker } from '@/lib/interview/telemetry';

/**
 * F09-S13 — reports the interview tab being hidden / shown while this tab holds a running
 * interview. `report` is best effort (it never throws). Pastes are reported by the answer box.
 */
export function useInterviewTelemetry(
  active: boolean,
  report: (event: RecordSessionEventRequest) => void,
) {
  useEffect(() => {
    if (!active) return;
    const tracker = createVisibilityTracker();
    const onChange = () => {
      const event =
        document.visibilityState === 'hidden'
          ? tracker.hidden(Date.now())
          : tracker.visible(Date.now());
      if (event) report(event);
    };
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, [active, report]);
}
