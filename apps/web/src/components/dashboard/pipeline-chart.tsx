import { APPLICATION_STATUSES, type ApplicationStatus } from '@aiinterviewer/shared';

import { APPLICATION_STATUS_LABELS } from '@/lib/candidates/labels';

/**
 * Applications per pipeline stage: one series, so one hue (categorical slot 1, light #257de0 /
 * dark #338ced, validated on both card surfaces), no legend, and each bar labelled with its
 * value. Stages keep pipeline order (not sorted by size). Bars are thin with a 4px rounded end
 * away from the baseline, separated by gaps; the hover title repeats the value and the share.
 */
export function PipelineChart({ pipeline }: { pipeline: Record<ApplicationStatus, number> }) {
  const total = APPLICATION_STATUSES.reduce((n, s) => n + pipeline[s], 0);
  const max = Math.max(1, ...APPLICATION_STATUSES.map((s) => pipeline[s]));

  return (
    <figure aria-label="Candidates by pipeline stage" className="space-y-2">
      <ul className="space-y-2">
        {APPLICATION_STATUSES.map((status) => {
          const value = pipeline[status];
          const share = total === 0 ? 0 : Math.round((value / total) * 100);
          return (
            <li
              key={status}
              className="grid grid-cols-[7.5rem_1fr_2.5rem] items-center gap-3 text-sm"
              title={`${APPLICATION_STATUS_LABELS[status]}: ${value} (${share}%)`}
            >
              <span className="truncate text-muted-foreground">
                {APPLICATION_STATUS_LABELS[status]}
              </span>
              <span className="relative h-3 rounded-r bg-muted/50">
                {value > 0 && (
                  <span
                    className="absolute inset-y-0 left-0 rounded-r-[4px] bg-[#257de0] dark:bg-[#338ced]"
                    style={{ width: `max(${(value / max) * 100}%, 4px)` }}
                  />
                )}
              </span>
              <span className="text-right font-medium tabular-nums">{value}</span>
            </li>
          );
        })}
      </ul>
      <figcaption className="text-xs text-muted-foreground">
        {total} candidate{total === 1 ? '' : 's'} across all jobs.
      </figcaption>
    </figure>
  );
}
