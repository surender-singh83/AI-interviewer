import type { SessionState } from '@aiinterviewer/shared';
import { CheckCircle2Icon, InfoIcon } from 'lucide-react';

import { completionCopy } from '@/lib/interview/completion';

/**
 * F09-S11 — shown in place of the answer box once the interview is over. The transcript stays
 * visible above it, so the candidate can read the interviewer's closing message.
 */
export function CompletionPanel({ session }: { session: SessionState }) {
  const copy = completionCopy(session);
  const Icon = copy.tone === 'done' ? CheckCircle2Icon : InfoIcon;
  return (
    <div
      role="status"
      className="flex gap-3 border-t bg-background p-5"
      data-testid="interview-finished"
      data-end-reason={session.endReason?.toLowerCase() ?? session.status.toLowerCase()}
    >
      <Icon
        className={
          copy.tone === 'done'
            ? 'mt-0.5 size-5 shrink-0 text-success'
            : 'mt-0.5 size-5 shrink-0 text-muted-foreground'
        }
        aria-hidden
      />
      <div className="space-y-1.5">
        <h2 className="font-semibold">{copy.title}</h2>
        {copy.body.map((line) => (
          <p key={line} className="text-sm text-muted-foreground">
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}
