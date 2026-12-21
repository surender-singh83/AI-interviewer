'use client';

import type { ReportMessage } from '@aiinterviewer/shared';

import { messageAnchor, ROLE_LABELS } from '@/lib/reports/labels';
import { cn } from '@/lib/utils';

/** The full interview transcript; evidence links scroll to and highlight a message. */
export function Transcript({
  messages,
  highlightedSeq,
}: {
  messages: ReportMessage[];
  highlightedSeq: number | null;
}) {
  if (messages.length === 0) {
    return <p className="text-sm text-muted-foreground">No messages.</p>;
  }
  return (
    <ol className="space-y-3">
      {messages.map((m) => {
        const highlighted = m.seq === highlightedSeq;
        return (
          <li
            key={m.id}
            id={messageAnchor(m.seq)}
            tabIndex={-1}
            data-highlighted={highlighted || undefined}
            className={cn(
              'scroll-mt-24 rounded-lg border p-3 text-sm transition-colors duration-700 outline-none',
              m.role === 'CANDIDATE' && 'border-primary/30 bg-primary/5',
              m.role === 'SYSTEM' && 'border-dashed text-muted-foreground',
              highlighted && 'bg-warning/25 ring-2 ring-warning',
            )}
          >
            <p className="mb-1 text-xs font-medium text-muted-foreground">
              #{m.seq} {ROLE_LABELS[m.role]}
              {m.isFollowUp && ' · follow-up'}
            </p>
            <p className="whitespace-pre-wrap">{m.content}</p>
          </li>
        );
      })}
    </ol>
  );
}
