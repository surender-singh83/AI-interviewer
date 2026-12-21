import { Loader2Icon, PauseCircleIcon, WifiOffIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';

// F09-S12 — what the candidate sees while the connection is lost or the interview is paused.

function Banner({
  icon,
  children,
  action,
  testId,
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
  action: React.ReactNode;
  testId: string;
}) {
  return (
    <div
      role="status"
      data-testid={testId}
      className="flex flex-wrap items-center justify-between gap-2 border-b bg-warning/15 px-4 py-3 text-sm"
    >
      <span className="flex items-start gap-2">
        {icon}
        <span>{children}</span>
      </span>
      {action}
    </div>
  );
}

/** The connection was lost; the chat reconnects by itself. */
export function OfflineBanner({ onRetryNow }: { onRetryNow: () => void }) {
  return (
    <Banner
      testId="interview-offline"
      icon={<WifiOffIcon className="mt-0.5 size-4 shrink-0" aria-hidden />}
      action={
        <Button size="sm" variant="outline" onClick={onRetryNow}>
          <Loader2Icon className="animate-spin" aria-hidden /> Try now
        </Button>
      }
    >
      <strong className="font-medium">Connection lost. Reconnecting…</strong> Nothing you have
      written is lost: keep typing, and an answer you send goes out once you are back online.
    </Banner>
  );
}

/** The server paused the interview after a long time without activity; the timer is stopped. */
export function PausedBanner({ onContinue, busy }: { onContinue: () => void; busy: boolean }) {
  return (
    <Banner
      testId="interview-paused"
      icon={<PauseCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />}
      action={
        <Button size="sm" onClick={onContinue} disabled={busy}>
          Continue the interview
        </Button>
      }
    >
      <strong className="font-medium">Your interview is paused</strong> because there was no
      activity for a while. The timer has stopped and nothing is lost.
    </Banner>
  );
}
