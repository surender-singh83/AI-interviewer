'use client';

import type { SessionState } from '@aiinterviewer/shared';
import { AlertTriangleIcon, ClockIcon, Loader2Icon, PauseIcon } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useNow } from '@/lib/hooks/use-now';
import {
  describeRemaining,
  formatClock,
  remainingSeconds,
  timeLevel,
  timeNotice,
} from '@/lib/interview/timer';
import { cn } from '@/lib/utils';

// F09-S11 — progress, countdown and "End interview" above the chat.

function Progress({ progress }: { progress: SessionState['progress'] }) {
  const { questionNumber, questionCount, sectionNumber, sectionCount, sectionTitle } = progress;
  if (questionCount === 0) return null;
  // Before the first question is asked, nothing is done yet.
  const done = Math.max(0, questionNumber - 1);
  return (
    <div className="min-w-0 flex-1 space-y-1.5">
      <p className="truncate text-sm" data-testid="interview-progress">
        <span className="font-medium">
          Question {Math.max(1, questionNumber)} of {questionCount}
        </span>
        {sectionCount > 1 && sectionNumber > 0 && (
          <span className="text-muted-foreground">
            {' · '}Section {sectionNumber} of {sectionCount}
            {sectionTitle ? `: ${sectionTitle}` : ''}
          </span>
        )}
      </p>
      <div
        role="progressbar"
        aria-label="Interview progress"
        aria-valuemin={0}
        aria-valuemax={questionCount}
        aria-valuenow={done}
        aria-valuetext={`${done} of ${questionCount} questions done`}
        className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-500"
          style={{ width: `${(done / questionCount) * 100}%` }}
        />
      </div>
    </div>
  );
}

function Countdown({ running, left }: { running: boolean; left: number }) {
  const level = timeLevel(left);
  return (
    <div
      role="timer"
      aria-label={running ? `Time left: ${describeRemaining(left)}` : 'Timer paused'}
      data-testid="interview-timer"
      data-remaining={left}
      className={cn(
        'flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-sm tabular-nums',
        level === 'warning' && 'border-warning bg-warning/15',
        (level === 'critical' || level === 'up') &&
          'border-destructive/50 bg-destructive/10 text-destructive',
      )}
    >
      {running ? (
        <ClockIcon className="size-4" aria-hidden />
      ) : (
        <PauseIcon className="size-4" aria-hidden />
      )}
      {formatClock(left)}
    </div>
  );
}

function EndInterviewButton({
  enabled,
  ending,
  onConfirm,
}: {
  enabled: boolean;
  ending: boolean;
  onConfirm: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button
        variant="outline"
        size="sm"
        disabled={!enabled || ending}
        onClick={() => setOpen(true)}
      >
        {ending ? (
          <>
            <Loader2Icon className="animate-spin" /> Ending…
          </>
        ) : (
          'End interview'
        )}
      </Button>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>End the interview now?</DialogTitle>
          <DialogDescription>
            Your answers so far will be sent to the hiring team. You cannot continue or restart the
            interview afterwards.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Keep going</Button>
          </DialogClose>
          <Button
            variant="destructive"
            onClick={() => {
              setOpen(false);
              onConfirm();
            }}
          >
            End interview
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function InterviewHeader({
  session,
  syncedAt,
  canEnd,
  ending,
  onEnd,
}: {
  session: SessionState;
  syncedAt: number;
  canEnd: boolean;
  ending: boolean;
  onEnd: () => void;
}) {
  const now = useNow();
  const { timer } = session;
  const left = remainingSeconds(timer, syncedAt, now);
  const notice = timer.running ? timeNotice(timeLevel(left)) : null;
  return (
    <header className="border-b bg-background px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Progress progress={session.progress} />
        <div className="flex items-center gap-2">
          <Countdown running={timer.running} left={left} />
          {!session.openElsewhere && (
            <EndInterviewButton enabled={canEnd} ending={ending} onConfirm={onEnd} />
          )}
        </div>
      </div>
      {/* Changes only at the thresholds, so each warning is announced once. */}
      <p
        aria-live="polite"
        data-testid="interview-time-notice"
        className={cn('flex items-center gap-1.5 pt-2 text-xs', !notice && 'sr-only')}
      >
        {notice && <AlertTriangleIcon className="size-3.5 shrink-0 text-warning" aria-hidden />}
        {notice}
      </p>
    </header>
  );
}
